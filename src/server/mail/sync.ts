import { and, eq, inArray, ne } from "drizzle-orm";
import { db } from "@/db";
import { mailAccounts, mailMessages } from "@/db/schema/mail";
import { connectorFor } from "./accounts";
import { MailConnectError, type MailConnector, type PullResult } from "./connectors/types";
import { loadContext, type EngineContext } from "./context";
import { refreshThread, upsertMessage } from "./ingest";
import { parseRaw } from "./parse";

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

/** One sync cycle for one account. Never throws: errors are stored on the account. */
export async function syncAccount(accountId: number, opts: { connector?: MailConnector; rounds?: number } = {}) {
  const [acc] = await db.select().from(mailAccounts).where(eq(mailAccounts.id, accountId));
  if (!acc || acc.isSample || acc.status === "paused") return { skipped: true };
  const connector = opts.connector ?? (await connectorFor(accountId));
  if (!connector) return { skipped: true };
  const ctx = await loadContext();
  const since = new Date(Date.now() - ctx.settings.sync.firstSyncDays * 86_400_000);
  await db.update(mailAccounts).set({ status: "syncing" }).where(eq(mailAccounts.id, accountId));
  let state = acc.syncState;
  const totals = { added: 0, changed: 0, removed: 0 };
  try {
    for (let round = 0; round < (opts.rounds ?? 5); round++) {
      const res = await connector.pullChanges(state, { since, maxMessages: MAX_PER_PULL });
      const n = await applyPull(accountId, res, ctx);
      totals.added += n.added;
      totals.changed += n.changed;
      totals.removed += n.removed;
      state = res.state;
      await db.update(mailAccounts).set({ syncState: state }).where(eq(mailAccounts.id, accountId));
      if (!res.more) break;
    }
    // A disconnect (VITA-153) can pause the account while this sync runs: never flip it back.
    await db.update(mailAccounts).set({ status: "ok", lastSyncAt: new Date(), lastError: null }).where(and(eq(mailAccounts.id, accountId), ne(mailAccounts.status, "paused")));
    return totals;
  } catch (e) {
    const msg = e instanceof MailConnectError ? `${e.message} — ${e.hint}` : e instanceof Error ? e.message : String(e);
    const authProblem = e instanceof MailConnectError && e.code === "auth";
    await db
      .update(mailAccounts)
      .set({ status: authProblem ? "needs_auth" : "error", lastError: msg.slice(0, 500) })
      .where(and(eq(mailAccounts.id, accountId), ne(mailAccounts.status, "paused")));
    return { error: msg };
  } finally {
    if (!opts.connector) await connector.close?.().catch(() => {});
  }
}

export async function syncAll() {
  const accounts = await db.select({ id: mailAccounts.id }).from(mailAccounts).where(eq(mailAccounts.isSample, false));
  const out: Record<number, unknown> = {};
  for (const a of accounts) out[a.id] = await syncAccount(a.id);
  return out;
}
