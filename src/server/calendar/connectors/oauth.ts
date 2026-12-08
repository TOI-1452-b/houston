// Shared OAuth 2.0 helpers for the Google and Microsoft connectors (VITA-120, VITA-121).
// Plain fetch against the providers' documented endpoints, no SDKs.
import { ReconnectError, type ConnectorContext, type FetchFn, type OAuthCredentials } from "./types";

export type OAuthProvider = "google" | "microsoft";

export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_SCOPES =
  "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly openid email";

export const MICROSOFT_AUTH_URL = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize";
export const MICROSOFT_TOKEN_URL = "https://login.microsoftonline.com/common/oauth2/v2.0/token";
export const MICROSOFT_SCOPES = "offline_access User.Read Calendars.ReadWrite";

export const ADMIN_CONSENT_MESSAGE =
  "Your organisation requires an admin to approve this app. Ask your IT admin to grant consent for the app, then connect again.";

/** Refresh when the access token expires within this window. */
const REFRESH_MARGIN_MS = 60_000;

const TOKEN_URL: Record<OAuthProvider, string> = { google: GOOGLE_TOKEN_URL, microsoft: MICROSOFT_TOKEN_URL };

function fetchOf(ctx: ConnectorContext | FetchFn | undefined): FetchFn {
  if (typeof ctx === "function") return ctx;
  return ctx?.fetch ?? fetch;
}

type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number | string;
  error?: string;
  error_description?: string;
};

async function readTokenResponse(res: Response): Promise<TokenResponse> {
  const text = await res.text();
  try {
    return JSON.parse(text) as TokenResponse;
  } catch {
    return { error: res.ok ? undefined : `http_${res.status}`, error_description: text.slice(0, 300) };
  }
}

/** True when the error text indicates a work/school tenant that needs admin consent. */
export function isAdminConsentError(...texts: (string | null | undefined)[]): boolean {
  const t = texts.filter(Boolean).join(" ");
  return /AADSTS65001|AADSTS90094|AADSTS90095|admin approval|admin consent|consent_required|need admin/i.test(t);
}

/** Map an OAuth error (code + description from the provider) to a message the user can act on. */
export function oauthErrorMessage(provider: OAuthProvider, errorCode?: string | null, description?: string | null): string {
  const code = (errorCode ?? "").trim();
  const desc = (description ?? "").trim();
  const name = provider === "google" ? "Google" : "Microsoft";
  if (provider === "microsoft" && isAdminConsentError(code, desc)) return ADMIN_CONSENT_MESSAGE;
  if (provider === "google" && /org_internal/i.test(`${code} ${desc}`)) {
    return "This Google OAuth client only allows users of its own organisation. Set the consent screen user type to External, then connect again.";
  }
  if (provider === "google" && /unverified|not completed the google verification|access_denied/i.test(`${code} ${desc}`)) {
    return "Google blocked the sign-in. Add your account as a test user on the OAuth consent screen or set its publishing status to \"In production\", then accept the \"unverified app\" screen once.";
  }
  switch (code) {
    case "access_denied":
      return `${name} sign-in was cancelled or access was denied. Connect again and allow calendar access.`;
    case "invalid_client":
    case "unauthorized_client":
      return `${name} rejected the client ID or secret. Check both values and connect again.`;
    case "redirect_uri_mismatch":
      return `The redirect URI is not registered on your ${name} OAuth client. Add it exactly as shown in the setup guide.`;
    case "invalid_grant":
      return `The ${name} authorisation is no longer valid. Connect again.`;
    case "invalid_scope":
      return `${name} rejected the requested permissions. Check the API permissions of your app registration.`;
  }
  if (provider === "microsoft" && /AADSTS7000215|invalid client secret/i.test(desc)) {
    return "Microsoft rejected the client secret. Use the secret value (not the secret ID) and check it has not expired.";
  }
  if (provider === "microsoft" && /AADSTS50011/i.test(desc)) {
    return "The redirect URI is not registered on your Entra app. Add it exactly as shown in the setup guide.";
  }
  if (desc) return `${name} sign-in failed: ${desc.split(/\r?\n/)[0]}`;
  if (code) return `${name} sign-in failed (${code}).`;
  return `${name} sign-in failed.`;
}

/** Build the consent URL the user is redirected to. */
export function authUrl(provider: OAuthProvider, creds: OAuthCredentials, redirectUri: string, state: string): string {
  const p = new URLSearchParams({
    client_id: creds.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    state,
  });
  if (provider === "google") {
    p.set("scope", GOOGLE_SCOPES);
    p.set("access_type", "offline");
    p.set("prompt", "consent");
    p.set("include_granted_scopes", "true");
    return `${GOOGLE_AUTH_URL}?${p.toString()}`;
  }
  p.set("scope", MICROSOFT_SCOPES);
  p.set("response_mode", "query");
  p.set("prompt", "select_account");
  return `${MICROSOFT_AUTH_URL}?${p.toString()}`;
}

function expiresAtFrom(t: TokenResponse): number {
  const secs = Number(t.expires_in ?? 3600);
  return Date.now() + (Number.isFinite(secs) ? secs : 3600) * 1000;
}

/** Exchange the authorization code from the callback for tokens. Throws an Error with a readable message. */
export async function exchangeCode(
  provider: OAuthProvider,
  creds: OAuthCredentials,
  code: string,
  redirectUri: string,
  fetchImpl: FetchFn = fetch,
): Promise<OAuthCredentials> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    client_id: creds.clientId,
    client_secret: creds.clientSecret,
  });
  if (provider === "microsoft") body.set("scope", MICROSOFT_SCOPES);
  const res = await fetchImpl(TOKEN_URL[provider], {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: body.toString(),
  });
  const t = await readTokenResponse(res);
  if (!res.ok || t.error || !t.access_token) {
    throw new Error(oauthErrorMessage(provider, t.error ?? `http_${res.status}`, t.error_description));
  }
  const refreshToken = t.refresh_token ?? creds.refreshToken;
  if (!refreshToken) {
    throw new Error(
      provider === "google"
        ? "Google did not return a refresh token. Remove the app's access in your Google account settings and connect again."
        : "Microsoft did not return a refresh token. Make sure the offline_access permission is granted, then connect again.",
    );
  }
  return {
    ...creds,
    accessToken: t.access_token,
    refreshToken,
    expiresAt: expiresAtFrom(t),
    state: undefined,
  };
}

/**
 * Return a valid access token, refreshing it with the refresh token when it expires within 60 s
 * (or always when `opts.force`). New tokens are written back into `creds` (mutated in place) and
 * stored via `ctx.saveCredentials`. A rejected refresh (invalid_grant, 400, 401) → ReconnectError.
 */
export async function ensureAccessToken(
  creds: OAuthCredentials,
  ctx: ConnectorContext,
  tokenUrl: string,
  extraParams?: Record<string, string>,
  opts: { force?: boolean } = {},
): Promise<string> {
  const fresh = creds.accessToken && (creds.expiresAt == null || creds.expiresAt - Date.now() > REFRESH_MARGIN_MS);
  if (fresh && !opts.force) return creds.accessToken as string;
  if (!creds.refreshToken) {
    if (creds.accessToken && !opts.force && creds.expiresAt == null) return creds.accessToken;
    throw new ReconnectError();
  }
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: creds.refreshToken,
    client_id: creds.clientId,
    client_secret: creds.clientSecret,
    ...extraParams,
  });
  const res = await fetchOf(ctx)(tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: body.toString(),
  });
  const t = await readTokenResponse(res);
  if (t.error === "invalid_grant" || res.status === 400 || res.status === 401) {
    const provider: OAuthProvider = tokenUrl.includes("microsoftonline") ? "microsoft" : "google";
    if (provider === "microsoft" && isAdminConsentError(t.error, t.error_description)) {
      throw new ReconnectError(ADMIN_CONSENT_MESSAGE);
    }
    throw new ReconnectError();
  }
  if (!res.ok || !t.access_token) {
    throw new Error(`Token refresh failed (${res.status}${t.error ? ` ${t.error}` : ""})`);
  }
  creds.accessToken = t.access_token;
  if (t.refresh_token) creds.refreshToken = t.refresh_token;
  creds.expiresAt = expiresAtFrom(t);
  await ctx.saveCredentials?.({ ...creds });
  return t.access_token;
}

/**
 * fetch wrapper that adds the bearer token, and on a 401 forces one token refresh and retries.
 * A second 401 → ReconnectError.
 */
export function authedFetch(
  creds: OAuthCredentials,
  ctx: ConnectorContext,
  tokenUrl: string,
  extraParams?: Record<string, string>,
): (url: string, init?: RequestInit) => Promise<Response> {
  const f = fetchOf(ctx);
  return async (url, init = {}) => {
    const run = (token: string) => {
      const headers = new Headers(init.headers);
      headers.set("Authorization", `Bearer ${token}`);
      if (!headers.has("Accept")) headers.set("Accept", "application/json");
      return f(url, { ...init, headers });
    };
    let res = await run(await ensureAccessToken(creds, ctx, tokenUrl, extraParams));
    if (res.status !== 401) return res;
    res = await run(await ensureAccessToken(creds, ctx, tokenUrl, extraParams, { force: true }));
    if (res.status === 401) throw new ReconnectError();
    return res;
  };
}

/** Display name of the connected account (email address). */
export async function fetchAccountName(provider: OAuthProvider, accessToken: string, fetchImpl: FetchFn = fetch): Promise<string | null> {
  const url = provider === "google" ? "https://www.googleapis.com/oauth2/v3/userinfo" : "https://graph.microsoft.com/v1.0/me";
  const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" } });
  if (!res.ok) return null;
  const j = (await res.json()) as { email?: string; mail?: string | null; userPrincipalName?: string };
  return provider === "google" ? (j.email ?? null) : (j.mail ?? j.userPrincipalName ?? null);
}
