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

const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";
const msBase = (tenant: string) => `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0`;

export const RECONNECT_HINT: Record<OAuthProvider, string> = {
  google: "Reconnect Google in Settings › Connections: the sign-in was revoked or has expired",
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

/** Sleep + clock + randomness, swappable in tests. */
export const retryEnv = {
  sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
  now: () => Date.now(),
  random: () => Math.random(),
  /** Longest wait inside one request; a longer Retry-After is handed to the engine instead. */
  maxInlineWaitMs: 30_000,
};

/** Retry-After header (seconds or HTTP date) in ms, or null. */
export function parseRetryAfter(h: string | null | undefined, now = retryEnv.now()): number | null {
  if (!h) return null;
  const n = Number(h);
  if (Number.isFinite(n)) return Math.max(0, n * 1000);
  const d = Date.parse(h);
  return Number.isNaN(d) ? null : Math.max(0, d - now);
}

/**
 * Exponential backoff with jitter: base·2^(attempt-1), capped, then scaled to 50–100 %
 * so many clients (or many accounts) don't retry in lockstep.
 */
export function backoffDelay(attempt: number, opts: { baseMs: number; capMs: number }, random = retryEnv.random()): number {
  const exp = Math.min(opts.capMs, opts.baseMs * 2 ** Math.max(0, attempt - 1));
  return Math.round(exp * (0.5 + random * 0.5));
}

/** Parsed `{ error: … }` body of a Google / Microsoft API error. */
export type ApiErrorInfo = {
  status: number;
  message: string;
  /** Google `errors[].reason` + `details[].reason`, Microsoft `error.code`. */
  reasons: string[];
  /** Google `error.status` (RESOURCE_EXHAUSTED, PERMISSION_DENIED, …). */
  apiStatus: string | null;
  retryAfterMs: number | null;
};

function parseErrorBody(status: number, text: string, statusText: string): Omit<ApiErrorInfo, "retryAfterMs"> {
  const reasons: string[] = [];
  let message = "";
  let apiStatus: string | null = null;
  try {
    const json: unknown = JSON.parse(text);
    const err = json && typeof json === "object" && "error" in json ? (json as { error: unknown }).error : null;
    if (typeof err === "string") message = err;
    else if (err && typeof err === "object") {
      const e = err as { message?: unknown; status?: unknown; code?: unknown; errors?: unknown; details?: unknown };
      if (typeof e.message === "string") message = e.message;
      if (typeof e.status === "string") apiStatus = e.status;
      if (typeof e.code === "string") reasons.push(e.code); // Graph: "ErrorAccessDenied", "TooManyRequests"
      for (const list of [e.errors, e.details]) {
        if (!Array.isArray(list)) continue;
        for (const x of list) {
          const r = x && typeof x === "object" ? (x as { reason?: unknown }).reason : null;
          if (typeof r === "string") reasons.push(r);
        }
      }
    }
  } catch {
    // not JSON
  }
  return { status, message: message || text.slice(0, 200) || statusText, reasons, apiStatus };
}

/** Reads the error body once. Pass a clone if the caller still needs the body. */
export async function readApiError(res: Response): Promise<ApiErrorInfo> {
  let text = "";
  try {
    text = await res.text();
  } catch {
    // body unavailable
  }
  return { ...parseErrorBody(res.status, text, res.statusText), retryAfterMs: parseRetryAfter(res.headers.get("retry-after")) };
}

const RATE_REASONS = new Set([
  "rateLimitExceeded",
  "userRateLimitExceeded",
  "quotaExceeded",
  "RATE_LIMIT_EXCEEDED",
  "TooManyRequests",
  "ApplicationThrottled",
  "MailboxConcurrency",
]);

/**
 * True for "slow down" answers: 429, Google's 403 rateLimitExceeded / userRateLimitExceeded /
 * "Quota exceeded for quota metric …", RESOURCE_EXHAUSTED. Daily project limits
 * (dailyLimitExceeded) are deliberately not included: waiting a minute does not help there.
 */
export function isRateLimited(info: Pick<ApiErrorInfo, "status" | "message" | "reasons" | "apiStatus">): boolean {
  if (info.status === 429) return true;
  if (info.status !== 403) return false;
  if (info.reasons.some((r) => RATE_REASONS.has(r))) return true;
  if (info.apiStatus === "RESOURCE_EXHAUSTED") return true;
  return /quota exceeded for quota metric|rate ?limit exceeded|too many (concurrent )?requests/i.test(info.message);
}

async function shouldRetry(res: Response): Promise<boolean> {
  if (res.status === 429 || res.status === 503) return true;
  if (res.status !== 403) return false;
  return isRateLimited(await readApiError(res.clone()));
}

/**
 * fetch with up to `tries` attempts on network errors, 429 / 503 and Google's 403 rate-limit
 * answers. Waits Retry-After when given, otherwise exponential backoff with jitter. A Retry-After
 * longer than `retryEnv.maxInlineWaitMs` is not slept through: the response goes back to the
 * connector, which turns it into a "quota" error the engine schedules around.
 */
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
      await retryEnv.sleep(backoffDelay(attempt, { baseMs: 1000, capMs: 8000 }));
      continue;
    }
    if (attempt < tries && (await shouldRetry(res))) {
      const after = parseRetryAfter(res.headers.get("retry-after"));
      if (after !== null && after > retryEnv.maxInlineWaitMs) return res;
      await retryEnv.sleep(after ?? backoffDelay(attempt, { baseMs: 2000, capMs: retryEnv.maxInlineWaitMs }));
      continue;
    }
    return res;
  }
}

/** Reads `{ error: { message } }` (Gmail and Graph both use it). */
export async function errorMessage(res: Response): Promise<string> {
  return (await readApiError(res)).message;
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
