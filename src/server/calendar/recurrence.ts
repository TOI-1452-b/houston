// Recurrence expansion (server only, uses ical.js). Expands in the event's original zone so DST matches the source app.
import ICAL from "ical.js";
import { isValidTimeZone, zonedParts, zonedToUtc } from "./time";

/* ---------- Recurrence ---------- */

export type RecurringMaster = {
  startsAt: Date;
  endsAt: Date;
  rrule: string;
  timeZone?: string | null;
  allDay: boolean;
  exdates?: string[] | null;
};

const MAX_ITER = 20000;

/**
 * Occurrence start instants of a recurring master that overlap [from, to).
 * Expands in the original zone (all-day in UTC dates) so DST shifts behave like the source app.
 */
export function expandRecurrence(master: RecurringMaster, from: Date, to: Date): Date[] {
  const tz = master.allDay ? "UTC" : isValidTimeZone(master.timeZone) ? master.timeZone : "UTC";
  const dur = master.endsAt.getTime() - master.startsAt.getTime();
  let recur: ICAL.Recur;
  try {
    recur = ICAL.Recur.fromString(master.rrule.replace(/^RRULE:/i, ""));
  } catch {
    return [];
  }
  const w = zonedParts(master.startsAt, tz);
  const start = ICAL.Time.fromData({ year: w.y, month: w.m, day: w.d, hour: w.h, minute: w.mi, second: w.s, isDate: false });
  const ex = new Set((master.exdates ?? []).map((e) => normalizeExKey(new Date(e), master.allDay)));
  const out: Date[] = [];
  const it = recur.iterator(start);
  for (let i = 0; i < MAX_ITER; i++) {
    const next = it.next();
    if (!next) break;
    const at = zonedToUtc(next.year, next.month, next.day, next.hour, next.minute, next.second, tz);
    if (at.getTime() >= to.getTime()) break;
    if (at.getTime() + dur <= from.getTime()) continue;
    if (ex.has(normalizeExKey(at, master.allDay))) continue;
    out.push(at);
  }
  return out;
}

export function normalizeExKey(d: Date, allDay: boolean): string {
  return allDay ? d.toISOString().slice(0, 10) : String(Math.round(d.getTime() / 60000));
}
