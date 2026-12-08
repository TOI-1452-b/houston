// Pure engine algorithms (no DB): duplicate merge, conflict detection, free time, smart target.
// Unit-tested in pure.test.ts. Page, overview tile and MCP all go through these.
import { addDays, startOfDay, zonedParts, zonedToUtc } from "./time";

export type OccSource = { eventId: number; calendarId: number };

export type Occurrence = {
  /** `${eventId}:${startMs}` (unique per expanded instance). */
  key: string;
  eventId: number;
  calendarId: number;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  status: string;
  location: string | null;
  videoLink: string | null;
  attendeeCount: number;
  /** Names or emails of the first attendees (hover card). */
  attendeeNames: string[];
  /** First lines of the notes (hover card). */
  notesPreview: string | null;
  myResponse: string | null;
  icalUid: string | null;
  busyBlockerOf: number | null;
  recurring: boolean;
  syncState: string;
  syncError: string | null;
  createdBy: string;
  canWrite: boolean;
  /** All calendars this block stands for (merged duplicates), primary first. */
  sources: OccSource[];
  /** Keys of occurrences this one conflicts with. */
  conflictWith: string[];
};

export const normTitle = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const MIN = 60_000;

/**
 * Same meeting in several calendars → one block with all sources.
 * Match: same iCal UID and start (±1 min), or same title + start + end (±1 min). Only across different calendars.
 */
export function mergeDuplicates(occs: Occurrence[]): Occurrence[] {
  const sorted = [...occs].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const groups: Occurrence[] = [];
  const open: Occurrence[] = []; // groups whose start is within 1 min of current
  for (const o of sorted) {
    const s = Date.parse(o.start);
    const e = Date.parse(o.end);
    while (open.length && s - Date.parse(open[0].start) > MIN) open.shift();
    if (o.busyBlockerOf != null || o.status === "cancelled") {
      groups.push(o);
      continue;
    }
    const t = normTitle(o.title);
    const g = open.find((g) => {
      if (g.sources.some((x) => x.calendarId === o.calendarId)) return false;
      if (Math.abs(Date.parse(g.start) - s) > MIN) return false;
      if (o.icalUid && g.icalUid && o.icalUid === g.icalUid) return true;
      return normTitle(g.title) === t && t.length > 0 && Math.abs(Date.parse(g.end) - e) <= MIN && g.allDay === o.allDay;
    });
    if (g) {
      // Prefer a writable copy as the primary block.
      if (!g.canWrite && o.canWrite) {
        const merged: Occurrence = { ...o, sources: [{ eventId: o.eventId, calendarId: o.calendarId }, ...g.sources] };
        Object.assign(g, merged);
      } else {
        g.sources.push({ eventId: o.eventId, calendarId: o.calendarId });
      }
      continue;
    }
    const copy = { ...o, sources: [{ eventId: o.eventId, calendarId: o.calendarId }], conflictWith: [] };
    groups.push(copy);
    open.push(copy);
  }
  return groups;
}

/** Counts for conflicts: not all-day, not declined, not a busy blocker, not cancelled. */
export function conflictEligible(o: Occurrence) {
  return !o.allDay && o.myResponse !== "declined" && o.busyBlockerOf == null && o.status !== "cancelled";
}

export type Conflict = { a: string; b: string; start: string; end: string };

/** Overlapping events from different calendars. Mutates `conflictWith` on the occurrences. */
export function detectConflicts(occs: Occurrence[]): Conflict[] {
  const list = occs.filter(conflictEligible).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const out: Conflict[] = [];
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    const aEnd = Date.parse(a.end);
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j];
      const bStart = Date.parse(b.start);
      if (bStart >= aEnd) break;
      const aCals = new Set(a.sources.map((s) => s.calendarId));
      if (b.sources.every((s) => aCals.has(s.calendarId))) continue;
      a.conflictWith.push(b.key);
      b.conflictWith.push(a.key);
      out.push({ a: a.key, b: b.key, start: b.start, end: new Date(Math.min(aEnd, Date.parse(b.end))).toISOString() });
    }
  }
  return out;
}

export type WorkHours = { days: number[]; start: number; end: number };
export const DEFAULT_WORK_HOURS: WorkHours = { days: [1, 2, 3, 4, 5], start: 9 * 60, end: 18 * 60 };
/** Window used by "Find time" when "only work hours" is off. */
export const FREE_DAY_WINDOW = { start: 7 * 60, end: 21 * 60 };

export type FreeSlot = { start: string; end: string; gapStart: string; gapEnd: string };

/**
 * Free slots of `durationMin` in [from, to). Busy = given intervals (already filtered to visible calendars).
 * One slot per free gap, starting at the gap start rounded up to :00 / :30. Never overlaps a busy interval.
 */
export function findFreeSlots(opts: {
  busy: { start: Date; end: Date }[];
  from: Date;
  to: Date;
  durationMin: number;
  workHoursOnly: boolean;
  workHours: WorkHours;
  tz: string;
  now?: Date;
  limit?: number;
}): FreeSlot[] {
  const { tz, workHours } = opts;
  const dur = opts.durationMin * MIN;
  const now = opts.now ?? new Date();
  const busy = opts.busy
    .map((b) => [b.start.getTime(), b.end.getTime()] as const)
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0]);
  const out: FreeSlot[] = [];
  for (let day = startOfDay(opts.from, tz); day < opts.to; day = addDays(day, 1, tz)) {
    const p = zonedParts(day, tz);
    if (opts.workHoursOnly && !workHours.days.includes(p.weekday)) continue;
    const win = opts.workHoursOnly ? workHours : FREE_DAY_WINDOW;
    let ws = zonedToUtc(p.y, p.m, p.d, 0, win.start, 0, tz).getTime();
    const we = Math.min(zonedToUtc(p.y, p.m, p.d, 0, win.end, 0, tz).getTime(), opts.to.getTime());
    ws = Math.max(ws, opts.from.getTime(), ceilTo(now.getTime(), 15 * MIN));
    let cursor = ws;
    const gaps: [number, number][] = [];
    for (const [bs, be] of busy) {
      if (be <= cursor) continue;
      if (bs >= we) break;
      if (bs > cursor) gaps.push([cursor, Math.min(bs, we)]);
      cursor = Math.max(cursor, be);
      if (cursor >= we) break;
    }
    if (cursor < we) gaps.push([cursor, we]);
    for (const [gs, ge] of gaps) {
      const s = ceilTo(gs, 30 * MIN, tz);
      if (s + dur <= ge) {
        out.push({
          start: new Date(s).toISOString(),
          end: new Date(s + dur).toISOString(),
          gapStart: new Date(gs).toISOString(),
          gapEnd: new Date(ge).toISOString(),
        });
        if (opts.limit && out.length >= opts.limit) return out;
      }
    }
  }
  return out;
}

/** Round up to a multiple of `step` in local time (handles zones with :30 offsets). */
function ceilTo(ms: number, step: number, tz?: string) {
  if (!tz) return Math.ceil(ms / step) * step;
  const p = zonedParts(new Date(ms), tz);
  const localMs = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) + (ms % 1000);
  const off = localMs - ms;
  return Math.ceil(localMs / step) * step - off;
}

export type TargetRule = { days: number[]; startMinute: number; endMinute: number; calendarId: number };
export type TargetCandidate = { id: number; canWrite: boolean; isDefaultTarget: boolean; enabled: boolean };

/** Smart target calendar: first matching rule whose calendar is writable, else default, else first writable. */
export function pickTargetCalendar(start: Date, tz: string, rules: TargetRule[], cals: TargetCandidate[]): number | null {
  const writable = cals.filter((c) => c.canWrite && c.enabled);
  const p = zonedParts(start, tz);
  const minute = p.h * 60 + p.mi;
  for (const r of rules) {
    if (!r.days.includes(p.weekday)) continue;
    if (minute < r.startMinute || minute >= r.endMinute) continue;
    if (writable.some((c) => c.id === r.calendarId)) return r.calendarId;
  }
  return writable.find((c) => c.isDefaultTarget)?.id ?? writable[0]?.id ?? null;
}

/** Free minutes between busy intervals inside a window (for "x h free"). */
export function freeMinutes(busy: { start: Date; end: Date }[], from: Date, to: Date): number {
  const iv = busy
    .map((b) => [Math.max(b.start.getTime(), from.getTime()), Math.min(b.end.getTime(), to.getTime())] as const)
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0]);
  let used = 0;
  let cur = from.getTime();
  for (const [s, e] of iv) {
    if (e <= cur) continue;
    used += e - Math.max(s, cur);
    cur = e;
  }
  return Math.max(0, Math.round((to.getTime() - from.getTime() - used) / MIN));
}
