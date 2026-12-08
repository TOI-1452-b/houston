// Single-owner and first-run state (VITA-93, VITA-114). No Next.js imports: used by seed and CLI too.
import { and, eq, isNull, ne, or } from "drizzle-orm";
import { db } from "@/db";
import { account, session, user } from "@/db/schema";
import { getSetting, setSetting } from "@/lib/settings";

export const BOOTSTRAP_USERNAME = "admin";
export const BOOTSTRAP_EMAIL = "admin@bootstrap.invalid";
export const SETUP_WINDOW_MS = 30 * 60 * 1000;

/** The owner is every user that is not the bootstrap account (there is at most one). */
const notBootstrap = or(isNull(user.username), ne(user.username, BOOTSTRAP_USERNAME));

export async function getOwner() {
  const [row] = await db.select().from(user).where(notBootstrap).limit(1);
  return row ?? null;
}

export async function getBootstrapUser() {
  const [row] = await db.select().from(user).where(eq(user.username, BOOTSTRAP_USERNAME)).limit(1);
  return row ?? null;
}

export async function isSetupComplete(): Promise<boolean> {
  return !!(await getSetting<string | null>("setup.completedAt", null));
}

export async function getSetupWindow(): Promise<{ start: Date; end: Date } | null> {
  const iso = await getSetting<string | null>("setup.windowStartedAt", null);
  if (!iso) return null;
  const start = new Date(iso);
  return { start, end: new Date(start.getTime() + SETUP_WINDOW_MS) };
}

export async function isSetupWindowOpen(now = new Date()): Promise<boolean> {
  if (await isSetupComplete()) return false;
  const w = await getSetupWindow();
  return !!w && now < w.end;
}

/**
 * Called by the seed on every start. Creates the bootstrap account `admin` / `admin` if setup isn't
 * done, and opens a new 30-minute setup window. Returns the window end, or null when setup is complete.
 */
export async function ensureBootstrap(hashPassword: (p: string) => Promise<string>): Promise<Date | null> {
  if (await isSetupComplete()) {
    await deleteBootstrap();
    return null;
  }
  if (!(await getBootstrapUser())) {
    const id = crypto.randomUUID();
    await db.insert(user).values({
      id,
      name: "Setup",
      email: BOOTSTRAP_EMAIL,
      emailVerified: true,
      username: BOOTSTRAP_USERNAME,
      displayUsername: BOOTSTRAP_USERNAME,
    });
    await db.insert(account).values({
      id: crypto.randomUUID(),
      accountId: id,
      providerId: "credential",
      userId: id,
      password: await hashPassword(BOOTSTRAP_USERNAME),
    });
  }
  const now = new Date();
  await setSetting("setup.windowStartedAt", now.toISOString());
  return new Date(now.getTime() + SETUP_WINDOW_MS);
}

/** Deletes the bootstrap account; its sessions and credential go with it (cascade). */
export async function deleteBootstrap() {
  await db.delete(user).where(eq(user.username, BOOTSTRAP_USERNAME));
}

export async function revokeAllSessions(userId: string, exceptToken?: string) {
  await db
    .delete(session)
    .where(exceptToken ? and(eq(session.userId, userId), ne(session.token, exceptToken)) : eq(session.userId, userId));
}
