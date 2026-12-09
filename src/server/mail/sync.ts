import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { mailAccounts, mailMessages } from "@/db/schema/mail";
import { connectorFor } from "./accounts";
import { MailConnectError, type MailConnector, type PullResult } from "./connectors/types";
import { loadContext, type EngineContext } from "./context";
import { refreshThread, upsertMessage } from "./ingest";
import { parseRaw } from "./parse";
import { QUOTA_ERROR_PATTERN, isPaused, joinSyncState, pauseAfterRateLimit, splitSyncState } from "./sync-progress";

const MAX_PER_PULL = 200;

/** Applies one connector pull to the database. Exported for tests and the sample connector. */
export async function applyPull(accountId: number, res: PullResult, ctx: EngineContext) {
  const touchedThreads = new Set<number>();

  // Removals first so a moved message (IMAP: new uid) can adopt its old row by Message-ID.
  const removedRows = res.removed.length
    ? await db
        .select({ id: mailMessages.id, threadId: mailMessages.threadId, msgId: mailMessages.messageIdHeader, remoteId: mailMessages.remoteId })
        .from(mailMessages)
        .where(and(eq(mailMessages.accountId, accountId), inArray(mailMessages.remoteId, res.removed)))
    : [];
  const movedByMsgId = new Map(removedRows.filter((r) => r.msgId).map((r) => [r.msgId!, r]));
  const adopted = new Set<number>();

  for (const add of res.added) {
    try {
      const parsed = await parseRaw(add.raw);
      const moved = parsed.messageIdHeader ? movedByMsgId.get(parsed.messageIdHeader) : undefined;
      if (moved && !adopted.has(moved.id)) {
        adopted.add(moved.id);
        await db
          .update(mailMessages)
          .set({ remoteId: add.remoteId, folder: add.folder, labels: add.labels, seen: add.flags.seen, flagged: add.flags.flagged, answered: add.flags.answered })
          .where(eq(mailMessages.id, moved.id));
        if (moved.threadId) touchedThreads.add(moved.threadId);
        continue;
      }
      const id = await upsertMessage(accountId, add, parsed, ctx, { refresh: false });
      const [r] = await db.select({ t: mailMessages.threadId }).from(mailMessages).where(eq(mailMessages.id, id));
      if (r?.t) touchedThreads.add(r.t);
    } catch (e) {
      console.error(`[mail] could not ingest ${add.remoteId}`, e);
    }
  }

  const gone = removedRows.filter((r) => !adopted.has(r.id));
  if (gone.length) {
    await db.delete(mailMessages).where(inArray(mailMessages.id, gone.map((r) => r.id)));
    for (const r of gone) if (r.threadId) touchedThreads.add(r.threadId);
  }

  for (const c of res.changed) {
    const set: Partial<typeof mailMessages.$inferInsert> = {};
    if (c.seen !== undefined) set.seen = c.seen;
    if (c.flagged !== undefined) set.flagged = c.flagged;
    if (c.answered !== undefined) set.answered = c.answered;
    if (c.folder !== undefined) set.folder = c.folder;
    if (c.labels !== undefined) set.labels = c.labels;
    if (!Object.keys(set).length) continue;
    const rows = await db
      .update(mailMessages)
      .set(set)
      .where(and(eq(mailMessages.accountId, accountId), eq(mailMessages.remoteId, c.remoteId)))
      .returning({ t: mailMessages.threadId });
    if (c.folder !== undefined) for (const r of rows) if (r.t) touchedThreads.add(r.t);
  }

  for (const t of touchedThreads) await refreshThread(t, ctx);
  return { added: res.added.length, changed: res.changed.length, removed: gone.length };
}

export type SyncResult =
  | { skipped: true; pausedUntil?: number }
  | { added: number; changed: number; removed: number; more: boolean; pausedUntil?: number }
  | { error: string };

/** Time budget per sync call: long imports continue in the next worker tick, cursor saved per page. */
const BUDGET_MS = 40_000;

/**
 * One sync cycle for one account. Never throws: errors are stored on the account.
 * Rate limits are not errors: the account keeps its status (syncing while importing), the pause
 * is stored in sync_state.engine and the next sync waits for it (`force` = "Sync now" ignores it).
 */
export async function syncAccount(
  accountId: number,
  opts: { connector?: MailConnector; rounds?: number; force?: boolean; budgetMs?: number } = {},
): Promise<SyncResult> {
  const [acc] = await db.select().from(mailAccounts).where(eq(mailAccounts.id, accountId));
  if (!acc || acc.isSample || acc.status === "paused") return { skipped: true };
  const split = splitSyncState(acc.syncState);
  let cursor = split.cursor;
  let engine = split.engine;
  if (!opts.force && isPaused(engine)) return { skipped: true, pausedUntil: engine.pausedUntil };
  const connector = opts.connector ?? (await connectorFor(accountId));
  if (!connector) return { skipped: true };
  const ctx = await loadContext();
  const since = new Date(Date.now() - ctx.settings.sync.firstSyncDays * 86_400_000);
  // Recovers accounts parked as needs_auth / error: a successful pull sets them back to ok below.
  await db.update(mailAccounts).set({ status: "syncing" }).where(and(eq(mailAccounts.id, accountId), ne(mailAccounts.status, "paused")));
  const notPaused = and(eq(mailAccounts.id, accountId), ne(mailAccounts.status, "paused"));
  const save = () => db.update(mailAccounts).set({ syncState: joinSyncState(cursor, engine) }).where(eq(mailAccounts.id, accountId));
  const totals = { added: 0, changed: 0, removed: 0 };
  const startedAt = Date.now();
  let more = false;
  // A first import has no incremental cursor yet; Gmail / Graph report `more` while it runs.
  const freshImport = !Object.keys(cursor).length;
  if (freshImport) engine = { ...engine, importing: true, imported: 0 };

  const pause = async (retryAfterMs: number | null | undefined, reason: string) => {
    engine = pauseAfterRateLimit(engine, retryAfterMs, reason);
    await save();
    // Not an error: keep "syncing" while importing, otherwise "ok"; the UI shows the pause.
    await db.update(mailAccounts).set({ status: engine.importing ? "syncing" : "ok", lastError: null }).where(notPaused);
    console.warn(`[mail] account ${accountId} rate limited, pausing until ${new Date(engine.pausedUntil!).toISOString()}: ${reason}`);
  };

  try {
    for (let round = 0; round < (opts.rounds ?? 50); round++) {
      const res = await connector.pullChanges(cursor, { since, maxMessages: MAX_PER_PULL });
      const n = await applyPull(accountId, res, ctx);
      totals.added += n.added;
      totals.changed += n.changed;
      totals.removed += n.removed;
      cursor = res.state;
      more = !!res.more;
      if (more && n.added && !engine.importing) engine = { ...engine, importing: true, imported: 0 };
      if (engine.importing) engine = { ...engine, imported: (engine.imported ?? 0) + n.added };
      if (res.throttled) {
        await pause(res.throttled.retryAfterMs, res.throttled.message);
        return { ...totals, more: true, pausedUntil: engine.pausedUntil };
      }
      engine = { ...engine, pauses: undefined, pausedUntil: undefined, pauseReason: undefined };
      if (!more) engine = { ...engine, importing: undefined };
      await save();
      if (!more || Date.now() - startedAt > (opts.budgetMs ?? BUDGET_MS)) break;
    }
    // A disconnect (VITA-153) can pause the account while this sync runs: never flip it back.
    await db
      .update(mailAccounts)
      .set({ status: engine.importing ? "syncing" : "ok", lastSyncAt: new Date(), lastError: null })
      .where(notPaused);
    return { ...totals, more };
  } catch (e) {
    if (e instanceof MailConnectError && e.code === "quota") {
      await pause(e.retryAfterMs, `${e.message} — ${e.hint}`);
      return { ...totals, more: true, pausedUntil: engine.pausedUntil };
    }
    const msg = e instanceof MailConnectError ? `${e.message} — ${e.hint}` : e instanceof Error ? e.message : String(e);
    // Only a revoked sign-in / missing permission needs a reconnect; setup and transient errors retry.
    const authProblem = e instanceof MailConnectError && e.code === "auth";
    await db
      .update(mailAccounts)
      .set({ status: authProblem ? "needs_auth" : "error", lastError: msg.slice(0, 500) })
      .where(notPaused);
    return { error: msg };
  } finally {
    if (!opts.connector) await connector.close?.().catch(() => {});
  }
}

/**
 * Accounts that older builds parked as needs_auth because a rate limit was read as an auth error:
 * back to ok so the worker syncs them again, no reconnect needed. Returns the ids it released.
 */
export async function releaseQuotaParkedAccounts(): Promise<number[]> {
  const rows = await db
    .update(mailAccounts)
    .set({ status: "ok", lastError: null })
    .where(and(eq(mailAccounts.status, "needs_auth"), sql`${mailAccounts.lastError} ~* ${QUOTA_ERROR_PATTERN}`))
    .returning({ id: mailAccounts.id });
  return rows.map((r) => r.id);
}

export async function syncAll() {
  const accounts = await db.select({ id: mailAccounts.id }).from(mailAccounts).where(eq(mailAccounts.isSample, false));
  const out: Record<number, unknown> = {};
  for (const a of accounts) out[a.id] = await syncAccount(a.id);
  return out;
}
