// OAuth client config + token endpoints for the Gmail API and Microsoft Graph
// connectors (VITA-127), plus the small HTTP helpers both connectors share.
// No `server-only` import: vitest imports this file directly (the engine guards it).
import { getSetting } from "@/lib/settings";
import { MailConnectError, type OAuthCredentials } from "./types";

export type OAuthProvider = "google" | "microsoft";

export type OAuthClient = {
  clientId: string;
  /** Required for Google; optional for Microsoft (public client). */
  clientSecret: string | null;
  /** Microsoft only: "common", "organizations", "consumers" or a tenant id. */
  tenant: string;
};

export const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/gmail.send",
  "openid",
  "email",
].join(" ");

export const MICROSOFT_SCOPES = "offline_access Mail.ReadWrite Mail.Send User.Read";

const GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";
const msBase = (tenant: string) => `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0`;

export const RECONNECT_HINT: Record<OAuthProvider, string> = {
  google:
    "Reconnect Gmail: the token was revoked or the Gmail API is not enabled in your Google Cloud project",
  microsoft: "Reconnect Outlook: sign in again; the Entra app needs Mail.ReadWrite and Mail.Send (delegated)",
};

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

async function firstSetting(keys: string[]): Promise<string | null> {
  for (const k of keys) {
    const v = str(await getSetting<unknown>(k, null));
    if (v) return v;
  }
  return null;
}

/**
 * Client id/secret from settings: the shared app registration of Settings › Connections
 * (`<provider>.*`, VITA-153) first, the older mail-only keys (`mail.<provider>.*`) as fallback.
 */
export async function getOAuthClient(provider: OAuthProvider): Promise<OAuthClient | null> {
  const clientId = await firstSetting([`${provider}.clientId`, `mail.${provider}.clientId`]);
  if (!clientId) return null;
  const clientSecret = await firstSetting([`${provider}.clientSecret`, `mail.${provider}.clientSecret`]);
  if (provider === "google") {
    if (!clientSecret) return null;
    return { clientId, clientSecret, tenant: "" };
  }
  const tenant = (await firstSetting(["microsoft.tenant", "mail.microsoft.tenant"])) ?? "common";
  return { clientId, clientSecret, tenant };
}

async function requireClient(provider: OAuthProvider): Promise<OAuthClient> {
  const client = await getOAuthClient(provider);
  if (!client) {
    throw new MailConnectError(
      `${provider === "google" ? "Google" : "Microsoft"} OAuth client is not configured`,
      provider === "google"
        ? "Add the Google Cloud OAuth client id and secret in Settings first"
        : "Add the Entra app (client) id in Settings first",
      "auth",
    );
  }
  return client;
}

export function appUrl(): string {
  return (process.env.APP_URL || "http://localhost:3000").replace(/\/+$/, "");
}

export function redirectUriFor(provider: OAuthProvider): string {
  return `${appUrl()}/api/mail/oauth/${provider}/callback`;
}

export async function authorizeUrl(provider: OAuthProvider, state: string, redirectUri: string): Promise<string> {
  const client = await requireClient(provider);
  if (provider === "google") {
    const q = new URLSearchParams({
      client_id: client.clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: GOOGLE_SCOPES,
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: "true",
      state,
    });
    return `${GOOGLE_AUTH}?${q}`;
  }
  const q = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    response_mode: "query",
    scope: MICROSOFT_SCOPES,
    prompt: "select_account",
    state,
  });
  return `${msBase(client.tenant)}/authorize?${q}`;
}

type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
};

async function tokenRequest(provider: OAuthProvider, client: OAuthClient, params: Record<string, string>) {
  const body = new URLSearchParams({ client_id: client.clientId, ...params });
  if (client.clientSecret) body.set("client_secret", client.clientSecret);
  if (provider === "microsoft") body.set("scope", MICROSOFT_SCOPES);
  const url = provider === "google" ? GOOGLE_TOKEN : `${msBase(client.tenant)}/token`;
  const res = await fetchWithRetry(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: body.toString(),
  });
  let json: TokenResponse = {};
  try {
    json = (await res.json()) as TokenResponse;
  } catch {
    // non-JSON error page
  }
  if (!res.ok || !json.access_token) {
    const reason = json.error_description || json.error || `HTTP ${res.status}`;
    const auth = res.status === 400 || res.status === 401 || json.error === "invalid_grant" || json.error === "invalid_client";
    throw new MailConnectError(
      `${provider === "google" ? "Google" : "Microsoft"} token request failed: ${reason}`,
      auth ? RECONNECT_HINT[provider] : "The sign-in service is unavailable; try again later",
      auth ? "auth" : "network",
    );
  }
  return json as TokenResponse & { access_token: string };
}

function toCreds(json: TokenResponse & { access_token: string }, fallbackRefresh: string | null): OAuthCredentials {
  const refreshToken = json.refresh_token || fallbackRefresh;
  if (!refreshToken) {
    throw new MailConnectError(
      "No refresh token was returned",
      "Remove the app's access in your account's security settings and connect again",
      "auth",
    );
  }
  return {
    kind: "oauth",
    accessToken: json.access_token,
    refreshToken,
    expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000,
    ...(json.scope ? { scope: json.scope } : {}),
  };
}

export async function exchangeCode(provider: OAuthProvider, code: string, redirectUri: string): Promise<OAuthCredentials> {
  const client = await requireClient(provider);
  const json = await tokenRequest(provider, client, {
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
  });
  return toCreds(json, null);
}

/** New access token. Google usually omits a new refresh token: the old one is kept. */
export async function refreshToken(provider: OAuthProvider, refresh: string): Promise<OAuthCredentials> {
  const client = await requireClient(provider);
  const json = await tokenRequest(provider, client, { grant_type: "refresh_token", refresh_token: refresh });
  return toCreds(json, refresh);
}

// ---------------------------------------------------------------- HTTP helpers

/** HTTP error from a provider API; `status` lets connectors react to 404/410. */
export class ProviderHttpError extends MailConnectError {
  constructor(
    message: string,
    hint: string,
    code: MailConnectError["code"],
    public status: number,
  ) {
    super(message, hint, code);
    this.name = "ProviderHttpError";
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function retryDelay(res: Response | null, attempt: number): number {
  const h = res?.headers.get("retry-after");
  let ms = 1000 * 2 ** (attempt - 1);
  if (h) {
    const n = Number(h);
    if (Number.isFinite(n)) ms = n * 1000;
    else {
      const d = Date.parse(h);
      if (!Number.isNaN(d)) ms = d - Date.now();
    }
  }
  return Math.min(Math.max(ms, 0), 30_000);
}

/** fetch with up to `tries` attempts on 429/503 (honouring Retry-After) and network errors. */
export async function fetchWithRetry(url: string, init: RequestInit, tries = 3): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, init);
    } catch (e) {
      if (attempt >= tries) {
        throw new MailConnectError(
          `Network error: ${e instanceof Error ? e.message : String(e)}`,
          "Check the server's internet connection and try again",
          "network",
        );
      }
      await sleep(retryDelay(null, attempt));
      continue;
    }
    if ((res.status === 429 || res.status === 503) && attempt < tries) {
      await sleep(retryDelay(res, attempt));
      continue;
    }
    return res;
  }
}

/** Reads `{ error: { message } }` (Gmail and Graph both use it). */
export async function errorMessage(res: Response): Promise<string> {
  try {
    const text = await res.text();
    try {
      const json: unknown = JSON.parse(text);
      if (json && typeof json === "object" && "error" in json) {
        const err = (json as { error: unknown }).error;
        if (typeof err === "string") return err;
        if (err && typeof err === "object" && "message" in err && typeof err.message === "string") return err.message;
      }
    } catch {
      // not JSON
    }
    return text.slice(0, 200) || res.statusText;
  } catch {
    return res.statusText;
  }
}

/** Runs `fn` over `items` with at most `limit` in flight; keeps order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
