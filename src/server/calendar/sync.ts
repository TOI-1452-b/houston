// Pull side of the engine: incremental sync per provider cursor, full resync when a cursor expires.
import { and, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { calendarAccounts, calendarEvents, calendarSyncState, calendars } from "@/db/schema";
import { sha256 } from "@/lib/crypto";
import { PROVIDER_POLL_SECONDS } from "./connectors";
import { CursorExpiredError, ReconnectError, type CalendarConnector, type PullResult, type RemoteEvent } from "./connectors/types";
import { appUrl, connectorFor, getAccount, refreshCalendarList, type AccountRow } from "./accounts";
import { reconcileBlockers } from "./blockers";

type CalRow = typeof calendars.$inferSelect;

/** Applies one pull result to a calendar. Exported for tests of the merge rules. */
export async function applyPull(cal: Pick<CalRow, "id">, res: PullResult) {
  const existing = await db
    .select({ id: calendarEvents.id, remoteId: calendarEvents.remoteId, syncState: calendarEvents.syncState, exdates: calendarEvents.exdates })
    .from(calendarEvents)
    .where(and(eq(calendarEvents.calendarId, cal.id), isNotNull(calendarEvents.remoteId)));
  const byRemote = new Map(existing.map((e) => [e.remoteId!, e]));

  // 1. Deletions (incl. exception instances "<id>#<rid>").
  const toDelete = new Set<number>();
  const deletedIds = new Set(res.deleted);
  for (const e of existing) {
    const rid = e.remoteId!;
    const base = rid.includes("#") ? rid.slice(0, rid.indexOf("#")) : rid;
    if (deletedIds.has(rid) || deletedIds.has(base)) toDelete.add(e.id);
  }
  if (res.full) {
    const present = new Set(res.changed.map((c) => c.remoteId));
    for (const e of existing) if (!present.has(e.remoteId!) && e.syncState !== "pending") toDelete.add(e.id);
  }

  // 2. Masters / single events first, then exceptions (they reference masters).
  const masters = res.changed.filter((c) => !c.masterRemoteId);
  const exceptions = res.changed.filter((c) => c.masterRemoteId);
  // A changed series (CalDAV resource) comes back complete: exceptions no longer in it are gone.
  const changedIds = new Set(res.changed.map((c) => c.remoteId));
  const masterIds = new Set(masters.map((m) => m.remoteId));
  for (const e of existing) {
    const rid = e.remoteId!;
    const hash = rid.indexOf("#");
    if (hash > 0 && masterIds.has(rid.slice(0, hash)) && !changedIds.has(rid)) toDelete.add(e.id);
  }
  const idByRemote = new Map<string, number>(existing.map((e) => [e.remoteId!, e.id]));

  const inserts: (typeof calendarEvents.$inferInsert)[] = [];
  for (const ev of masters) {
    if (ev.status === "cancelled") {
      const ex = byRemote.get(ev.remoteId);
      if (ex) toDelete.add(ex.id);
      continue;
    }
    const ex = byRemote.get(ev.remoteId);
    if (ex) {
      toDelete.delete(ex.id);
      if (ex.syncState === "pending") continue; // local edit wins until the outbox wrote it
      await db.update(calendarEvents).set({ ...fields(ev), updatedAt: new Date() }).where(eq(calendarEvents.id, ex.id));
    } else {
      inserts.push({ calendarId: cal.id, ...fields(ev) });
    }
  }
  for (let i = 0; i < inserts.length; i += 500) {
    const rows = await db.insert(calendarEvents).values(inserts.slice(i, i + 500)).returning({ id: calendarEvents.id, remoteId: calendarEvents.remoteId });
    for (const r of rows) idByRemote.set(r.remoteId!, r.id);
  }

  for (const ev of exceptions) {
    const masterId = idByRemote.get(ev.masterRemoteId!);
    if (ev.status === "cancelled") {
      // Cancelled occurrence → exdate on the master; drop a stored exception for it.
      if (masterId && ev.recurrenceId) {
        await db
          .update(calendarEvents)
          .set({ exdates: sql`(coalesce(${calendarEvents.exdates}, '[]'::jsonb) || ${JSON.stringify([ev.recurrenceId.toISOString()])}::jsonb)` })
          .where(eq(calendarEvents.id, masterId));
      }
      const ex = byRemote.get(ev.remoteId);
      if (ex) toDelete.add(ex.id);
      continue;
    }
    const values = { ...fields(ev), masterId: masterId ?? null, recurrenceId: ev.recurrenceId ?? null };
    const ex = byRemote.get(ev.remoteId);
    if (ex) {
      toDelete.delete(ex.id);
      if (ex.syncState !== "pending") await db.update(calendarEvents).set({ ...values, updatedAt: new Date() }).where(eq(calendarEvents.id, ex.id));
    } else {
      await db.insert(calendarEvents).values({ calendarId: cal.id, ...values });
    }
  }

  if (toDelete.size) {
    const ids = [...toDelete];
    for (let i = 0; i < ids.length; i += 1000) await db.delete(calendarEvents).where(inArray(calendarEvents.id, ids.slice(i, i + 1000)));
  }
  return { changed: res.changed.length, deleted: toDelete.size };
}

function fields(ev: RemoteEvent): Omit<typeof calendarEvents.$inferInsert, "calendarId"> {
  return {
    remoteId: ev.remoteId,
    etag: ev.etag ?? null,
    icalUid: ev.icalUid ?? null,
    title: ev.title || "(no title)",
    startsAt: ev.start,
    endsAt: ev.end.getTime() > ev.start.getTime() ? ev.end : new Date(ev.start.getTime() + (ev.allDay ? 86400000 : 0)),
    timeZone: ev.timeZone ?? null,
    allDay: ev.allDay,
    rrule: ev.rrule ?? null,
    exdates: ev.exdates?.length ? ev.exdates.map((d) => d.toISOString()) : null,
    status: ev.status ?? "confirmed",
    location: ev.location ?? null,
    videoLink: ev.videoLink ?? null,
    attendees: ev.attendees?.length ? ev.attendees : null,
    myResponse: ev.myResponse ?? null,
    notes: ev.notes ?? null,
    syncState: "synced",
    syncError: null,
  };
}

async function pullCalendar(conn: CalendarConnector, cal: CalRow) {
  const [st] = await db.select().from(calendarSyncState).where(eq(calendarSyncState.calendarId, cal.id));
  let res: PullResult;
  let full = !st?.cursor;
  try {
    res = await conn.pullChanges(cal.remoteId, st?.cursor ?? null);
  } catch (e) {
    if (!(e instanceof CursorExpiredError)) throw e;
    full = true;
    res = await conn.pullChanges(cal.remoteId, null);
    res = { ...res, full: true };
  }
  const r = await applyPull(cal, res);
  await db
    .insert(calendarSyncState)
    .values({ calendarId: cal.id, cursor: res.cursor, lastFullSyncAt: full ? new Date() : null })
    .onConflictDoUpdate({
      target: calendarSyncState.calendarId,
      set: { cursor: res.cursor, updatedAt: new Date(), ...(full ? { lastFullSyncAt: new Date() } : {}) },
    });
  return r;
}

const running = new Set<number>();

/** Sync one account. Errors are stored on the account; events stay as last known. */
export async function syncAccount(accountId: number, opts: { refreshList?: boolean } = {}) {
  if (running.has(accountId)) return { skipped: true };
  running.add(accountId);
  try {
    const acc = await getAccount(accountId);
    if (!acc || acc.status === "pending" || acc.status === "disconnected") return { skipped: true };
    if (acc.sample) {
      await db.update(calendarAccounts).set({ lastSyncAt: new Date(), syncRequestedAt: null }).where(eq(calendarAccounts.id, acc.id));
      return { skipped: true };
    }
    await db.update(calendarAccounts).set({ syncRequestedAt: null }).where(eq(calendarAccounts.id, acc.id));
    try {
      if (opts.refreshList) await refreshCalendarList(acc);
      const conn = await connectorFor(acc);
      const cals = await db.select().from(calendars).where(and(eq(calendars.accountId, acc.id), eq(calendars.enabled, true)));
      let changed = 0;
      for (const cal of cals) changed += (await pullCalendar(conn, cal)).changed;
      if (acc.provider === "microsoft") await ensureSubscriptions(acc, conn, cals).catch(() => undefined);
      // A disconnect (VITA-153) can land while this sync runs: never flip it back.
      await db.update(calendarAccounts).set({ status: "ok", lastError: null, lastSyncAt: new Date() }).where(and(eq(calendarAccounts.id, acc.id), ne(calendarAccounts.status, "disconnected")));
      if (changed) await reconcileBlockers().catch((e) => console.error("[calendar] blockers", e));
      return { changed };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await db
        .update(calendarAccounts)
        .set({ status: e instanceof ReconnectError ? "reconnect" : "error", lastError: msg })
        .where(and(eq(calendarAccounts.id, acc.id), ne(calendarAccounts.status, "disconnected")));
      return { error: msg };
    }
  } finally {
    running.delete(accountId);
  }
}

/** Worker tick: sync accounts whose poll interval elapsed or that asked for a sync. */
export async function runDueSyncs(now = new Date()) {
  const accs = await db.select().from(calendarAccounts);
  for (const a of accs) {
    if (a.status === "pending" || a.status === "disconnected" || a.sample) continue;
    if (a.status === "reconnect" && !a.syncRequestedAt) continue;
    let every = PROVIDER_POLL_SECONDS[a.provider];
    // Microsoft with live webhooks: polling only as a slow safety net.
    if (a.provider === "microsoft" && hasLiveSubscriptions(a, now)) every = 900;
    const due = !a.lastSyncAt || now.getTime() - a.lastSyncAt.getTime() >= every * 1000;
    if (due || a.syncRequestedAt) await syncAccount(a.id, { refreshList: !a.lastSyncAt });
  }
}

/* ---------- Microsoft change notifications ---------- */

function hasLiveSubscriptions(a: AccountRow, now: Date) {
  return (a.subscriptions ?? []).some((s) => Date.parse(s.expiresAt) > now.getTime());
}

/** clientState = hash of account id + encryption key, so notifications can be verified without storing a secret. */
export function subscriptionClientState(accountId: number) {
  return sha256(`calendar-sub:${accountId}:${process.env.ENCRYPTION_KEY ?? ""}`).slice(0, 64);
}

async function ensureSubscriptions(acc: AccountRow, conn: CalendarConnector, cals: CalRow[]) {
  if (!conn.subscribe || !conn.renew) return;
  if (!/^https:\/\//.test(appUrl())) return; // Graph only delivers to public https endpoints.
  const now = Date.now();
  const subs = [...(acc.subscriptions ?? [])].filter((s) => cals.some((c) => c.id === s.calendarId));
  for (const cal of cals) {
    const s = subs.find((x) => x.calendarId === cal.id);
    try {
      if (!s || Date.parse(s.expiresAt) < now) {
        const created = await conn.subscribe(cal.remoteId, `${appUrl()}/api/calendar/microsoft/notify`, subscriptionClientState(acc.id));
        if (s) Object.assign(s, created);
        else subs.push({ calendarId: cal.id, ...created });
      } else if (Date.parse(s.expiresAt) - now < 12 * 3600 * 1000) {
        s.expiresAt = (await conn.renew(s.id)).expiresAt;
      }
    } catch {
      // Lost subscription → polling every 2 min continues without user action.
      if (s) s.expiresAt = new Date(0).toISOString();
    }
  }
  await db.update(calendarAccounts).set({ subscriptions: subs }).where(eq(calendarAccounts.id, acc.id));
}

/** Webhook: mark the account owning `subscriptionId` for an immediate sync. */
export async function handleGraphNotification(subscriptionId: string, clientState: string | undefined) {
  const accs = await db.select().from(calendarAccounts).where(eq(calendarAccounts.provider, "microsoft"));
  const acc = accs.find((a) => (a.subscriptions ?? []).some((s) => s.id === subscriptionId));
  if (!acc || clientState !== subscriptionClientState(acc.id)) return false;
  await db.update(calendarAccounts).set({ syncRequestedAt: new Date() }).where(eq(calendarAccounts.id, acc.id));
  void syncAccount(acc.id);
  return true;
}

