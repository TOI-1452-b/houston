// Write side of the engine. Every write is stored locally first (UI shows "saving…"),
// then written to the provider here. Failures are marked on the event and retried 3×.
import { and, asc, eq, lte, ne } from "drizzle-orm";
import { db } from "@/db";
import { calendarAccounts, calendarEvents, calendarOutbox, calendars } from "@/db/schema";
import { EtagConflictError, ReconnectError, type EventInput } from "./connectors/types";
import { connectorFor } from "./accounts";

export type OutboxOp = "create" | "update" | "delete" | "move" | "respond";
type EvRow = typeof calendarEvents.$inferSelect;

/** 1 attempt + 3 retries. */
export const MAX_ATTEMPTS = 4;

export async function enqueue(op: OutboxOp, calendarId: number, eventId: number | null, payload?: Record<string, unknown>) {
  await db.insert(calendarOutbox).values({ op, calendarId, eventId, payload: payload ?? null });
  scheduleOutbox();
}

let timer: ReturnType<typeof setTimeout> | null = null;
/** Process soon in this process (the worker also drains the outbox every 15 s). */
export function scheduleOutbox(delayMs = 50) {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    processOutbox().catch((e) => console.error("[calendar] outbox", e));
  }, delayMs);
}

export function toInput(ev: EvRow, extra: Partial<EventInput> = {}): EventInput {
  return {
    title: ev.title,
    start: ev.startsAt,
    end: ev.endsAt,
    timeZone: ev.timeZone ?? "UTC",
    allDay: ev.allDay,
    rrule: ev.rrule,
    exdates: (ev.exdates ?? []).map((d) => new Date(d)),
    location: ev.location,
    videoLink: ev.videoLink,
    notes: ev.notes,
    attendees: ev.attendees ?? [],
    icalUid: ev.icalUid,
    private: ev.busyBlockerOf != null,
    ...extra,
  };
}

let draining = false;

export async function processOutbox(limit = 50) {
  if (draining) return 0;
  draining = true;
  let n = 0;
  try {
    const items = await db
      .select()
      .from(calendarOutbox)
      .where(and(eq(calendarOutbox.status, "pending"), lte(calendarOutbox.nextAttemptAt, new Date())))
      .orderBy(asc(calendarOutbox.id))
      .limit(limit);
    for (const it of items) {
      await processItem(it);
      n++;
    }
  } finally {
    draining = false;
  }
  return n;
}

async function processItem(it: typeof calendarOutbox.$inferSelect) {
  const [ev] = it.eventId ? await db.select().from(calendarEvents).where(eq(calendarEvents.id, it.eventId)) : [];
  const [cal] = await db.select().from(calendars).where(eq(calendars.id, it.calendarId));
  const [acc] = cal ? await db.select().from(calendarAccounts).where(eq(calendarAccounts.id, cal.accountId)) : [];
  const done = async () => {
    await db.update(calendarOutbox).set({ status: "done", lastError: null }).where(eq(calendarOutbox.id, it.id));
    if (ev) {
      const [other] = await db
        .select({ id: calendarOutbox.id })
        .from(calendarOutbox)
        .where(and(eq(calendarOutbox.eventId, ev.id), eq(calendarOutbox.status, "pending"), ne(calendarOutbox.id, it.id)))
        .limit(1);
      if (!other) await db.update(calendarEvents).set({ syncState: "synced", syncError: null }).where(eq(calendarEvents.id, ev.id));
    }
  };

  // Event vanished locally (deleted before its create was written) or calendar removed: nothing to do.
  if (!cal || !acc || (it.op !== "delete" && !ev)) return done();
  if (!cal.canWrite) return fail(it, ev, "This calendar is read-only.", true);

  try {
    if (acc.sample) {
      // Seeded sample account: no provider behind it, the write completes locally.
      if (ev && !ev.remoteId) await db.update(calendarEvents).set({ remoteId: `sample-${ev.id}` }).where(eq(calendarEvents.id, ev.id));
      return done();
    }
    const conn = await connectorFor(acc);
    const p = (it.payload ?? {}) as Record<string, unknown>;
    switch (it.op) {
      case "create": {
        if (ev!.remoteId) return done();
        const r = await conn.create(cal.remoteId, toInput(ev!, { notifyAttendees: !!p.notifyAttendees }));
        await db.update(calendarEvents).set({ remoteId: r.remoteId, etag: r.etag ?? null, icalUid: r.icalUid ?? ev!.icalUid }).where(eq(calendarEvents.id, ev!.id));
        // A pull may have inserted the new remote event before we stored its id: drop that copy.
        await db
          .delete(calendarEvents)
          .where(and(eq(calendarEvents.calendarId, cal.id), eq(calendarEvents.remoteId, r.remoteId), ne(calendarEvents.id, ev!.id)));
        break;
      }
      case "update": {
        if (!ev!.remoteId) return done(); // the pending create carries the latest fields
        let r;
        try {
          r = await conn.update(cal.remoteId, ev!.remoteId, ev!.etag, toInput(ev!, { notifyAttendees: !!p.notifyAttendees }));
        } catch (e) {
          if (!(e instanceof EtagConflictError)) throw e;
          // Remote changed meanwhile: local edit wins, write without If-Match once.
          r = await conn.update(cal.remoteId, ev!.remoteId, null, toInput(ev!));
        }
        await db.update(calendarEvents).set({ etag: r.etag ?? ev!.etag }).where(eq(calendarEvents.id, ev!.id));
        break;
      }
      case "delete": {
        const remoteId = p.remoteId as string | undefined;
        if (remoteId && !remoteId.startsWith("sample-")) await conn.delete(cal.remoteId, remoteId, (p.etag as string) ?? null);
        break;
      }
      case "move": {
        const fromCal = p.fromCalendarRemoteId as string;
        if (!conn.move || !ev!.remoteId) throw new Error("Move not supported");
        const r = await conn.move(fromCal, cal.remoteId, ev!.remoteId, !!p.notifyAttendees);
        await db.update(calendarEvents).set({ remoteId: r.remoteId, etag: r.etag ?? null }).where(eq(calendarEvents.id, ev!.id));
        break;
      }
      case "respond": {
        if (!conn.respond || !ev!.remoteId) throw new Error("This provider does not support responses.");
        await conn.respond(cal.remoteId, ev!.remoteId, p.response as "accepted" | "declined" | "tentative");
        break;
      }
    }
    await done();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (e instanceof ReconnectError) {
      await db.update(calendarAccounts).set({ status: "reconnect", lastError: msg }).where(eq(calendarAccounts.id, acc.id));
    }
    await fail(it, ev, msg, false);
  }
}

async function fail(it: typeof calendarOutbox.$inferSelect, ev: EvRow | undefined, msg: string, permanent: boolean) {
  const attempts = it.attempts + 1;
  const final = permanent || attempts >= MAX_ATTEMPTS;
  await db
    .update(calendarOutbox)
    .set({
      attempts,
      lastError: msg,
      status: final ? "failed" : "pending",
      nextAttemptAt: new Date(Date.now() + 30_000 * 2 ** (attempts - 1)),
    })
    .where(eq(calendarOutbox.id, it.id));
  if (ev) {
    await db
      .update(calendarEvents)
      .set({ syncState: final ? "error" : "pending", syncError: final ? msg : `${msg} · retrying (${attempts}/${MAX_ATTEMPTS - 1})` })
      .where(eq(calendarEvents.id, ev.id));
  }
}

/** "Retry" on an event whose write failed. */
export async function retryEvent(eventId: number) {
  await db
    .update(calendarOutbox)
    .set({ status: "pending", attempts: 0, nextAttemptAt: new Date() })
    .where(and(eq(calendarOutbox.eventId, eventId), eq(calendarOutbox.status, "failed")));
  await db.update(calendarEvents).set({ syncState: "pending", syncError: null }).where(eq(calendarEvents.id, eventId));
  scheduleOutbox();
}
