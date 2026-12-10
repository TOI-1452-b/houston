// Real session checks for server code (pages, server actions, route handlers).
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { auth, type AuthSession } from "./auth";
import { devBypass, type Viewer } from "./rules";
import { BOOTSTRAP_USERNAME, isSetupComplete } from "./state";

export async function getSession(h?: Headers): Promise<AuthSession | null> {
  try {
    return await auth.api.getSession({ headers: h ?? (await headers()) });
  } catch {
    return null;
  }
}

export function viewerOf(s: AuthSession | null): Viewer {
  if (!s) return "none";
  const u = s.user as AuthSession["user"] & { username?: string | null };
  if (u.username === BOOTSTRAP_USERNAME) return "bootstrap";
  return u.emailVerified ? "owner" : "none";
}

export async function getViewer(h?: Headers): Promise<{ viewer: Viewer; session: AuthSession | null }> {
  const session = await getSession(h);
  return { viewer: viewerOf(session), session };
}

/** For dashboard pages and server actions: the verified owner after setup (or the dev bypass). */
export async function requireOwner(): Promise<AuthSession | null> {
  if (devBypass()) return getSession();
  const [{ viewer, session }, done] = await Promise.all([getViewer(), isSetupComplete()]);
  if (!done) redirect(viewer === "none" ? "/login?next=/setup" : "/setup");
  if (viewer !== "owner") redirect("/login");
  return session;
}

/** Like requireOwner but for server actions: throws instead of redirecting. */
export async function assertOwner(): Promise<AuthSession> {
  const session = await getSession();
  if (devBypass()) {
    if (session) return session;
    // Account changes (email, password, sessions) need a real user even in dev.
    throw new Error("No account is signed in (DEV_AUTH_BYPASS). Sign in at /login to change this.");
  }
  if (viewerOf(session) !== "owner" || !(await isSetupComplete())) throw new Error("Not signed in.");
  return session!;
}

/**
 * For settings that live in the settings table, not on the user (profile, API keys): the owner,
 * or null under the dev bypass without a session, so local dev can still save them.
 */
export async function assertOwnerOrDevBypass(): Promise<AuthSession | null> {
  if (devBypass()) return getSession();
  return assertOwner();
}

/** /setup only exists until setup is done. */
export async function requireSetupOpen() {
  if (await isSetupComplete()) notFound();
}
