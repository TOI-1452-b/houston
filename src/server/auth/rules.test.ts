import { afterEach, describe, expect, it, vi } from "vitest";
import { allowsServerAction, decide, devBypass, isBootstrapBlockedAuthPath, isPublicPath, safeNext } from "./rules";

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
