import { afterEach, describe, expect, it, vi } from "vitest";
import {
  allowsServerAction,
  decide,
  devBypass,
  isBootstrapBlockedAuthPath,
  isCrossOriginApiWrite,
  isPublicPath,
  isServerActionRequest,
  mayConfigureSetupMail,
  safeNext,
} from "./rules";

describe("decide", () => {
  it("keeps /mcp, /api/health and /api/auth outside session auth", () => {
    for (const p of ["/mcp", "/api/health", "/api/auth/sign-in/email"]) {
      expect(isPublicPath(p)).toBe(true);
      expect(decide(p, "none", true)).toEqual({ action: "allow" });
      expect(decide(p, "none", false)).toEqual({ action: "allow" });
    }
  });

  it("sends everyone to /setup before setup is done", () => {
    expect(decide("/", "none", false)).toEqual({ action: "redirect", to: "/login?next=/setup" });
    expect(decide("/news", "bootstrap", false)).toEqual({ action: "redirect", to: "/setup" });
    expect(decide("/setup", "none", false)).toEqual({ action: "redirect", to: "/login?next=/setup" });
    expect(decide("/setup", "bootstrap", false)).toEqual({ action: "allow" });
    expect(decide("/setup", "owner", false)).toEqual({ action: "allow" });
  });

  it("gives the bootstrap account 403 on every API", () => {
    expect(decide("/api/search", "bootstrap", false)).toEqual({ action: "deny", status: 403 });
    expect(decide("/api/search", "bootstrap", true)).toEqual({ action: "deny", status: 403 });
    expect(decide("/projects", "bootstrap", true)).toEqual({ action: "deny", status: 403 });
  });

  it("requires a session for pages and APIs after setup", () => {
    expect(decide("/", "none", true)).toEqual({ action: "redirect", to: "/login" });
    expect(decide("/projects/3", "none", true, "?tab=x")).toEqual({
      action: "redirect",
      to: "/login?next=%2Fprojects%2F3%3Ftab%3Dx",
    });
    expect(decide("/api/search", "none", true)).toEqual({ action: "deny", status: 401 });
    expect(decide("/api/search", "owner", true)).toEqual({ action: "allow" });
    expect(decide("/settings", "owner", true)).toEqual({ action: "allow" });
  });

  it("hides /setup after setup and skips /login for the owner", () => {
    expect(decide("/setup", "owner", true)).toEqual({ action: "deny", status: 404 });
    expect(decide("/setup", "none", true)).toEqual({ action: "deny", status: 404 });
    expect(decide("/login", "owner", true)).toEqual({ action: "redirect", to: "/" });
  });
});

describe("safeNext", () => {
  it("only allows relative same-site paths", () => {
    expect(safeNext("/projects")).toBe("/projects");
    expect(safeNext("//evil.com")).toBe("/");
    expect(safeNext("https://evil.com")).toBe("/");
    expect(safeNext("/\\evil.com")).toBe("/");
    // QA AUTH-2: browsers strip tabs/newlines, so these resolve to //evil.com
    expect(safeNext("/\t/evil.com")).toBe("/");
    expect(safeNext("/\n/evil.com")).toBe("/");
    expect(safeNext("/\r/evil.com/x")).toBe("/");
    expect(safeNext("/x\\y")).toBe("/");
    expect(safeNext("/notes?settings=email#a")).toBe("/notes?settings=email#a");
    expect(safeNext(null, "/setup")).toBe("/setup");
  });
});

describe("devBypass", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("never applies in production", () => {
    vi.stubEnv("DEV_AUTH_BYPASS", "true");
    vi.stubEnv("NODE_ENV", "production");
    expect(devBypass()).toBe(false);
    vi.stubEnv("NODE_ENV", "development");
    expect(devBypass()).toBe(true);
  });
});

describe("bootstrap and Better Auth endpoints", () => {
  it("blocks account changes but keeps sign-in and verification open", () => {
    expect(isBootstrapBlockedAuthPath("/api/auth/change-password")).toBe(true);
    expect(isBootstrapBlockedAuthPath("/api/auth/two-factor/enable")).toBe(true);
    expect(isBootstrapBlockedAuthPath("/api/auth/revoke-sessions")).toBe(true);
    expect(isBootstrapBlockedAuthPath("/api/auth/sign-in/username")).toBe(false);
    expect(isBootstrapBlockedAuthPath("/api/auth/email-otp/verify-email")).toBe(false);
    expect(isBootstrapBlockedAuthPath("/api/auth/get-session")).toBe(false);
    expect(isBootstrapBlockedAuthPath("/api/search")).toBe(false);
  });
});

describe("login redirect keeps the target", () => {
  it("keeps the query on / (QA AUTH-3)", () => {
    expect(decide("/", "none", true, "?settings=notifications")).toEqual({
      action: "redirect",
      to: "/login?next=%2F%3Fsettings%3Dnotifications",
    });
  });
});

describe("allowsServerAction", () => {
  it("refuses actions on public pages, even for the owner", () => {
    for (const p of ["/login", "/forgot-password", "/reset-password", "/mcp", "/api/health"]) {
      expect(allowsServerAction(p, decide(p, "owner", true))).toBe(false);
      expect(allowsServerAction(p, decide(p, "none", true))).toBe(false);
    }
  });

  it("follows the page gate elsewhere", () => {
    expect(allowsServerAction("/notes", decide("/notes", "owner", true))).toBe(true);
    expect(allowsServerAction("/notes", decide("/notes", "none", true))).toBe(false);
    expect(allowsServerAction("/setup", decide("/setup", "bootstrap", false))).toBe(true);
    expect(allowsServerAction("/setup", decide("/setup", "owner", true))).toBe(false);
    expect(allowsServerAction("/news", decide("/news", "bootstrap", false))).toBe(false);
  });
});

const hdrs = (o: Record<string, string>) => new Headers(o);

describe("isServerActionRequest (SEC-AUTH-4)", () => {
  it("sees fetch actions and form-posted MPA actions on pages", () => {
    expect(isServerActionRequest("POST", "/forgot-password", hdrs({ "next-action": "abc" }))).toBe(true);
    expect(
      isServerActionRequest("POST", "/forgot-password", hdrs({ "content-type": "multipart/form-data; boundary=x" })),
    ).toBe(true);
    expect(
      isServerActionRequest("POST", "/notes/x.png", hdrs({ "content-type": "application/x-www-form-urlencoded" })),
    ).toBe(true);
  });
  it("ignores reads, JSON posts and route handlers", () => {
    expect(isServerActionRequest("GET", "/login", hdrs({ "next-action": "abc" }))).toBe(false);
    expect(isServerActionRequest("POST", "/login", hdrs({ "content-type": "application/json" }))).toBe(false);
    expect(
      isServerActionRequest("POST", "/api/auth/sign-in/email", hdrs({ "content-type": "multipart/form-data" })),
    ).toBe(false);
    expect(
      isServerActionRequest(
        "POST",
        "/api/telegram/webhook/s",
        hdrs({ "content-type": "application/x-www-form-urlencoded" }),
      ),
    ).toBe(false);
    expect(isServerActionRequest("POST", "/mcp", hdrs({ "content-type": "multipart/form-data" }))).toBe(false);
  });
});

describe("isCrossOriginApiWrite (SEC-AUTH-5)", () => {
  const host = { host: "houston.example.com" };
  it("allows same-origin writes, reads and non-browser clients", () => {
    expect(isCrossOriginApiWrite("POST", "/api/notes", hdrs({ ...host, origin: "https://houston.example.com" }))).toBe(
      false,
    );
    expect(
      isCrossOriginApiWrite(
        "POST",
        "/api/notes",
        hdrs({ ...host, origin: "https://houston.example.com", "sec-fetch-site": "same-origin" }),
      ),
    ).toBe(false);
    expect(isCrossOriginApiWrite("GET", "/api/notes", hdrs({ ...host, origin: "https://evil.example.com" }))).toBe(
      false,
    );
    expect(isCrossOriginApiWrite("POST", "/api/notes", hdrs(host))).toBe(false);
  });
  it("refuses writes from sibling subdomains and other sites", () => {
    expect(
      isCrossOriginApiWrite("POST", "/api/notes/quick", hdrs({ ...host, origin: "https://evil.example.com" })),
    ).toBe(true);
    expect(
      isCrossOriginApiWrite(
        "DELETE",
        "/api/notes/3",
        hdrs({ ...host, origin: "https://houston.example.com", "sec-fetch-site": "same-site" }),
      ),
    ).toBe(true);
    expect(
      isCrossOriginApiWrite("POST", "/api/overview/layout", hdrs({ ...host, "sec-fetch-site": "cross-site" })),
    ).toBe(true);
    expect(isCrossOriginApiWrite("POST", "/api/notes", hdrs({ ...host, origin: "null" }))).toBe(true);
  });
  it("uses the forwarded host behind a reverse proxy", () => {
    const h = hdrs({
      host: "web:3000",
      "x-forwarded-host": "houston.example.com",
      origin: "https://houston.example.com",
    });
    expect(isCrossOriginApiWrite("POST", "/api/notes", h)).toBe(false);
  });
  it("leaves public paths (webhooks, Better Auth, MCP) to their own checks", () => {
    for (const p of [
      "/api/telegram/webhook/s",
      "/api/notify/action",
      "/api/calendar/microsoft/notify",
      "/api/auth/sign-in/email",
      "/mcp",
    ])
      expect(
        isCrossOriginApiWrite("POST", p, hdrs({ ...host, origin: "https://evil.com", "sec-fetch-site": "cross-site" })),
      ).toBe(false);
  });
});

describe("mayConfigureSetupMail (SEC-AUTH-2)", () => {
  it("lets the owner always and the creating bootstrap session only before verification", () => {
    expect(mayConfigureSetupMail("owner", { emailVerified: true }, "s1", "s2")).toBe(true);
    expect(mayConfigureSetupMail("bootstrap", null, "s1", null)).toBe(true);
    expect(mayConfigureSetupMail("bootstrap", { emailVerified: false }, "s1", "s1")).toBe(true);
  });
  it("refuses another admin login and any admin login after verification", () => {
    expect(mayConfigureSetupMail("bootstrap", { emailVerified: false }, "s2", "s1")).toBe(false);
    expect(mayConfigureSetupMail("bootstrap", { emailVerified: false }, "s1", null)).toBe(false);
    expect(mayConfigureSetupMail("bootstrap", { emailVerified: true }, "s1", "s1")).toBe(false);
  });
});
