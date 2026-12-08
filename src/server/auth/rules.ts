// Pure access rules (VITA-93 / VITA-114), shared by src/proxy.ts and server code. Unit-tested.

export type Viewer = "none" | "bootstrap" | "owner";

export type Decision =
  | { action: "allow" }
  | { action: "redirect"; to: string }
  | { action: "deny"; status: 401 | 403 | 404 };

/** Reachable without a session. `/mcp` has its own bearer token, `/api/health` is for Docker. */
export function isPublicPath(p: string): boolean {
  return (
    p === "/mcp" ||
    p.startsWith("/mcp/") ||
    p === "/api/health" ||
    p.startsWith("/api/auth/") ||
    // Provider callbacks that authenticate themselves (secret path, signed link, Graph clientState).
    p.startsWith("/api/telegram/webhook/") ||
    p === "/api/notify/action" ||
    p === "/api/calendar/microsoft/notify" ||
    p === "/login" ||
    p === "/forgot-password" ||
    p === "/reset-password"
  );
}

/**
 * Better Auth endpoints the bootstrap `admin` must not use (VITA-114: it may only run /setup).
 * Sign-in/out, session lookup and email verification stay open for the wizard.
 */
export function isBootstrapBlockedAuthPath(p: string): boolean {
  if (!p.startsWith("/api/auth/")) return false;
  const rest = p.slice("/api/auth/".length);
  return /^(change-password|change-email|update-user|delete-user|set-password|two-factor|passkey|revoke-|list-sessions|link-social|unlink-account|list-accounts)/.test(
    rest,
  );
}

const isApi = (p: string) => p.startsWith("/api/");
const isSetup = (p: string) => p === "/setup" || p.startsWith("/setup/");

export function decide(path: string, viewer: Viewer, setupComplete: boolean, search = ""): Decision {
  if (isPublicPath(path)) {
    // Signed-in owner doesn't need the login page.
    if (path === "/login" && viewer === "owner" && setupComplete) return { action: "redirect", to: "/" };
    return { action: "allow" };
  }

  if (!setupComplete) {
    if (isSetup(path)) return viewer === "none" ? { action: "redirect", to: "/login?next=/setup" } : { action: "allow" };
    if (isApi(path)) return { action: "deny", status: viewer === "none" ? 401 : 403 };
    return { action: "redirect", to: viewer === "none" ? "/login?next=/setup" : "/setup" };
  }

  // Setup is done: /setup no longer exists, the bootstrap account is gone.
  if (isSetup(path)) return { action: "deny", status: 404 };
  if (viewer === "owner") return { action: "allow" };
  if (isApi(path)) return { action: "deny", status: viewer === "none" ? 401 : 403 };
  if (viewer === "bootstrap") return { action: "deny", status: 403 };
  const next = path === "/" ? "" : `?next=${encodeURIComponent(path + search)}`;
  return { action: "redirect", to: `/login${next}` };
}

/** Only same-site relative paths are allowed as post-login targets. */
export function safeNext(next: string | null | undefined, fallback = "/"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return fallback;
  return next;
}

export function devBypass(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.DEV_AUTH_BYPASS === "true";
}
