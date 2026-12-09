// OAuth layer of "Continue with Google / Microsoft" (VITA-153) against mocked provider endpoints.
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  buildAuthUrl,
  challengeFor,
  ConnectError,
  createVerifier,
  describeOAuthError,
  exchangeCode,
  fetchProfile,
  grantedModules,
  parseScopes,
  refreshTokens,
  revokeGrant,
  scopesFor,
  testAppClient,
  type AppClient,
} from "./providers";

const google: AppClient = { clientId: "123-abc.apps.googleusercontent.com", clientSecret: "g-secret", tenant: "" };
const ms: AppClient = { clientId: "11111111-2222-3333-4444-555555555555", clientSecret: "m-secret", tenant: "common" };

type Call = { url: string; init?: RequestInit; form: URLSearchParams };
function mockFetch(handler: (c: Call) => { status?: number; body: unknown }) {
  const calls: Call[] = [];
  const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const c = { url: String(url), init, form: new URLSearchParams(typeof init?.body === "string" ? init.body : "") };
    calls.push(c);
    const r = handler(c);
    return new Response(typeof r.body === "string" ? r.body : JSON.stringify(r.body), { status: r.status ?? 200, headers: { "Content-Type": "application/json" } });
  });
  return { f: f as unknown as typeof fetch, calls };
}

const idToken = (claims: Record<string, unknown>) => `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.y`;

describe("PKCE and state", () => {
  it("verifier is RFC 7636 sized and the challenge is S256 base64url", () => {
    const v = createVerifier();
    expect(v).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    expect(challengeFor(v)).toBe(createHash("sha256").update(v).digest("base64url"));
    expect(createVerifier()).not.toBe(v);
  });

  it("Google auth URL: PKCE, state, offline access, incremental consent, only the requested modules", () => {
    const u = new URL(buildAuthUrl({ provider: "google", client: google, redirectUri: "https://h.example/api/connect/google/callback", state: "st", codeChallenge: "ch", modules: ["calendar"], loginHint: "me@gmail.com" }));
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    const q = u.searchParams;
    expect(q.get("state")).toBe("st");
    expect(q.get("code_challenge")).toBe("ch");
    expect(q.get("code_challenge_method")).toBe("S256");
    expect(q.get("access_type")).toBe("offline");
    expect(q.get("include_granted_scopes")).toBe("true");
    expect(q.get("prompt")).toBe("consent");
    expect(q.get("login_hint")).toBe("me@gmail.com");
    expect(q.get("scope")).toContain("calendar.events");
    expect(q.get("scope")).not.toContain("gmail");
  });

  it("Microsoft auth URL asks for offline_access and the mail scopes when mail is on", () => {
    const u = new URL(buildAuthUrl({ provider: "microsoft", client: ms, redirectUri: "https://h/cb", state: "s", codeChallenge: "c", modules: ["calendar", "mail"] }));
    expect(u.pathname).toBe("/common/oauth2/v2.0/authorize");
    const scope = u.searchParams.get("scope")!.split(" ");
    expect(scope).toEqual(expect.arrayContaining(["offline_access", "Calendars.ReadWrite", "Mail.ReadWrite", "Mail.Send"]));
    expect(u.searchParams.get("response_mode")).toBe("query");
  });
});

describe("scopes → modules", () => {
  it("normalises Graph prefixes and detects granted modules", () => {
    const s = parseScopes("https://graph.microsoft.com/Calendars.ReadWrite https://graph.microsoft.com/User.Read openid profile offline_access");
    expect(s).toContain("calendars.readwrite");
    expect(grantedModules("microsoft", s)).toEqual(["calendar"]);
    expect(grantedModules("microsoft", parseScopes(scopesFor("microsoft", ["calendar", "mail"]).join(" ")))).toEqual(["calendar", "mail"]);
  });

  it("Google partial consent (mail unticked) only links calendar", () => {
    const s = parseScopes("openid https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/gmail.send");
    expect(grantedModules("google", s)).toEqual(["calendar"]);
  });
});

describe("token exchange", () => {
  it("sends code, redirect URI, PKCE verifier and client secret; returns tokens and granted scopes", async () => {
    const { f, calls } = mockFetch(() => ({ body: { access_token: "at", refresh_token: "rt", expires_in: 3599, scope: "openid https://www.googleapis.com/auth/calendar.events", id_token: "x.y.z" } }));
    const t = await exchangeCode({ provider: "google", client: google, code: "c0de", redirectUri: "https://h/cb", verifier: "ver", modules: ["calendar"] }, f);
    expect(calls[0].url).toBe("https://oauth2.googleapis.com/token");
    expect(Object.fromEntries(calls[0].form)).toMatchObject({ grant_type: "authorization_code", code: "c0de", redirect_uri: "https://h/cb", code_verifier: "ver", client_id: google.clientId, client_secret: "g-secret" });
    expect(t).toMatchObject({ accessToken: "at", refreshToken: "rt", idToken: "x.y.z" });
    expect(t.expiresAt).toBeGreaterThan(Date.now() + 3500_000);
    expect(t.scopes).toContain("https://www.googleapis.com/auth/calendar.events");
  });

  it("Microsoft token request carries the scope and goes to the tenant authority", async () => {
    const { f, calls } = mockFetch(() => ({ body: { access_token: "at", refresh_token: "rt", expires_in: 3600, scope: "Calendars.ReadWrite" } }));
    await exchangeCode({ provider: "microsoft", client: ms, code: "c", redirectUri: "https://h/cb", verifier: "v", modules: ["calendar"] }, f);
    expect(calls[0].url).toBe("https://login.microsoftonline.com/common/oauth2/v2.0/token");
    expect(calls[0].form.get("scope")).toContain("Calendars.ReadWrite");
  });

  it("no refresh token → readable error", async () => {
    const { f } = mockFetch(() => ({ body: { access_token: "at", expires_in: 3600 } }));
    await expect(exchangeCode({ provider: "google", client: google, code: "c", redirectUri: "r", verifier: "v", modules: [] }, f)).rejects.toThrow(/no refresh token/);
  });

  it("admin consent needed on a work tenant is said clearly", async () => {
    const { f } = mockFetch(() => ({ status: 400, body: { error: "invalid_grant", error_description: "AADSTS65001: The user or administrator has not consented" } }));
    const e = await exchangeCode({ provider: "microsoft", client: ms, code: "c", redirectUri: "r", verifier: "v", modules: ["mail"] }, f).catch((x) => x);
    expect(e).toBeInstanceOf(ConnectError);
    expect(e.code).toBe("admin_consent");
    expect(e.message).toMatch(/IT admin/);
  });

  it("callback errors map to next steps", () => {
    expect(describeOAuthError("google", "access_denied").code).toBe("denied");
    expect(describeOAuthError("microsoft", "consent_required", "AADSTS90094: admin approval").code).toBe("admin_consent");
    expect(describeOAuthError("google", "redirect_uri_mismatch").message).toMatch(/redirect URI/);
    expect(describeOAuthError("microsoft", "invalid_client", "AADSTS7000215: Invalid client secret").code).toBe("config");
  });
});

describe("refresh", () => {
  it("keeps the old refresh token when Google sends none", async () => {
    const { f, calls } = mockFetch(() => ({ body: { access_token: "new", expires_in: 3600 } }));
    const t = await refreshTokens({ provider: "google", client: google, refreshToken: "rt", scopes: ["openid"] }, f);
    expect(calls[0].form.get("grant_type")).toBe("refresh_token");
    expect(calls[0].form.get("scope")).toBeNull();
    expect(t).toMatchObject({ accessToken: "new", refreshToken: "rt", scopes: ["openid"] });
  });

  it("stores Microsoft's rotated refresh token and asks for the granted scopes (without OIDC ones)", async () => {
    const { f, calls } = mockFetch(() => ({ body: { access_token: "new", refresh_token: "rt2", expires_in: 3600 } }));
    const t = await refreshTokens({ provider: "microsoft", client: ms, refreshToken: "rt", scopes: ["openid", "offline_access", "calendars.readwrite", "mail.readwrite"] }, f);
    expect(t.refreshToken).toBe("rt2");
    expect(calls[0].form.get("scope")).toBe("offline_access calendars.readwrite mail.readwrite");
  });

  it("revoked / expired refresh token → reconnect", async () => {
    const { f } = mockFetch(() => ({ status: 400, body: { error: "invalid_grant", error_description: "Token has been expired or revoked." } }));
    const e = await refreshTokens({ provider: "google", client: google, refreshToken: "rt", scopes: [] }, f).catch((x) => x);
    expect(e).toBeInstanceOf(ConnectError);
    expect(e.code).toBe("reconnect");
  });

  it("wrong client secret is a setup problem, not a dead account", async () => {
    const { f } = mockFetch(() => ({ status: 401, body: { error: "invalid_client", error_description: "AADSTS7000215: Invalid client secret provided." } }));
    const e = await refreshTokens({ provider: "microsoft", client: ms, refreshToken: "rt", scopes: [] }, f).catch((x) => x);
    expect(e.code).toBe("config");
  });

  it("provider outage → network (retried later, account stays connected)", async () => {
    const { f } = mockFetch(() => ({ status: 503, body: "busy" }));
    const e = await refreshTokens({ provider: "google", client: google, refreshToken: "rt", scopes: [] }, f).catch((x) => x);
    expect(e.code).toBe("network");
  });
});

describe("revoke", () => {
  it("Google: posts the token to the revoke endpoint", async () => {
    const { f, calls } = mockFetch(() => ({ body: {} }));
    expect(await revokeGrant("google", "rt", {}, f)).toEqual({ revoked: true });
    expect(calls[0].url).toBe("https://oauth2.googleapis.com/revoke");
    expect(calls[0].form.get("token")).toBe("rt");
  });

  it("Google: an already invalid token counts as revoked", async () => {
    const { f } = mockFetch(() => ({ status: 400, body: { error: "invalid_token" } }));
    expect((await revokeGrant("google", "rt", {}, f)).revoked).toBe(true);
  });

  it("Microsoft: no endpoint, returns the page to remove the app", async () => {
    const { f, calls } = mockFetch(() => ({ body: {} }));
    expect(await revokeGrant("microsoft", "rt", { work: true }, f)).toEqual({ revoked: false, manualUrl: "https://myapplications.microsoft.com/" });
    expect((await revokeGrant("microsoft", "rt", {}, f)).manualUrl).toBe("https://account.live.com/consent/Manage");
    expect(calls).toHaveLength(0);
  });
});

describe("profile", () => {
  it("Microsoft: email from Graph, tenant from the id token", async () => {
    const { f } = mockFetch(() => ({ body: { displayName: "Lena", mail: null, userPrincipalName: "Lena@Contoso.com" } }));
    const p = await fetchProfile("microsoft", { accessToken: "at", idToken: idToken({ tid: "tenant-1" }) }, f);
    expect(p).toEqual({ email: "lena@contoso.com", name: "Lena", tenantId: "tenant-1" });
  });

  it("Google: falls back to id token claims when userinfo fails", async () => {
    const { f } = mockFetch(() => ({ status: 500, body: {} }));
    const p = await fetchProfile("google", { accessToken: "at", idToken: idToken({ email: "me@gmail.com", name: "Me" }) }, f);
    expect(p.email).toBe("me@gmail.com");
  });
});

describe("setup test button", () => {
  const ok = { provider: "google" as const, client: google, redirectUri: "https://h/api/connect/google/callback" };
  it("invalid_grant for the dummy code means the client is valid", async () => {
    const { f } = mockFetch(() => ({ status: 400, body: { error: "invalid_grant", error_description: "Malformed auth code." } }));
    expect((await testAppClient(ok, f)).ok).toBe(true);
  });
  it("invalid_client means the ID or secret is wrong", async () => {
    const { f } = mockFetch(() => ({ status: 401, body: { error: "invalid_client" } }));
    expect(await testAppClient(ok, f)).toMatchObject({ ok: false });
  });
  it("expired Microsoft secret is named", async () => {
    const { f } = mockFetch(() => ({ status: 401, body: { error: "invalid_client", error_description: "AADSTS7000222: The provided client secret keys are expired." } }));
    expect((await testAppClient({ provider: "microsoft", client: ms, redirectUri: "https://h/cb" }, f)).message).toMatch(/expired/);
  });
  it("rejects http redirect URIs and malformed client IDs before calling out", async () => {
    const { f, calls } = mockFetch(() => ({ body: {} }));
    expect((await testAppClient({ ...ok, redirectUri: "http://dash.example/cb" }, f)).ok).toBe(false);
    expect((await testAppClient({ ...ok, client: { ...google, clientId: "nope" } }, f)).ok).toBe(false);
    expect(calls).toHaveLength(0);
  });
});
