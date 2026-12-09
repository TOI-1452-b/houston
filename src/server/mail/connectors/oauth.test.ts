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
  fetchWithRetry,
  getOAuthClient,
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
