"use server";
// Setup wizard actions (VITA-114). Every action re-checks who is calling; nothing works after setup.
import { headers } from "next/headers";
import { getSetting, setSetting } from "@/lib/settings";
import { rotateMcpToken } from "@/mcp/server";
import { auth } from "@/server/auth/auth";
import {
  logSettingsChange,
  saveAnthropicKey,
  testAndSaveSmtp,
  type ActionResult,
  type SmtpInput,
} from "@/server/auth/keys";
import { mayConfigureSetupMail } from "@/server/auth/rules";
import { getViewer } from "@/server/auth/session";
import { BOOTSTRAP_EMAIL, deleteBootstrap, getOwner, isSetupComplete, revokeAllSessions } from "@/server/auth/state";
import { appUrl } from "@/server/auth/url";
import { db } from "@/db";
import { user } from "@/db/schema";
import { eq } from "drizzle-orm";

const DATE_FORMATS = ["DD.MM.YYYY", "YYYY-MM-DD", "MM/DD/YYYY"];
import { loadStatus } from "./status";

/** Bootstrap session that created the owner in step 1 (SEC-AUTH-2). */
const CREATOR_KEY = "setup.ownerCreatedBySession";

async function whoIsCalling() {
  if (await isSetupComplete()) throw new Error("Setup is already complete.");
  const { viewer, session } = await getViewer(await headers());
  if (viewer === "none") throw new Error("Your session ended. Sign in again.");
  return { viewer, sessionId: session?.session.id ?? null };
}

async function actor(): Promise<"bootstrap" | "owner"> {
  return (await whoIsCalling()).viewer;
}

/**
 * Steps 2 and 3 send mail through the SMTP server they configure. Only the setup login that created
 * the owner (before verification) or the owner itself may do that (SEC-AUTH-2).
 */
async function mailActor() {
  const { viewer, sessionId } = await whoIsCalling();
  const owner = await getOwner();
  const creator = await getSetting<string | null>(CREATOR_KEY, null);
  if (!mayConfigureSetupMail(viewer, owner, sessionId, creator))
    throw new Error(
      owner?.emailVerified
        ? "Your account is verified. Sign in with it to change email delivery."
        : "This account was created from another setup login. Go back to step 1 and enter your account again.",
    );
  return owner;
}

async function wrap<T>(fn: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await fn();
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Step 1: creates the owner. While it's unverified it can be replaced (typo in the email). */
export async function createOwner(input: { name: string; email: string; password: string }) {
  return wrap(async () => {
    const { viewer, sessionId } = await whoIsCalling();
    if (viewer !== "bootstrap") return { ok: false, error: "Your account already exists." };
    const name = input.name.trim();
    const email = input.email.trim().toLowerCase();
    if (!name) return { ok: false, error: "Enter your name." };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      return { ok: false, error: "Enter a valid email, like you@example.com." };
    if (email === BOOTSTRAP_EMAIL) return { ok: false, error: "This email can't be used. Enter your own address." };
    if (input.password.length < 12 || input.password.length > 128)
      return { ok: false, error: "Use a password with 12 to 128 characters." };
    const existing = await getOwner();
    if (existing?.emailVerified) return { ok: false, error: "Your account is already verified." };
    if (existing) await db.delete(user).where(eq(user.id, existing.id));
    try {
      await auth.api.signUpEmail({ body: { name, email, password: input.password, callbackURL: "/setup" } });
    } catch (e) {
      const code = (e as { body?: { code?: string } }).body?.code;
      if (code === "USER_ALREADY_EXISTS" || code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL")
        return { ok: false, error: "This email is already in use. Enter another address." };
      throw e;
    }
    await setSetting("profile.name", name);
    await setSetting("setup.verificationSentAt", null);
    await setSetting(CREATOR_KEY, sessionId);
    return { ok: true };
  });
}

/** Step 2: test email to the owner; saved only if it arrives at the SMTP server. Then sends the verification. */
export async function saveEmailDelivery(input: SmtpInput) {
  return wrap(async () => {
    const owner = await mailActor();
    if (!owner) return { ok: false, error: "Create your account first." };
    const r = await testAndSaveSmtp(input, owner.email);
    if (!r.ok) return r;
    await logSettingsChange([`email delivery (${input.provider}, setup)`]);
    if (!owner.emailVerified) await sendVerificationNow(owner.email);
    return { ok: true };
  });
}

async function sendVerificationNow(email: string) {
  await auth.api.sendVerificationEmail({ body: { email, callbackURL: "/setup" } });
  await setSetting("setup.verificationSentAt", new Date().toISOString());
}

/** Step 3: resend the verification link + code. At most once per 60 s. */
export async function resendVerification(): Promise<ActionResult> {
  return wrap(async () => {
    await actor();
    if ((await getOwner())?.emailVerified) return { ok: true };
    const owner = await mailActor();
    if (!owner) return { ok: false, error: "Create your account first." };
    const last = await getSetting<string | null>("setup.verificationSentAt", null);
    if (last && Date.now() - new Date(last).getTime() < 60_000)
      return { ok: false, error: "An email was sent less than a minute ago. Wait a moment, then send again." };
    await sendVerificationNow(owner.email);
    return { ok: true };
  });
}

export async function pollVerified(): Promise<boolean> {
  try {
    await actor();
  } catch {
    return false;
  }
  return !!(await getOwner())?.emailVerified;
}

async function ownerOnly() {
  if ((await actor()) !== "owner") throw new Error("Sign in with your own account to continue. Reload the page.");
}

/** Step 4. */
export async function saveBasics(input: { timezone: string; language: string; dateFormat: string }) {
  return wrap(async () => {
    await ownerOnly();
    let tz = input.timezone;
    try {
      new Intl.DateTimeFormat("en", { timeZone: tz });
    } catch {
      tz = "Europe/Berlin";
    }
    await setSetting("profile.timezone", tz);
    await setSetting("profile.language", input.language === "de" ? "de" : "en");
    await setSetting("profile.dateFormat", DATE_FORMATS.includes(input.dateFormat) ? input.dateFormat : "DD.MM.YYYY");
    await setSetting("setup.basicsDone", true);
    return { ok: true };
  });
}

/** Step 5. Empty key + skip = AI features stay off. */
export async function saveAi(input: { key: string; skip?: boolean }) {
  return wrap(async () => {
    await ownerOnly();
    if (!input.skip) {
      const r = await saveAnthropicKey(input.key);
      if (!r.ok) return r;
    }
    await setSetting("setup.aiDone", true);
    return { ok: true };
  });
}

/** Step 6: delete `admin` (and its sessions), close setup for good, create the MCP token (shown once). */
export async function finishSetup(): Promise<ActionResult<{ token: string; endpoint: string }>> {
  return wrap(async () => {
    await ownerOnly();
    const s = await loadStatus();
    if (!s.owner?.verified || !s.smtp?.verifiedAt) return { ok: false, error: "Finish the earlier steps first." };
    const bootstrap = await db.select({ id: user.id }).from(user).where(eq(user.username, "admin"));
    for (const b of bootstrap) await revokeAllSessions(b.id);
    await deleteBootstrap();
    await setSetting(CREATOR_KEY, null);
    await setSetting("setup.completedAt", new Date().toISOString());
    const token = await rotateMcpToken();
    return { ok: true, data: { token, endpoint: `${appUrl()}/mcp` } };
  });
}
