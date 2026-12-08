import { describe, it, expect, vi } from "vitest";
import {
  ADMIN_CONSENT_MESSAGE,
  authUrl,
  authedFetch,
  ensureAccessToken,
  exchangeCode,
  fetchAccountName,
  GOOGLE_TOKEN_URL,
  MICROSOFT_TOKEN_URL,
  oauthErrorMessage,
} from "./oauth";
import { ReconnectError, type OAuthCredentials } from "./types";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const creds = (over: Partial<OAuthCredentials> = {}): OAuthCredentials => ({
  clientId: "cid",
  clientSecret: "secret",
  refreshToken: "rt-old",
  accessToken: "at-old",
  expiresAt: Date.now() + 10_000, // within 60 s → refresh
  ...over,
});

describe("ensureAccessToken", () => {
  it("returns the current token while it is valid", async () => {
    const fetch = vi.fn();
    const c = creds({ expiresAt: Date.now() + 3600_000 });
    expect(await ensureAccessToken(c, { fetch }, GOOGLE_TOKEN_URL)).toBe("at-old");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refreshes near expiry, keeps the old refresh token and saves credentials", async () => {
    const fetch = vi.fn(async () => json({ access_token: "at-new", expires_in: 3600 }));
    const saveCredentials = vi.fn(async () => {});
    const c = creds();
    const token = await ensureAccessToken(c, { fetch, saveCredentials }, GOOGLE_TOKEN_URL);
    expect(token).toBe("at-new");
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(GOOGLE_TOKEN_URL);
    const body = new URLSearchParams(String(init.body));
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("refresh_token")).toBe("rt-old");
    expect(saveCredentials).toHaveBeenCalledWith(expect.objectContaining({ accessToken: "at-new", refreshToken: "rt-old" }));
    expect(c.expiresAt).toBeGreaterThan(Date.now() + 3000_000);
  });

  it("stores a rotated refresh token and passes extra params", async () => {
    const fetch = vi.fn(async () => json({ access_token: "at-new", refresh_token: "rt-new", expires_in: 3600 }));
    const saveCredentials = vi.fn(async () => {});
    await ensureAccessToken(creds(), { fetch, saveCredentials }, MICROSOFT_TOKEN_URL, { scope: "x" });
    const body = new URLSearchParams(String((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.get("scope")).toBe("x");
    expect(saveCredentials).toHaveBeenCalledWith(expect.objectContaining({ refreshToken: "rt-new" }));
  });

  it("invalid_grant → ReconnectError", async () => {
    const fetch = vi.fn(async () => json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, 400));
    await expect(ensureAccessToken(creds(), { fetch }, GOOGLE_TOKEN_URL)).rejects.toBeInstanceOf(ReconnectError);
  });

  it("no refresh token and expired → ReconnectError", async () => {
    await expect(
      ensureAccessToken(creds({ refreshToken: undefined, expiresAt: 1 }), { fetch: vi.fn() }, GOOGLE_TOKEN_URL),
    ).rejects.toBeInstanceOf(ReconnectError);
  });
});

describe("authedFetch", () => {
  it("retries once with a forced refresh on 401, then ReconnectError", async () => {
    const calls: string[] = [];
    const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      calls.push(u);
      if (u === GOOGLE_TOKEN_URL) return json({ access_token: "at-new", expires_in: 3600 });
      const auth = new Headers(init?.headers).get("Authorization");
      return auth === "Bearer at-new" ? json({ ok: true }) : json({}, 401);
    });
    const f = authedFetch(creds({ expiresAt: Date.now() + 3600_000 }), { fetch }, GOOGLE_TOKEN_URL);
    const res = await f("https://api.example/x");
    expect(res.status).toBe(200);
    expect(calls).toEqual(["https://api.example/x", GOOGLE_TOKEN_URL, "https://api.example/x"]);

    const always401 = vi.fn(async (url: string | URL | Request) =>
      String(url) === GOOGLE_TOKEN_URL ? json({ access_token: "a", expires_in: 3600 }) : json({}, 401),
    );
    const g = authedFetch(creds({ expiresAt: Date.now() + 3600_000 }), { fetch: always401 }, GOOGLE_TOKEN_URL);
    await expect(g("https://api.example/x")).rejects.toBeInstanceOf(ReconnectError);
  });
});

describe("authUrl / exchangeCode / account name", () => {
  it("builds Google and Microsoft consent URLs", () => {
    const g = new URL(authUrl("google", creds(), "https://app/cb", "st"));
    expect(g.origin + g.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(g.searchParams.get("access_type")).toBe("offline");
    expect(g.searchParams.get("prompt")).toBe("consent");
    expect(g.searchParams.get("scope")).toContain("calendar.events");
    expect(g.searchParams.get("state")).toBe("st");
    const m = new URL(authUrl("microsoft", creds(), "https://app/cb", "st"));
    expect(m.pathname).toBe("/common/oauth2/v2.0/authorize");
    expect(m.searchParams.get("scope")).toBe("offline_access User.Read Calendars.ReadWrite");
  });

  it("exchanges the code", async () => {
    const fetch = vi.fn(async () => json({ access_token: "at", refresh_token: "rt", expires_in: 3600 }));
    const out = await exchangeCode("google", { clientId: "c", clientSecret: "s", state: "x" }, "code1", "https://app/cb", fetch);
    expect(out).toMatchObject({ accessToken: "at", refreshToken: "rt", state: undefined });
    const body = new URLSearchParams(String((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("code")).toBe("code1");
  });

  it("maps a Microsoft admin consent error on code exchange", async () => {
    const fetch = vi.fn(async () =>
      json({ error: "invalid_grant", error_description: "AADSTS65001: The user or administrator has not consented" }, 400),
    );
    await expect(exchangeCode("microsoft", creds(), "c", "https://app/cb", fetch)).rejects.toThrow(ADMIN_CONSENT_MESSAGE);
  });

  it("fetches the account name", async () => {
    const fetch = vi.fn(async (url: string | URL | Request) =>
      String(url).includes("googleapis") ? json({ email: "me@gmail.com" }) : json({ mail: null, userPrincipalName: "me@corp.com" }),
    );
    expect(await fetchAccountName("google", "t", fetch)).toBe("me@gmail.com");
    expect(await fetchAccountName("microsoft", "t", fetch)).toBe("me@corp.com");
  });
});

describe("oauthErrorMessage", () => {
  it("maps admin consent and other errors", () => {
    expect(oauthErrorMessage("microsoft", "consent_required", "")).toBe(ADMIN_CONSENT_MESSAGE);
    expect(oauthErrorMessage("microsoft", "access_denied", "AADSTS90094: admin approval required")).toBe(ADMIN_CONSENT_MESSAGE);
    expect(oauthErrorMessage("google", "access_denied", "")).toMatch(/test user|In production/);
    expect(oauthErrorMessage("microsoft", "invalid_client", "")).toMatch(/client ID or secret/);
    expect(oauthErrorMessage("google", undefined, "Something odd")).toBe("Google sign-in failed: Something odd");
  });
});
