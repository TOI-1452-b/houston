import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const settings: Record<string, unknown> = {};
vi.mock("@/lib/settings", () => ({
  getSetting: vi.fn(async (k: string, fb?: unknown) => (k in settings ? settings[k] : fb)),
  setSetting: vi.fn(async (k: string, v: unknown) => {
    settings[k] = v;
  }),
}));

import { MailConnectError } from "./types";
import {
  backoffDelay,
  fetchWithRetry,
  getOAuthClient,
  isRateLimited,
  parseRetryAfter,
  readApiError,
  refreshToken,
  retryEnv,
} from "./oauth";

type Call = { url: string; init: RequestInit };
let calls: Call[];

function stubFetch(...responses: (() => Response)[]) {
  calls = [];
  let i = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const r = responses[Math.min(i++, responses.length - 1)];
      return r();
    }),
  );
}

beforeEach(() => {
  for (const k of Object.keys(settings)) delete settings[k];
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("getOAuthClient", () => {
  it("returns null when not configured", async () => {
    expect(await getOAuthClient("google")).toBeNull();
    expect(await getOAuthClient("microsoft")).toBeNull();
  });

  it("prefers the shared Settings › Connections client (VITA-153) and falls back to mail.* keys", async () => {
    settings["mail.google.clientId"] = "mail-id";
    settings["mail.google.clientSecret"] = "mail-secret";
    expect(await getOAuthClient("google")).toMatchObject({ clientId: "mail-id", clientSecret: "mail-secret" });
    settings["google.clientId"] = "shared-id";
    settings["google.clientSecret"] = "shared-secret";
    expect(await getOAuthClient("google")).toMatchObject({ clientId: "shared-id", clientSecret: "shared-secret" });
  });

  it("google needs a secret; microsoft defaults tenant to common", async () => {
    settings["google.clientId"] = "id";
    expect(await getOAuthClient("google")).toBeNull();
    settings["microsoft.clientId"] = "ms";
    expect(await getOAuthClient("microsoft")).toEqual({ clientId: "ms", clientSecret: null, tenant: "common" });
    settings["mail.microsoft.tenant"] = "contoso";
    expect((await getOAuthClient("microsoft"))?.tenant).toBe("contoso");
  });
});

describe("token endpoints", () => {
  beforeEach(() => {
    settings["mail.google.clientId"] = "gid";
    settings["mail.google.clientSecret"] = "gsecret";
    settings["mail.microsoft.clientId"] = "mid";
    settings["mail.microsoft.clientSecret"] = "msecret";
  });

  it("refreshToken keeps the old refresh token when Google omits it", async () => {
    stubFetch(() => Response.json({ access_token: "new", expires_in: 60 }));
    const c = await refreshToken("google", "old-rt");
    expect(c.accessToken).toBe("new");
    expect(c.refreshToken).toBe("old-rt");
  });

  it("microsoft refresh hits the tenant endpoint with scope", async () => {
    stubFetch(() => Response.json({ access_token: "a", refresh_token: "r2", expires_in: 60 }));
    const c = await refreshToken("microsoft", "r1");
    expect(c.refreshToken).toBe("r2");
    expect(calls[0].url).toBe("https://login.microsoftonline.com/common/oauth2/v2.0/token");
    expect(new URLSearchParams(String(calls[0].init.body)).get("scope")).toContain("Mail.Send");
  });

  it("invalid_grant becomes an auth error with a reconnect hint", async () => {
    stubFetch(() => Response.json({ error: "invalid_grant", error_description: "Token revoked" }, { status: 400 }));
    const err = await refreshToken("google", "rt").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MailConnectError);
    expect((err as MailConnectError).code).toBe("auth");
    expect((err as MailConnectError).hint).toMatch(/Reconnect Google/);
  });
});

describe("fetchWithRetry", () => {
  it("retries 429/503 honouring Retry-After, max 3 tries", async () => {
    stubFetch(
      () => new Response("", { status: 429, headers: { "Retry-After": "0" } }),
      () => new Response("", { status: 503, headers: { "Retry-After": "0" } }),
      () => new Response("ok", { status: 200 }),
    );
    const res = await fetchWithRetry("https://x", {});
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(3);
  });

  it("returns the last 429 after 3 tries", async () => {
    stubFetch(() => new Response("", { status: 429, headers: { "Retry-After": "0" } }));
    const res = await fetchWithRetry("https://x", {});
    expect(res.status).toBe(429);
    expect(calls).toHaveLength(3);
  });
});

describe("backoff and rate-limit detection", () => {
  it("parses Retry-After as seconds or HTTP date", () => {
    expect(parseRetryAfter("7")).toBe(7000);
    expect(parseRetryAfter(new Date(1_000_000 + 5000).toUTCString(), 1_000_000)).toBeGreaterThanOrEqual(4000);
    expect(parseRetryAfter(null)).toBeNull();
    expect(parseRetryAfter("soon")).toBeNull();
  });

  it("exponential backoff, capped, jittered to 50–100 %", () => {
    const o = { baseMs: 1000, capMs: 8000 };
    expect([1, 2, 3, 4, 5].map((a) => backoffDelay(a, o, 1))).toEqual([1000, 2000, 4000, 8000, 8000]);
    expect(backoffDelay(3, o, 0)).toBe(2000);
    expect(backoffDelay(3, o, 0.5)).toBe(3000);
  });

  it("recognises Google's and Microsoft's slow-down answers only", async () => {
    const info = (status: number, body: unknown) => readApiError(new Response(JSON.stringify(body), { status }));
    expect(isRateLimited(await info(403, { error: { message: "x", errors: [{ reason: "rateLimitExceeded" }] } }))).toBe(true);
    expect(isRateLimited(await info(403, { error: { message: "x", errors: [{ reason: "userRateLimitExceeded" }] } }))).toBe(true);
    expect(isRateLimited(await info(403, { error: { message: "Quota exceeded for quota metric 'Total Query Cost'" } }))).toBe(true);
    expect(isRateLimited(await info(403, { error: { message: "x", status: "RESOURCE_EXHAUSTED" } }))).toBe(true);
    expect(isRateLimited(await info(403, { error: { message: "x", details: [{ reason: "RATE_LIMIT_EXCEEDED" }] } }))).toBe(true);
    expect(isRateLimited(await info(429, {}))).toBe(true);
    expect(isRateLimited(await info(403, { error: { message: "Insufficient Permission", errors: [{ reason: "insufficientPermissions" }] } }))).toBe(false);
    expect(isRateLimited(await info(403, { error: { message: "x", errors: [{ reason: "dailyLimitExceeded" }] } }))).toBe(false);
    expect(isRateLimited(await info(401, { error: { message: "rate limit" } }))).toBe(false);
  });
});

describe("fetchWithRetry backoff", () => {
  const real = { ...retryEnv };
  let slept: number[];
  beforeEach(() => {
    slept = [];
    retryEnv.sleep = async (ms) => void slept.push(ms);
    retryEnv.random = () => 1;
  });
  afterEach(() => Object.assign(retryEnv, real));

  it("retries a Google 403 rate limit with exponential backoff when no Retry-After is given", async () => {
    const quota = () => Response.json({ error: { message: "x", errors: [{ reason: "rateLimitExceeded" }] } }, { status: 403 });
    stubFetch(quota, quota, () => new Response("ok"));
    expect((await fetchWithRetry("https://x", {})).status).toBe(200);
    expect(slept).toEqual([2000, 4000]);
  });

  it("does not retry a 403 that is not a rate limit", async () => {
    stubFetch(() => Response.json({ error: { message: "no", errors: [{ reason: "insufficientPermissions" }] } }, { status: 403 }));
    expect((await fetchWithRetry("https://x", {})).status).toBe(403);
    expect(calls).toHaveLength(1);
  });

  it("hands a long Retry-After back instead of sleeping through it", async () => {
    stubFetch(() => new Response("", { status: 429, headers: { "Retry-After": "300" } }));
    const res = await fetchWithRetry("https://x", {});
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("300");
    expect(calls).toHaveLength(1);
    expect(slept).toEqual([]);
  });

  it("the returned response body is still readable after the rate-limit check", async () => {
    stubFetch(() => Response.json({ error: { message: "Quota exceeded for quota metric", errors: [{ reason: "rateLimitExceeded" }] } }, { status: 403 }));
    const res = await fetchWithRetry("https://x", {});
    expect((await readApiError(res)).reasons).toEqual(["rateLimitExceeded"]);
  });
});
