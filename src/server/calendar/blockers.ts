// Busy blockers (VITA-124): mirror events of a source calendar as private "Busy" blocks into a target.
// Blockers are tagged (busy_blocker_of + a marker in the notes) so they are never mirrored again
// and are excluded from conflict detection. Proton can be a source, never a target.
import { and, asc, eq, gt, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { calendarAccounts, calendarBlockerRules, calendarEvents, calendars } from "@/db/schema";
import { enqueue } from "./outbox";
import { getPrefs } from "./config";
import { zonedParts } from "./time";

export const BLOCKER_MARKER = "[houston:busy-blocker]";
export const BLOCKER_NOTES = `Busy (mirrored by Command Center) ${BLOCKER_MARKER}`;
const WINDOW_DAYS = 90;

type EvRow = typeof calendarEvents.$inferSelect;
type RuleRow = typeof calendarBlockerRules.$inferSelect;

export async function listBlockerRules() {
  return db.select().from(calendarBlockerRules).orderBy(asc(calendarBlockerRules.id));
}

export async function setBlockerRule(input: {
  id?: number;
  sourceCalendarId: number;
  targetCalendarId: number;
  enabled?: boolean;
  workHoursOnly?: boolean;
  skipAllDay?: boolean;
}) {
  if (input.sourceCalendarId === input.targetCalendarId) throw new Error("Source and target must be different calendars.");
  const [tgt] = await db
    .select({ canWrite: calendars.canWrite, provider: calendarAccounts.provider })
    .from(calendars)
    .innerJoin(calendarAccounts, eq(calendars.accountId, calendarAccounts.id))
    .where(eq(calendars.id, input.targetCalendarId));
  if (!tgt) throw new Error("Target calendar not found.");
  if (!tgt.canWrite || tgt.provider === "proton") throw new Error("The target calendar is read-only. Proton can only be a source.");
  const values = {
    sourceCalendarId: input.sourceCalendarId,
    targetCalendarId: input.targetCalendarId,
    enabled: input.enabled ?? true,
    workHoursOnly: input.workHoursOnly ?? false,
    skipAllDay: input.skipAllDay ?? true,
  };
  let row: RuleRow;
  // One rule per source → target pair: a second "set" updates it instead of mirroring twice.
  if (!input.id) {
    const [same] = await db
      .select({ id: calendarBlockerRules.id })
      .from(calendarBlockerRules)
      .where(and(eq(calendarBlockerRules.sourceCalendarId, input.sourceCalendarId), eq(calendarBlockerRules.targetCalendarId, input.targetCalendarId)));
    if (same) input = { ...input, id: same.id };
  }
  if (input.id) [row] = await db.update(calendarBlockerRules).set(values).where(eq(calendarBlockerRules.id, input.id)).returning();
  else [row] = await db.insert(calendarBlockerRules).values(values).returning();
  if (!row) throw new Error("Rule not found.");
  await reconcileBlockers();
  return row;
}

export async function deleteBlockerRule(id: number) {
  await db.update(calendarBlockerRules).set({ enabled: false }).where(eq(calendarBlockerRules.id, id));
  await reconcileBlockers();
  await db.delete(calendarBlockerRules).where(eq(calendarBlockerRules.id, id));
}

/** Source event qualifies for mirroring. */
export function isMirrorable(e: Pick<EvRow, "busyBlockerOf" | "notes" | "status" | "myResponse" | "allDay" | "startsAt" | "timeZone" | "masterId">, rule: Pick<RuleRow, "skipAllDay" | "workHoursOnly">, wh: { days: number[]; start: number; end: number }, tz: string) {
  if (e.busyBlockerOf != null || e.notes?.includes(BLOCKER_MARKER)) return false;
  if (e.masterId != null) return false; // exceptions: the series blocker covers them
  if (e.status === "cancelled" || e.myResponse === "declined") return false;
  if (e.allDay && rule.skipAllDay) return false;
  if (rule.workHoursOnly && !e.allDay) {
    const p = zonedParts(e.startsAt, tz);
    const m = p.h * 60 + p.mi;
    if (!wh.days.includes(p.weekday) || m < wh.start || m >= wh.end) return false;
  }
  return true;
}

let pending: ReturnType<typeof setTimeout> | null = null;
/** Debounced reconcile after local writes. */
export function scheduleBlockers() {
  if (pending) return;
  pending = setTimeout(() => {
    pending = null;
    reconcileBlockers().catch((e) => console.error("[calendar] blockers", e));
  }, 200);
}

let running = false;

/** Create missing blockers, update moved ones, delete those whose source is gone. Writes go through the outbox. */
export async function reconcileBlockers() {
  if (running) return;
  running = true;
  try {
    const { tz, workHours } = await getPrefs();
    const rules = (await listBlockerRules()).filter((r) => r.enabled);
    const writable = new Set(
      (await db.select({ id: calendars.id }).from(calendars).innerJoin(calendarAccounts, eq(calendars.accountId, calendarAccounts.id)).where(and(eq(calendars.canWrite, true), sql`${calendarAccounts.provider} <> 'proton'`))).map((c) => c.id),
    );
    const blockers = await db.select().from(calendarEvents).where(isNotNull(calendarEvents.busyBlockerOf));
    const sourceIds = [...new Set(blockers.map((b) => b.busyBlockerOf!))];
    const sources = new Map<number, EvRow>();
    if (sourceIds.length) for (const s of await db.select().from(calendarEvents).where(inArray(calendarEvents.id, sourceIds))) sources.set(s.id, s);

    // 1. Existing blockers: delete or update.
    const have = new Set<string>();
    for (const b of blockers) {
      const src = sources.get(b.busyBlockerOf!);
      const rule = b.blockerRuleId ? rules.find((r) => r.id === b.blockerRuleId) : null;
      const ruleGone = b.blockerRuleId != null && (!rule || rule.sourceCalendarId !== src?.calendarId || rule.targetCalendarId !== b.calendarId);
      const ok = src && !ruleGone && isMirrorable(src, rule ?? { skipAllDay: false, workHoursOnly: false }, workHours, tz);
      // One blocker per source event and target calendar, whether it came from a rule or block_in.
      const key = `${src?.id}:${b.calendarId}`;
      if (!ok || have.has(key)) {
        await removeBlocker(b);
        continue;
      }
      have.add(key);
      const same =
        b.startsAt.getTime() === src!.startsAt.getTime() &&
        b.endsAt.getTime() === src!.endsAt.getTime() &&
        b.allDay === src!.allDay &&
        (b.rrule ?? null) === (src!.rrule ?? null) &&
        JSON.stringify(b.exdates ?? []) === JSON.stringify(src!.exdates ?? []);
      if (!same) {
        await db
          .update(calendarEvents)
          .set({ startsAt: src!.startsAt, endsAt: src!.endsAt, allDay: src!.allDay, timeZone: src!.timeZone, rrule: src!.rrule, exdates: src!.exdates, syncState: "pending", updatedAt: new Date() })
          .where(eq(calendarEvents.id, b.id));
        await enqueue("update", b.calendarId, b.id);
      }
    }

    // 2. Rules: create missing blockers for upcoming source events.
    const horizon = new Date(Date.now() + WINDOW_DAYS * 86400000);
    const since = new Date(Date.now() - 86400000);
    for (const rule of rules) {
      if (!writable.has(rule.targetCalendarId)) continue;
      const src = await db
        .select()
        .from(calendarEvents)
        .where(
          and(
            eq(calendarEvents.calendarId, rule.sourceCalendarId),
            isNull(calendarEvents.busyBlockerOf),
            isNull(calendarEvents.masterId),
            lt(calendarEvents.startsAt, horizon),
            or(gt(calendarEvents.endsAt, since), isNotNull(calendarEvents.rrule)),
          ),
        );
      for (const s of src) {
        if (!isMirrorable(s, rule, workHours, tz)) continue;
        const key = `${s.id}:${rule.targetCalendarId}`;
        if (have.has(key)) continue;
        have.add(key);
        await createBlocker(s, rule.targetCalendarId, rule.id);
      }
    }
  } finally {
    running = false;
  }
}

export async function createBlocker(src: EvRow, targetCalendarId: number, ruleId: number | null) {
  const [row] = await db
    .insert(calendarEvents)
    .values({
      calendarId: targetCalendarId,
      title: "Busy",
      startsAt: src.startsAt,
      endsAt: src.endsAt,
      timeZone: src.timeZone,
      allDay: src.allDay,
      rrule: src.rrule,
      exdates: src.exdates,
      notes: BLOCKER_NOTES,
      busyBlockerOf: src.id,
      blockerRuleId: ruleId,
      createdBy: "system",
      syncState: "pending",
    })
    .returning();
  await enqueue("create", targetCalendarId, row.id, { notifyAttendees: false });
  return row;
}

async function removeBlocker(b: EvRow) {
  await db.delete(calendarEvents).where(eq(calendarEvents.id, b.id));
  if (b.remoteId) await enqueue("delete", b.calendarId, null, { remoteId: b.remoteId, etag: b.etag });
}
