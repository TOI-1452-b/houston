// Google / Microsoft OAuth 2.0 for "Continue with …" (VITA-153). Pure functions over fetch, no DB,
// so every step is unit-tested against mocked provider endpoints (providers.test.ts).
// Authorization code flow with PKCE (S256) + state, offline access, incremental consent.
import { createHash, randomBytes } from "node:crypto";

export type ConnectProvider = "google" | "microsoft";
export type ConnectModule = "calendar" | "mail";
export const CONNECT_PROVIDERS: ConnectProvider[] = ["google", "microsoft"];
export const CONNECT_MODULES: ConnectModule[] = ["calendar", "mail"];
export const PROVIDER_NAME: Record<ConnectProvider, string> = { google: "Google", microsoft: "Microsoft" };

export type FetchFn = typeof fetch;

/** The install's own app registration (Settings › Connections). */
export type AppClient = { clientId: string; clientSecret: string; tenant: string };

export type TokenSet = {
  accessToken: string;
  refreshToken: string;
  /** epoch ms */
  expiresAt: number;
  /** Normalised granted scopes. */
  scopes: string[];
  idToken?: string;
};

/* ---------------- Endpoints and scopes ---------------- */

export const GOOGLE = {
  auth: "https://accounts.google.com/o/oauth2/v2/auth",
  token: "https://oauth2.googleapis.com/token",
  revoke: "https://oauth2.googleapis.com/revoke",
  userinfo: "https://openidconnect.googleapis.com/v1/userinfo",
};
export const msAuthority = (tenant: string) => `https://login.microsoftonline.com/${encodeURIComponent(tenant || "common")}/oauth2/v2.0`;
export const MS_PROFILE = "https://graph.microsoft.com/v1.0/me?$select=displayName,mail,userPrincipalName";
/** Microsoft has no token revocation endpoint; access is removed on these pages. */
export const MS_REMOVE_ACCESS = {
  personal: "https://account.live.com/consent/Manage",
  work: "https://myapplications.microsoft.com/",
};
/** Tenant id of personal Microsoft accounts (Outlook.com, Hotmail). */
export const MS_CONSUMER_TENANT = "9188040d-6c67-4c5b-b112-36a304b66dad";

const SCOPES: Record<ConnectProvider, { base: string[]; calendar: string[]; mail: string[] }> = {
  google: {
    base: ["openid", "email", "profile"],
    calendar: ["https://www.googleapis.com/auth/calendar.events", "https://www.googleapis.com/auth/calendar.readonly"],
    mail: ["https://www.googleapis.com/auth/gmail.modify", "https://www.googleapis.com/auth/gmail.send"],
  },
  microsoft: {
    base: ["openid", "email", "profile", "offline_access", "User.Read"],
    calendar: ["Calendars.ReadWrite"],
    mail: ["Mail.ReadWrite", "Mail.Send"],
  },
};

/** What the setup guide tells the user to add (human list). */
export const SETUP_SCOPES: Record<ConnectProvider, string[]> = {
  google: ["openid", "email", "profile", "calendar.events", "calendar.readonly", "gmail.modify", "gmail.send"],
  microsoft: ["offline_access", "User.Read", "Calendars.ReadWrite", "Mail.ReadWrite", "Mail.Send"],
};

/** Lower-case, Graph resource prefix removed, so Google and Microsoft answers compare cleanly. */
export function normalizeScope(s: string): string {
  return s.trim().replace(/^https:\/\/graph\.microsoft\.com\//i, "").toLowerCase();
}

export function parseScopes(raw: string | undefined | null): string[] {
  return [...new Set((raw ?? "").split(/[\s,]+/).filter(Boolean).map(normalizeScope))].sort();
}

/** Scopes to request for these modules (always includes sign-in + offline access). */
export function scopesFor(provider: ConnectProvider, modules: ConnectModule[]): string[] {
  const s = SCOPES[provider];
  return [...s.base, ...modules.flatMap((m) => s[m])];
}

/** Which modules the granted scopes cover. */
export function grantedModules(provider: ConnectProvider, scopes: string[]): ConnectModule[] {
  const have = new Set(scopes.map(normalizeScope));
  return CONNECT_MODULES.filter((m) => SCOPES[provider][m].every((s) => have.has(normalizeScope(s))));
}

/** Human labels for the granted permissions shown on the account card. */
export function permissionLabels(provider: ConnectProvider, scopes: string[]): string[] {
  const have = new Set(scopes.map(normalizeScope));
  const out: string[] = [];
  const g = (s: string) => have.has(normalizeScope(s));
  if (provider === "google") {
    if (g("https://www.googleapis.com/auth/calendar.events")) out.push("Read and edit events");
    if (g("https://www.googleapis.com/auth/calendar.readonly")) out.push("See calendar list");
    if (g("https://www.googleapis.com/auth/gmail.modify")) out.push("Read and organise mail");
    if (g("https://www.googleapis.com/auth/gmail.send")) out.push("Send mail");
  } else {
    if (g("Calendars.ReadWrite")) out.push("Read and edit calendars");
    if (g("Mail.ReadWrite")) out.push("Read and organise mail");
    if (g("Mail.Send")) out.push("Send mail");
    if (g("offline_access")) out.push("Stay signed in");
  }
  return out;
}

/* ---------------- PKCE + state ---------------- */

export const randomUrlToken = (bytes = 32) => randomBytes(bytes).toString("base64url");
/** RFC 7636 code verifier: 43–128 chars of [A-Za-z0-9-._~]. 32 random bytes → 43 chars. */
export const createVerifier = () => randomUrlToken(32);
export const challengeFor = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

/* ---------------- Errors ---------------- */

export type ConnectErrorCode = "reconnect" | "admin_consent" | "denied" | "config" | "network" | "failed";

export class ConnectError extends Error {
  constructor(
    message: string,
    public code: ConnectErrorCode,
  ) {
    super(message);
    this.name = "ConnectError";
  }
}

export const ADMIN_CONSENT_MESSAGE =
  "Your organisation only lets an admin approve new apps. Ask your IT admin to grant admin consent for this app in Microsoft Entra (Enterprise applications), then click Continue with Microsoft again.";

export function isAdminConsentError(...texts: (string | null | undefined)[]): boolean {
  const t = texts.filter(Boolean).join(" ");
  return /AADSTS65001|AADSTS90094|AADSTS90095|AADSTS65004|admin approval|admin consent|need admin/i.test(t);
}

/** Map an OAuth error (code + description) to a sentence that says what to do next. */
export function describeOAuthError(provider: ConnectProvider, code?: string | null, description?: string | null): ConnectError {
  const c = (code ?? "").trim();
  const d = (description ?? "").trim();
  const name = PROVIDER_NAME[provider];
  if (provider === "microsoft" && (isAdminConsentError(c, d) || c === "consent_required")) {
    return new ConnectError(ADMIN_CONSENT_MESSAGE, "admin_consent");
  }
  if (provider === "google" && /org_internal/i.test(`${c} ${d}`)) {
    return new ConnectError("Your Google app only allows accounts of its own organisation. Set the audience on the consent screen to External, then try again.", "config");
  }
  if (c === "access_denied") {
    return new ConnectError(`${name} sign-in was cancelled. Click Continue with ${name} again and allow access.`, "denied");
  }
  if (c === "invalid_client" || c === "unauthorized_client" || /AADSTS7000215|AADSTS700016|invalid client secret/i.test(d)) {
    return new ConnectError(`${name} rejected the client ID or secret. Check both in Settings › Connections.`, "config");
  }
  if (c === "redirect_uri_mismatch" || /AADSTS50011|redirect_uri/i.test(d)) {
    return new ConnectError(`The redirect URI is not registered with ${name}. Copy it from Settings › Connections into your app registration.`, "config");
  }
  if (c === "invalid_scope" || /AADSTS70011/i.test(d)) {
    return new ConnectError(`${name} rejected the requested permissions. Add them to your app registration as shown in the setup guide.`, "config");
  }
  if (c === "invalid_grant" || /AADSTS70008|AADSTS700082|AADSTS50173|AADSTS50076/i.test(d)) {
    return new ConnectError(`${name} access was removed or expired. Click Reconnect and sign in again.`, "reconnect");
  }
  if (d) return new ConnectError(`${name} sign-in failed: ${d.split(/\r?\n/)[0].slice(0, 240)}`, "failed");
  return new ConnectError(`${name} sign-in failed${c ? ` (${c})` : ""}. Try again.`, "failed");
}

/* ---------------- Authorization URL ---------------- */

export function buildAuthUrl(p: {
  provider: ConnectProvider;
  client: AppClient;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  modules: ConnectModule[];
  loginHint?: string | null;
}): string {
  const q = new URLSearchParams({
    client_id: p.client.clientId,
    redirect_uri: p.redirectUri,
    response_type: "code",
    scope: scopesFor(p.provider, p.modules).join(" "),
    state: p.state,
    code_challenge: p.codeChallenge,
    code_challenge_method: "S256",
  });
  if (p.loginHint) q.set("login_hint", p.loginHint);
  if (p.provider === "google") {
    q.set("access_type", "offline"); // refresh token
    q.set("include_granted_scopes", "true"); // incremental consent keeps earlier grants
    q.set("prompt", "consent"); // always hand out a refresh token
    return `${GOOGLE.auth}?${q}`;
  }
  q.set("response_mode", "query");
  q.set("prompt", "select_account");
  return `${msAuthority(p.client.tenant)}/authorize?${q}`;
}

/* ---------------- Token endpoint ---------------- */

type RawToken = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number | string;
  scope?: string;
  id_token?: string;
  error?: string;
  error_description?: string;
};

const tokenUrl = (provider: ConnectProvider, client: AppClient) =>
  provider === "google" ? GOOGLE.token : `${msAuthority(client.tenant)}/token`;

async function postForm(f: FetchFn, url: string, form: Record<string, string>): Promise<{ status: number; ok: boolean; body: RawToken }> {
  let res: Response;
  try {
    res = await f(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams(form).toString(),
    });
  } catch (e) {
    throw new ConnectError(`Could not reach the sign-in service (${e instanceof Error ? e.message : String(e)}). Check the server's internet connection.`, "network");
  }
  const text = await res.text();
  let body: RawToken = {};
  try {
    body = JSON.parse(text) as RawToken;
  } catch {
    body = res.ok ? {} : { error: `http_${res.status}`, error_description: text.slice(0, 200) };
  }
  return { status: res.status, ok: res.ok, body };
}

function toTokenSet(b: RawToken, fallback: { refreshToken?: string; scopes?: string[] }): TokenSet {
  const secs = Number(b.expires_in ?? 3600);
  const refreshToken = b.refresh_token || fallback.refreshToken;
  if (!b.access_token || !refreshToken) {
    throw new ConnectError("The sign-in service returned no refresh token. Remove this app's access in your account's security settings, then connect again.", "failed");
  }
  return {
    accessToken: b.access_token,
    refreshToken,
    expiresAt: Date.now() + (Number.isFinite(secs) ? secs : 3600) * 1000,
    scopes: b.scope ? parseScopes(b.scope) : (fallback.scopes ?? []),
    ...(b.id_token ? { idToken: b.id_token } : {}),
  };
}

function baseForm(provider: ConnectProvider, client: AppClient, scopes: string[] | null): Record<string, string> {
  const f: Record<string, string> = { client_id: client.clientId };
  if (client.clientSecret) f.client_secret = client.clientSecret;
  // Microsoft wants the scope on every token request; Google ignores it.
  if (provider === "microsoft" && scopes) f.scope = scopes.join(" ");
  return f;
}

/** Callback step: code + PKCE verifier → tokens. */
export async function exchangeCode(
  p: { provider: ConnectProvider; client: AppClient; code: string; redirectUri: string; verifier: string; modules: ConnectModule[] },
  f: FetchFn = fetch,
): Promise<TokenSet> {
  const { status, ok, body } = await postForm(f, tokenUrl(p.provider, p.client), {
    ...baseForm(p.provider, p.client, scopesFor(p.provider, p.modules)),
    grant_type: "authorization_code",
    code: p.code,
    redirect_uri: p.redirectUri,
    code_verifier: p.verifier,
  });
  if (!ok || body.error || !body.access_token) throw describeOAuthError(p.provider, body.error ?? `http_${status}`, body.error_description);
  return toTokenSet(body, {});
}

/**
 * New access token from the refresh token. Google keeps the old refresh token; Microsoft rotates it.
 * A rejected refresh token (invalid_grant, revoked, password changed) → ConnectError "reconnect".
 */
export async function refreshTokens(
  p: { provider: ConnectProvider; client: AppClient; refreshToken: string; scopes: string[] },
  f: FetchFn = fetch,
): Promise<TokenSet> {
  // Ask Microsoft for what was granted (minus OIDC-only scopes it doesn't re-issue on refresh).
  const msScopes = p.scopes.filter((s) => !["openid", "email", "profile"].includes(s));
  const { status, ok, body } = await postForm(f, tokenUrl(p.provider, p.client), {
    ...baseForm(p.provider, p.client, msScopes.length ? msScopes : scopesFor(p.provider, [])),
    grant_type: "refresh_token",
    refresh_token: p.refreshToken,
  });
  if (ok && body.access_token) return toTokenSet(body, { refreshToken: p.refreshToken, scopes: p.scopes });
  if (body.error === "invalid_grant" || status === 400 || status === 401) {
    const e = describeOAuthError(p.provider, body.error ?? "invalid_grant", body.error_description);
    // Wrong client secret also lands here: that is a setup problem, not a dead account.
    if (e.code === "config" || e.code === "admin_consent") throw e;
    throw new ConnectError(`${PROVIDER_NAME[p.provider]} access was removed or expired. Click Reconnect and sign in again.`, "reconnect");
  }
  throw new ConnectError(`${PROVIDER_NAME[p.provider]} is not answering (HTTP ${status}). The worker tries again later.`, "network");
}

/**
 * Disconnect: revoke the grant at the provider. Google revokes the whole grant (all tokens of this
 * app for that account). Microsoft has no revocation endpoint: the caller shows `manualUrl`.
 */
export async function revokeGrant(
  provider: ConnectProvider,
  token: string,
  opts: { work?: boolean } = {},
  f: FetchFn = fetch,
): Promise<{ revoked: boolean; manualUrl?: string }> {
  if (provider === "microsoft") return { revoked: false, manualUrl: opts.work ? MS_REMOVE_ACCESS.work : MS_REMOVE_ACCESS.personal };
  try {
    const res = await f(GOOGLE.revoke, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }).toString(),
    });
    // 400 invalid_token = already revoked / expired: access is gone either way.
    if (res.ok || res.status === 400) return { revoked: true };
    return { revoked: false, manualUrl: "https://myaccount.google.com/connections" };
  } catch {
    return { revoked: false, manualUrl: "https://myaccount.google.com/connections" };
  }
}

/* ---------------- Profile ---------------- */

function jwtClaims(idToken: string | undefined): Record<string, unknown> {
  if (!idToken) return {};
  try {
    return JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** Email, name and (Microsoft) tenant of the signed-in account. */
export async function fetchProfile(
  provider: ConnectProvider,
  tokens: Pick<TokenSet, "accessToken" | "idToken">,
  f: FetchFn = fetch,
): Promise<{ email: string; name: string | null; tenantId: string | null }> {
  const claims = jwtClaims(tokens.idToken);
  const url = provider === "google" ? GOOGLE.userinfo : MS_PROFILE;
  let j: Record<string, unknown> = {};
  try {
    const res = await f(url, { headers: { Authorization: `Bearer ${tokens.accessToken}`, Accept: "application/json" } });
    if (res.ok) j = (await res.json()) as Record<string, unknown>;
  } catch {
    // fall back to the id token claims
  }
  const s = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const email =
    provider === "google"
      ? (s(j.email) ?? s(claims.email))
      : (s(j.mail) ?? s(j.userPrincipalName) ?? s(claims.email) ?? s(claims.preferred_username));
  if (!email) throw new ConnectError(`${PROVIDER_NAME[provider]} did not share the account's email address. Allow the email permission and try again.`, "failed");
  return {
    email: email.toLowerCase(),
    name: s(j.name) ?? s(j.displayName) ?? s(claims.name),
    tenantId: provider === "microsoft" ? s(claims.tid) : null,
  };
}

/* ---------------- Setup test ---------------- */

/**
 * "Test" button: sends a deliberately invalid code to the token endpoint. A correct client gets
 * invalid_grant (the code is bad); a wrong ID or secret gets invalid_client. Nothing is stored.
 */
export async function testAppClient(
  p: { provider: ConnectProvider; client: AppClient; redirectUri: string },
  f: FetchFn = fetch,
): Promise<{ ok: boolean; message: string }> {
  const name = PROVIDER_NAME[p.provider];
  if (!/^https:\/\//.test(p.redirectUri) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(p.redirectUri)) {
    return { ok: false, message: `${name} only redirects to https addresses. Open the dashboard on its https domain, then copy the redirect URI again.` };
  }
  if (p.provider === "google" && !/\.apps\.googleusercontent\.com$/.test(p.client.clientId)) {
    return { ok: false, message: "That is not a Google client ID. It ends in .apps.googleusercontent.com." };
  }
  if (p.provider === "microsoft" && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(p.client.clientId)) {
    return { ok: false, message: "That is not a Microsoft application (client) ID. Copy the ID from the app's Overview page." };
  }
  let r: Awaited<ReturnType<typeof postForm>>;
  try {
    r = await postForm(f, tokenUrl(p.provider, p.client), {
      ...baseForm(p.provider, p.client, scopesFor(p.provider, [])),
      grant_type: "authorization_code",
      code: "houston-setup-test",
      redirect_uri: p.redirectUri,
      code_verifier: createVerifier(),
    });
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
  const err = r.body.error ?? "";
  const desc = r.body.error_description ?? "";
  if (err === "invalid_client" || err === "unauthorized_client" || /AADSTS7000215|AADSTS700016|AADSTS7000222/i.test(desc)) {
    if (/AADSTS7000222/i.test(desc)) return { ok: false, message: "The Microsoft client secret has expired. Create a new one and paste it here." };
    return { ok: false, message: `${name} does not accept this client ID and secret. Copy both again (for Microsoft: the secret value, not the secret ID).` };
  }
  if (err === "invalid_grant" || /AADSTS9002313|AADSTS70000|AADSTS54005/i.test(desc) || err === "invalid_request") {
    return { ok: true, message: `${name} accepts the client ID and secret. Continue with ${name} to connect an account.` };
  }
  return { ok: false, message: describeOAuthError(p.provider, err || `http_${r.status}`, desc).message };
}
