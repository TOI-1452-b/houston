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
  const next = path === "/" && !search ? "" : `?next=${encodeURIComponent(path + search)}`;
  return { action: "redirect", to: `/login${next}` };
}

/**
 * Server actions (a POST with a `Next-Action` header) run on whatever page they are posted to, so the
 * page gate alone isn't enough: they're refused on public pages and anywhere the page itself isn't
 * allowed for this viewer (redirects included, so a 307 can't replay the POST elsewhere). Each action
 * also checks the owner itself (assertOwnerOrDevBypass); this is the outer layer.
 */
export function allowsServerAction(path: string, d: Decision): boolean {
  return d.action === "allow" && !isPublicPath(path);
}

/** Only same-site relative paths are allowed as post-login targets. */
export function safeNext(next: string | null | undefined, fallback = "/"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return fallback;
  // Browsers drop tabs/newlines and read "\\" as "/" when resolving a URL, so "/\t/evil.com" would
  // leave the site: refuse control characters and backslashes, then check the origin for real.
  if (/[\u0000-\u001f\u007f\\]/.test(next)) return fallback;
  try {
    const u = new URL(next, "http://same.invalid");
    if (u.origin !== "http://same.invalid") return fallback;
    return u.pathname + u.search + u.hash;
  } catch {
    return fallback;
  }
}

export function devBypass(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.DEV_AUTH_BYPASS === "true";
}
