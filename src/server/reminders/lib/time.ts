// Time zone helpers without dependencies (Intl only). Safe for client and server.

export type LocalParts = { y: number; m: number; d: number; h: number; mi: number; s: number; wd: number }; // wd: 0=Mon..6=Sun

const dtfCache = new Map<string, Intl.DateTimeFormat>();
function dtf(tz: string) {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
      weekday: "short",
    });
    dtfCache.set(tz, f);
  }
  return f;
}

const WD: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

export function isValidTimeZone(tz: string): boolean {
  try {
    dtf(tz);
    return true;
  } catch {
    return false;
  }
}

/** Wall-clock parts of an instant in a time zone. */
export function zonedParts(date: Date, tz: string): LocalParts {
  const p: Record<string, string> = {};
  for (const x of dtf(tz).formatToParts(date)) p[x.type] = x.value;
  return {
    y: Number(p.year),
    m: Number(p.month),
    d: Number(p.day),
    h: Number(p.hour) % 24,
    mi: Number(p.minute),
    s: Number(p.second),
    wd: WD[p.weekday],
  };
}

/** Offset of tz from UTC at an instant, in minutes (Berlin winter = +60). */
export function tzOffset(date: Date, tz: string): number {
  const p = zonedParts(date, tz);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s);
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}

/**
 * Instant for a wall-clock time in a time zone. Months are 1-based and may overflow
 * (handled by Date.UTC). Times inside a DST gap move forward by the gap.
 */
export function zonedToUtc(y: number, m: number, d: number, h: number, mi: number, tz: string): Date {
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const o1 = tzOffset(new Date(guess), tz);
  let t = guess - o1 * 60000;
  const o2 = tzOffset(new Date(t), tz);
  if (o2 !== o1) {
    const t2 = guess - o2 * 60000;
    // If the second guess maps back to the wanted wall time, it is right; otherwise we're in a gap.
    const p = zonedParts(new Date(t2), tz);
    t = p.h === ((h % 24) + 24) % 24 && p.mi === mi ? t2 : Math.max(t, t2);
  }
  return new Date(t);
}

/** Days in month (m 1-based). */
export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Weekday 0=Mon..6=Sun of a calendar date. */
export function weekdayOf(y: number, m: number, d: number): number {
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

/** Add days to a calendar date. */
export function addDays(y: number, m: number, d: number, n: number): { y: number; m: number; d: number } {
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

/** Whole days between two calendar dates (b - a). */
export function dayDiff(a: { y: number; m: number; d: number }, b: { y: number; m: number; d: number }): number {
  return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86400000);
}

/** Start of the local day (00:00) of an instant. */
export function startOfLocalDay(date: Date, tz: string, addDaysN = 0): Date {
  const p = zonedParts(date, tz);
  const x = addDays(p.y, p.m, p.d, addDaysN);
  return zonedToUtc(x.y, x.m, x.d, 0, 0, tz);
}

export function parseHHMM(s: string): { h: number; mi: number } | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return { h, mi };
}

/** Is the instant inside quiet hours "start–end" (local wall time, may wrap midnight)? */
export function inQuietHours(date: Date, tz: string, start: string, end: string): boolean {
  const s = parseHHMM(start);
  const e = parseHHMM(end);
  if (!s || !e) return false;
  const p = zonedParts(date, tz);
  const t = p.h * 60 + p.mi;
  const a = s.h * 60 + s.mi;
  const b = e.h * 60 + e.mi;
  if (a === b) return false;
  return a < b ? t >= a && t < b : t >= a || t < b;
}

/** First instant at or after `date` when quiet hours end (same instant if not quiet). */
export function quietHoursEnd(date: Date, tz: string, start: string, end: string): Date {
  if (!inQuietHours(date, tz, start, end)) return date;
  const e = parseHHMM(end)!;
  const p = zonedParts(date, tz);
  const today = zonedToUtc(p.y, p.m, p.d, e.h, e.mi, tz);
  if (today.getTime() > date.getTime()) return today;
  const n = addDays(p.y, p.m, p.d, 1);
  return zonedToUtc(n.y, n.m, n.d, e.h, e.mi, tz);
}

const pad = (n: number) => String(n).padStart(2, "0");
export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function fmtTime(date: Date, tz: string): string {
  const p = zonedParts(date, tz);
  return `${pad(p.h)}:${pad(p.mi)}`;
}

/** "2026-12-14" in tz. */
export function fmtDateInput(date: Date, tz: string): string {
  const p = zonedParts(date, tz);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
}

/** "14 Dec 2026" (year omitted if current year when `short`). */
export function fmtDate(date: Date, tz: string, now = new Date()): string {
  const p = zonedParts(date, tz);
  const n = zonedParts(now, tz);
  return p.y === n.y ? `${p.d} ${MONTHS[p.m - 1]}` : `${p.d} ${MONTHS[p.m - 1]} ${p.y}`;
}

/** Relative label: "Today 16:00", "Tomorrow 09:00", "Mon 09:00" (within a week), "10 Jan · 09:00". */
export function fmtWhen(date: Date, tz: string, now = new Date()): string {
  const p = zonedParts(date, tz);
  const n = zonedParts(now, tz);
  const diff = dayDiff(n, p);
  const t = `${pad(p.h)}:${pad(p.mi)}`;
  if (diff === 0) return `Today ${t}`;
  if (diff === 1) return `Tomorrow ${t}`;
  if (diff === -1) return `Yesterday ${t}`;
  if (diff > 1 && diff < 7) return `${WEEKDAYS[p.wd]} ${t}`;
  return `${fmtDate(date, tz, now)} · ${t}`;
}

/** "2 h late", "15 min late", "3 days late". */
export function fmtLate(due: Date, now = new Date()): string {
  const min = Math.floor((now.getTime() - due.getTime()) / 60000);
  if (min < 60) return `${Math.max(min, 1)} min late`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h late`;
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? "" : "s"} late`;
}
