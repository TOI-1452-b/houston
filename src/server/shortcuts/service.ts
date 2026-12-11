// Custom keyboard shortcuts per user (docs/shortcuts.md). The UI (launcher, Settings › Shortcuts)
// and the MCP tool both go through here. Only differences from the defaults are stored.
import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { shortcutBindings, user } from "@/db/schema";
import { BOOTSTRAP_USERNAME } from "@/server/auth/state";
import { getSession } from "@/server/auth/session";
import { getActiveModules } from "@/server/dashboard";
import { parseShortcut, shortcutString, type Step } from "@/lib/shortcuts/keys";
import { effectiveBindings, findConflicts, invalidReason, type ShortcutOverrides } from "@/lib/shortcuts/match";
import { actionById, activeActions, SHORTCUT_ACTIONS } from "@/lib/shortcuts/registry";

export type { ShortcutOverrides } from "@/lib/shortcuts/match";

const FALLBACK = "owner";

/** Whose shortcuts: the signed-in user, else the owner account (MCP, dev bypass), else "owner". */
export async function shortcutScope(): Promise<string> {
  const s = await getSession().catch(() => null);
  if (s?.user.id) return s.user.id;
  return ownerScope();
}

async function ownerScope(): Promise<string> {
  try {
    const rows = await db.select({ id: user.id, username: user.username }).from(user).where(eq(user.emailVerified, true)).orderBy(asc(user.createdAt)).limit(5);
    return rows.find((r) => r.username !== BOOTSTRAP_USERNAME)?.id ?? FALLBACK;
  } catch {
    return FALLBACK;
  }
}

export async function getOverrides(scope?: string): Promise<ShortcutOverrides> {
  const userId = scope ?? (await shortcutScope());
  const rows = await db.select().from(shortcutBindings).where(eq(shortcutBindings.userId, userId));
  const out: ShortcutOverrides = {};
  for (const r of rows) {
    const a = actionById(r.actionId);
    if (!a || a.locked) continue; // removed or fixed actions: ignore stale rows
    out[r.actionId] = r.keys === null ? null : (parseShortcut(r.keys) ?? a.defaultKeys);
  }
  return out;
}

/** Overrides for the layout; never throws (a missing table before migration means "defaults"). */
export async function getOverridesSafe(): Promise<ShortcutOverrides> {
  try {
    return await getOverrides();
  } catch {
    return {};
  }
}

/**
 * Sets an action's shortcut (null = turn it off). Other actions using the same keys lose theirs
 * when `takeOver` is set; otherwise a conflict is an error naming them.
 */
export async function setShortcut(actionId: string, keys: string | null, opts: { takeOver?: boolean } = {}) {
  const a = actionById(actionId);
  if (!a) throw new Error(`Unknown action “${actionId}”.`);
  if (a.locked) throw new Error(`“${a.label}” has a fixed shortcut.`);
  const userId = await shortcutScope();
  const overrides = await getOverrides(userId);
  let steps: Step[] | null = null;
  const taken: string[] = [];
  if (keys !== null) {
    steps = parseShortcut(keys);
    if (!steps) throw new Error("That isn't a valid shortcut.");
    const bad = invalidReason(steps);
    if (bad) throw new Error(bad);
    const bindings = effectiveBindings(
      SHORTCUT_ACTIONS.map((x) => ({ id: x.id, keys: x.defaultKeys })),
      overrides,
    );
    const conflicts = findConflicts(steps, bindings, actionId);
    const locked = conflicts.filter((c) => actionById(c.id)?.locked);
    if (locked.length) throw new Error("This clashes with a fixed shortcut.");
    if (conflicts.length && !opts.takeOver)
      throw new Error(`Already used by ${conflicts.map((c) => `“${actionById(c.id)?.label ?? c.id}”`).join(", ")}.`);
    taken.push(...conflicts.map((c) => c.id));
  }
  await db.transaction(async (tx) => {
    for (const id of taken) await write(tx, userId, id, null);
    const same = steps && a.defaultKeys && shortcutString(steps) === shortcutString(a.defaultKeys);
    if (same) await tx.delete(shortcutBindings).where(and(eq(shortcutBindings.userId, userId), eq(shortcutBindings.actionId, actionId)));
    else await write(tx, userId, actionId, steps ? shortcutString(steps) : null);
  });
  return { actionId, keys: steps, cleared: taken };
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
async function write(tx: Tx, userId: string, actionId: string, keys: string | null) {
  await tx
    .insert(shortcutBindings)
    .values({ userId, actionId, keys })
    .onConflictDoUpdate({ target: [shortcutBindings.userId, shortcutBindings.actionId], set: { keys, updatedAt: new Date() } });
}

/** Back to the default for one action, or for all when no id is given. */
export async function resetShortcut(actionId?: string) {
  // One action: its default may have been given to another action meanwhile; that one gives it back.
  const def = actionId ? actionById(actionId)?.defaultKeys : null;
  if (actionId && def && !actionById(actionId)?.locked) {
    await setShortcut(actionId, shortcutString(def), { takeOver: true });
    return;
  }
  const userId = await shortcutScope();
  await db
    .delete(shortcutBindings)
    .where(actionId ? and(eq(shortcutBindings.userId, userId), eq(shortcutBindings.actionId, actionId)) : eq(shortcutBindings.userId, userId));
}

/** Every action of an active module with its current and default keys (for MCP and settings). */
export async function listShortcuts() {
  const [overrides, active] = await Promise.all([getOverrides(), getActiveModules()]);
  return activeActions(active).map((a) => {
    const custom = a.id in overrides;
    const keys = custom ? overrides[a.id] : a.defaultKeys;
    return {
      id: a.id,
      label: a.label,
      scope: a.scope,
      group: a.group,
      keys: keys ? shortcutString(keys) : null,
      defaultKeys: a.defaultKeys ? shortcutString(a.defaultKeys) : null,
      custom,
      fixed: !!a.locked,
    };
  });
}
