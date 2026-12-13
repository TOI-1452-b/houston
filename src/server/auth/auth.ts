// Better Auth (VITA-93): one owner, verified email, 30-day sessions. Bootstrap `admin` only for /setup.
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { emailOTP, twoFactor, username } from "better-auth/plugins";
import { passkey as passkeyPlugin } from "@better-auth/passkey";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { account, passkey, session, twoFactor as twoFactorTable, user, verification } from "@/db/schema";
import { layoutMail, sendMail } from "./mail";
import {
  BOOTSTRAP_EMAIL,
  BOOTSTRAP_USERNAME,
  getOwner,
  getSetupWindow,
  isSetupComplete,
  isSetupWindowOpen,
} from "./state";
import { appUrl } from "./url";

const prod = process.env.NODE_ENV === "production";
const base = appUrl();

/**
 * Client IP for the login rate limits (SEC-AUTH-6). Better Auth only sees headers, never the socket.
 * Default: a single-value `X-Forwarded-For`, which is what Coolify's Traefik sends (it replaces whatever
 * the client sent). Behind a CDN set AUTH_IP_HEADER (e.g. `cf-connecting-ip`); behind a proxy chain that
 * appends, list its addresses in AUTH_TRUSTED_PROXIES (CIDRs, comma-separated) so the first untrusted
 * hop from the right counts. Never publish port 3000 directly: a client could then pick its own IP.
 */
const csv = (v: string | undefined) =>
  (v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
const ipAddressHeaders = csv(process.env.AUTH_IP_HEADER);
const trustedProxies = csv(process.env.AUTH_TRUSTED_PROXIES);

/** email-otp routes we use; the plugin's other routes (OTP sign-in, OTP password reset) stay closed. */
const ALLOWED_EMAIL_OTP_PATHS = new Set(["/email-otp/verify-email"]);

const forbidden = (message: string, code?: string) => new APIError("FORBIDDEN", { message, code });
/** Same status, code and text as Better Auth's own wrong-password answer: nothing reveals which part was wrong. */
const wrongLogin = () =>
  new APIError("UNAUTHORIZED", { message: "Invalid email or password", code: "INVALID_EMAIL_OR_PASSWORD" });

export const auth = betterAuth({
  appName: "Command Center",
  baseURL: base,
  secret: process.env.BETTER_AUTH_SECRET,
  trustedOrigins: prod ? [base] : [base, "http://localhost:*", "http://127.0.0.1:*"],
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: { user, session, account, verification, twoFactor: twoFactorTable, passkey },
  }),
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    minPasswordLength: 12,
    maxPasswordLength: 128,
    resetPasswordTokenExpiresIn: 60 * 60,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user: u, url }) => {
      if (u.email === BOOTSTRAP_EMAIL) return;
      const m = layoutMail(
        "Reset your password",
        [
          "Someone asked to reset the password of your Command Center.",
          "The link works once and expires in 1 hour. If this wasn't you, ignore this email.",
        ],
        { label: "Choose a new password", url },
      );
      // Never fail the request: the answer must look the same whether or not the email exists.
      await sendMail({ to: u.email, subject: "Reset your Command Center password", ...m }).catch((e) =>
        console.error("[auth] password reset email failed:", e instanceof Error ? e.message : e),
      );
    },
  },
  emailVerification: {
    // The owner is created in setup step 1, before email delivery exists (step 2). The wizard sends the
    // verification mail in step 3 instead (auth.api.sendVerificationEmail).
    sendOnSignUp: false,
    autoSignInAfterVerification: true,
    expiresIn: 60 * 60 * 24,
    sendVerificationEmail: async ({ user: u, url }) => {
      if (u.email === BOOTSTRAP_EMAIL) return;
      // Plain verification gets a 6-digit fallback code; an email change (new address ≠ stored one) gets the link only.
      const [stored] = await db.select({ email: user.email }).from(user).where(eq(user.id, u.id));
      const isChange = !!stored && stored.email !== u.email;
      const code = isChange
        ? undefined
        : await auth.api.createVerificationOTP({ body: { email: u.email, type: "email-verification" } });
      const m = layoutMail(
        isChange ? "Confirm your new email" : "Verify your email",
        isChange
          ? ["Confirm this address for your Command Center. Until then the old address stays active."]
          : [
              "Confirm this address to finish setting up your Command Center.",
              "The link is valid for 24 hours, the code for 1 hour.",
            ],
        { label: "Verify email", url },
        code,
      );
      await sendMail({
        to: u.email,
        subject: isChange ? "Confirm your new email" : "Verify your Command Center email",
        ...m,
      });
    },
  },
  user: { changeEmail: { enabled: true } },
  session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
  rateLimit: {
    enabled: true,
    window: 60,
    max: 100,
    // Password guessing (QA AUTH-4): the default (3 per 10 s) still allows ~26k tries a day. Per IP and
    // path; a lockout lasts the window from the last attempt.
    customRules: {
      "/sign-in/email": { window: 15 * 60, max: 10 },
      "/sign-in/username": { window: 15 * 60, max: 10 },
      "/two-factor/*": { window: 15 * 60, max: 10 },
      "/request-password-reset": { window: 60 * 60, max: 5 },
      "/forget-password": { window: 60 * 60, max: 5 },
      "/reset-password": { window: 15 * 60, max: 10 },
      "/email-otp/*": { window: 15 * 60, max: 10 },
    },
  },
  advanced: {
    ipAddress: {
      ...(ipAddressHeaders.length ? { ipAddressHeaders } : {}),
      ...(trustedProxies.length ? { trustedProxies } : {}),
    },
    useSecureCookies: prod,
    defaultCookieAttributes: { httpOnly: true, secure: prod, sameSite: "lax" },
  },
  databaseHooks: {
    user: {
      create: {
        // Single owner: no route can create a second account.
        before: async (u) => {
          if ((u as { username?: string | null }).username === BOOTSTRAP_USERNAME) return;
          if (await getOwner()) throw forbidden("Sign-up is closed.");
        },
      },
    },
    session: {
      create: {
        // Bootstrap sessions end with the setup window.
        before: async (s) => {
          const [u] = await db.select({ username: user.username }).from(user).where(eq(user.id, s.userId));
          if (u?.username !== BOOTSTRAP_USERNAME) return;
          const w = await getSetupWindow();
          if (!w || !(await isSetupWindowOpen())) throw forbidden("The setup window is closed.");
          return { data: { ...s, expiresAt: w.end } };
        },
      },
    },
  },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      const path = ctx.path;
      // No public sign-up. The owner is created server-side by the setup wizard (no HTTP request).
      if (path.startsWith("/sign-up") && ctx.request) throw forbidden("Sign-up is closed.");
      if (path === "/sign-in/username") {
        const name = String(ctx.body?.username ?? "").toLowerCase();
        if (name !== BOOTSTRAP_USERNAME || (await isSetupComplete())) throw wrongLogin();
        if (!(await isSetupWindowOpen()))
          throw forbidden(
            "The setup login is closed. Restart the container to open a new 30-minute window.",
            "SETUP_WINDOW_CLOSED",
          );
      }
      if (path === "/sign-in/email" && String(ctx.body?.email ?? "").toLowerCase() === BOOTSTRAP_EMAIL)
        throw wrongLogin();
      if (path === "/update-user" && ctx.body && "username" in ctx.body) throw forbidden("Username can't be changed.");
      if ((path.startsWith("/email-otp/") || path.endsWith("/email-otp")) && !ALLOWED_EMAIL_OTP_PATHS.has(path))
        throw forbidden("Not available.");
    }),
  },
  plugins: [
    username({ minUsernameLength: 3 }),
    emailOTP({
      otpLength: 6,
      expiresIn: 60 * 60,
      allowedAttempts: 5,
      disableSignUp: true,
      storeOTP: "hashed",
      // Codes are sent inside the verification email (see sendVerificationEmail), never on their own.
      sendVerificationOTP: async () => {},
    }),
    twoFactor({ issuer: "Command Center" }),
    passkeyPlugin({ rpName: "Command Center", rpID: new URL(base).hostname, origin: prod ? base : null }),
    nextCookies(),
  ],
});

export type AuthSession = typeof auth.$Infer.Session;
