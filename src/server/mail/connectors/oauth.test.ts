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
  authorizeUrl,
  exchangeCode,
  fetchWithRetry,
  getOAuthClient,
  redirectUriFor,
  refreshToken,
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

describe("authorizeUrl / redirectUriFor", () => {
  it("builds the redirect uri from APP_URL", () => {
    vi.stubEnv("APP_URL", "https://houston.example.com/");
    expect(redirectUriFor("google")).toBe("https://houston.example.com/api/mail/oauth/google/callback");
  });

  it("google asks for offline access with consent and gmail scopes", async () => {
    settings["mail.google.clientId"] = "gid";
    settings["mail.google.clientSecret"] = "gsecret";
    const u = new URL(await authorizeUrl("google", "st", "http://localhost:3000/cb"));
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(u.searchParams.get("access_type")).toBe("offline");
    expect(u.searchParams.get("prompt")).toBe("consent");
    expect(u.searchParams.get("state")).toBe("st");
    expect(u.searchParams.get("scope")).toContain("https://www.googleapis.com/auth/gmail.modify");
    expect(u.searchParams.get("scope")).toContain("https://www.googleapis.com/auth/gmail.send");
  });

  it("microsoft uses the tenant and Mail scopes", async () => {
    settings["mail.microsoft.clientId"] = "mid";
    settings["mail.microsoft.tenant"] = "org";
    const u = new URL(await authorizeUrl("microsoft", "st", "http://localhost:3000/cb"));
    expect(u.pathname).toBe("/org/oauth2/v2.0/authorize");
    expect(u.searchParams.get("scope")).toBe("offline_access Mail.ReadWrite Mail.Send User.Read");
  });

  it("throws a MailConnectError when not configured", async () => {
    await expect(authorizeUrl("google", "s", "r")).rejects.toBeInstanceOf(MailConnectError);
  });
});

describe("token endpoints", () => {
  beforeEach(() => {
    settings["mail.google.clientId"] = "gid";
    settings["mail.google.clientSecret"] = "gsecret";
    settings["mail.microsoft.clientId"] = "mid";
    settings["mail.microsoft.clientSecret"] = "msecret";
  });

  it("exchangeCode posts the code and returns credentials", async () => {
    stubFetch(() => Response.json({ access_token: "at", refresh_token: "rt", expires_in: 3600, scope: "s" }));
    const before = Date.now();
    const c = await exchangeCode("google", "the-code", "http://x/cb");
    expect(c).toMatchObject({ kind: "oauth", accessToken: "at", refreshToken: "rt", scope: "s" });
    expect(c.expiresAt).toBeGreaterThanOrEqual(before + 3_599_000);
    expect(calls[0].url).toBe("https://oauth2.googleapis.com/token");
    const body = new URLSearchParams(String(calls[0].init.body));
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("code")).toBe("the-code");
    expect(body.get("client_secret")).toBe("gsecret");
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
    expect((err as MailConnectError).hint).toMatch(/Reconnect Gmail/);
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
