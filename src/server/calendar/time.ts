// Time-zone and recurrence helpers. Pure functions (no DB), shared by engine, connectors, UI.
// Everything is stored in UTC. Client-safe (no ical.js); recurrence expansion lives in recurrence.ts.

export type WallTime = { y: number; m: number; d: number; h: number; mi: number; s: number; weekday: number };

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

const WD: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

export function isValidTimeZone(tz: string | null | undefined): tz is string {
  if (!tz) return false;
  try {
    dtf(tz);
    return true;
  } catch {
    return false;
  }
}

/** Wall-clock parts of an instant in a zone. weekday: ISO 1 (Mon) .. 7 (Sun). */
export function zonedParts(date: Date, tz: string): WallTime {
  const parts = dtf(tz).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "0";
  return {
    y: Number(get("year")),
    m: Number(get("month")),
    d: Number(get("day")),
    h: Number(get("hour")) % 24,
    mi: Number(get("minute")),
    s: Number(get("second")),
    weekday: WD[get("weekday")] ?? 1,
  };
}

/** Offset of `tz` at `date` in ms (local - UTC). */
export function tzOffsetMs(date: Date, tz: string): number {
  const p = zonedParts(date, tz);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** Wall-clock time in `tz` → instant. Handles DST gaps/overlaps like most calendar apps (later offset). */
export function zonedToUtc(y: number, m: number, d: number, h = 0, mi = 0, s = 0, tz = "UTC"): Date {
  const guess = Date.UTC(y, m - 1, d, h, mi, s);
  if (tz === "UTC") return new Date(guess);
  const off1 = tzOffsetMs(new Date(guess), tz);
  let t = guess - off1;
  const off2 = tzOffsetMs(new Date(t), tz);
  if (off2 !== off1) t = guess - off2;
  return new Date(t);
}

/** Start of the local day (in tz) that contains `date`. */
export function startOfDay(date: Date, tz: string): Date {
  const p = zonedParts(date, tz);
  return zonedToUtc(p.y, p.m, p.d, 0, 0, 0, tz);
}

export function addDays(date: Date, n: number, tz: string): Date {
  const p = zonedParts(date, tz);
  return zonedToUtc(p.y, p.m, p.d + n, p.h, p.mi, p.s, tz);
}

/** Monday 00:00 of the week containing date. */
export function startOfWeek(date: Date, tz: string): Date {
  const p = zonedParts(date, tz);
  return zonedToUtc(p.y, p.m, p.d - (p.weekday - 1), 0, 0, 0, tz);
}

export function startOfMonth(date: Date, tz: string): Date {
  const p = zonedParts(date, tz);
  return zonedToUtc(p.y, p.m, 1, 0, 0, 0, tz);
}

/** "2026-12-08" in tz. */
export function ymd(date: Date, tz: string): string {
  const p = zonedParts(date, tz);
  return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
}

/** Parse "2026-12-08" as local midnight in tz. */
export function parseYmd(s: string, tz: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  return zonedToUtc(Number(m[1]), Number(m[2]), Number(m[3]), 0, 0, 0, tz);
}

/** ISO week number. */
export function isoWeek(date: Date, tz: string): number {
  const p = zonedParts(date, tz);
  const d = new Date(Date.UTC(p.y, p.m - 1, p.d));
  d.setUTCDate(d.getUTCDate() + 4 - p.weekday);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

export function hhmm(date: Date, tz: string): string {
  const p = zonedParts(date, tz);
  return `${String(p.h).padStart(2, "0")}:${String(p.mi).padStart(2, "0")}`;
}

/** Minutes since local midnight. */
export function minuteOfDay(date: Date, tz: string): number {
  const p = zonedParts(date, tz);
  return p.h * 60 + p.mi;
}

/**
 * Parse a user / Claude supplied time. ISO with offset or Z → absolute.
 * Without an offset ("2026-12-10T15:00" or "2026-12-10 15:00") → wall time in `tz`.
 * Date only → local midnight.
 */
export function parseUserTime(input: string, tz: string): Date | null {
  const s = input.trim();
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s) && s.includes("T")) {
    const d = new Date(s);
    return isNaN(d.getTime()) ? null : d;
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  if (!m) return null;
  return zonedToUtc(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0), tz);
}

/** ISO string with the zone's offset, e.g. 2026-12-10T15:00:00+01:00. */
export function isoInZone(date: Date, tz: string): string {
  const p = zonedParts(date, tz);
  const off = Math.round(tzOffsetMs(date, tz) / 60000);
  const sign = off >= 0 ? "+" : "-";
  const a = Math.abs(off);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${p.y}-${pad(p.m)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}:${pad(p.s)}${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

