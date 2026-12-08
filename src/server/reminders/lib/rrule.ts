// RFC 5545 RRULE subset, expanded in the reminder's wall-clock time zone so that
// "every Monday 09:00 Europe/Berlin" stays 09:00 across daylight saving changes.
// Supported: FREQ (MINUTELY..YEARLY), INTERVAL, COUNT, UNTIL, BYDAY (with ordinals for
// MONTHLY/YEARLY), BYMONTHDAY, BYMONTH, BYHOUR, BYMINUTE. Safe for client and server.
import { addDays, dayDiff, daysInMonth, weekdayOf, zonedParts, zonedToUtc } from "./time";

export type Freq = "MINUTELY" | "HOURLY" | "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
export type ByDay = { wd: number; n?: number }; // wd 0=Mon..6=Sun, n = ordinal (2 = 2nd, -1 = last)

export type Rule = {
  freq: Freq;
  interval: number;
  count?: number;
  until?: Date;
  byDay?: ByDay[];
  byMonthDay?: number[];
  byMonth?: number[];
  byHour?: number[];
  byMinute?: number[];
};

export const DAY_CODES = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
const FREQS: Freq[] = ["MINUTELY", "HOURLY", "DAILY", "WEEKLY", "MONTHLY", "YEARLY"];

function nums(v: string, min: number, max: number): number[] {
  const out = v.split(",").map((x) => Number(x.trim()));
  if (out.some((n) => !Number.isInteger(n) || n < min || n > max || n === 0 && min < 0)) throw new Error(`Bad value "${v}"`);
  return out;
}

/** Parse "FREQ=WEEKLY;BYDAY=MO" (an optional "RRULE:" prefix is accepted). Throws on bad input. */
export function parseRRule(s: string): Rule {
  const body = s.trim().replace(/^RRULE:/i, "");
  const rule: Partial<Rule> = { interval: 1 };
  for (const part of body.split(";")) {
    if (!part.trim()) continue;
    const [k, v] = part.split("=").map((x) => x.trim().toUpperCase());
    if (!v) throw new Error(`Bad RRULE part "${part}"`);
    switch (k) {
      case "FREQ":
        if (!FREQS.includes(v as Freq)) throw new Error(`Unsupported FREQ "${v}"`);
        rule.freq = v as Freq;
        break;
      case "INTERVAL":
        rule.interval = nums(v, 1, 1000)[0];
        break;
      case "COUNT":
        rule.count = nums(v, 1, 100000)[0];
        break;
      case "UNTIL": {
        const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z?)?$/.exec(v);
        if (!m) throw new Error(`Bad UNTIL "${v}"`);
        rule.until = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 23, m[5] ? +m[5] : 59, m[6] ? +m[6] : 59));
        break;
      }
      case "BYDAY":
        rule.byDay = v.split(",").map((x) => {
          const m = /^([+-]?\d{1,2})?(MO|TU|WE|TH|FR|SA|SU)$/.exec(x.trim());
          if (!m) throw new Error(`Bad BYDAY "${x}"`);
          return m[1] ? { wd: DAY_CODES.indexOf(m[2]), n: Number(m[1]) } : { wd: DAY_CODES.indexOf(m[2]) };
        });
        break;
      case "BYMONTHDAY":
        rule.byMonthDay = nums(v, -31, 31);
        break;
      case "BYMONTH":
        rule.byMonth = nums(v, 1, 12);
        break;
      case "BYHOUR":
        rule.byHour = nums(v, 0, 23);
        break;
      case "BYMINUTE":
        rule.byMinute = nums(v, 0, 59);
        break;
      case "WKST":
        break;
      default:
        throw new Error(`Unsupported RRULE part "${k}"`);
    }
  }
  if (!rule.freq) throw new Error("RRULE needs FREQ");
  return rule as Rule;
}

export function formatRRule(r: Rule): string {
  const parts = [`FREQ=${r.freq}`];
  if (r.interval > 1) parts.push(`INTERVAL=${r.interval}`);
  if (r.byMonth?.length) parts.push(`BYMONTH=${r.byMonth.join(",")}`);
  if (r.byMonthDay?.length) parts.push(`BYMONTHDAY=${r.byMonthDay.join(",")}`);
  if (r.byDay?.length) parts.push(`BYDAY=${r.byDay.map((d) => `${d.n ?? ""}${DAY_CODES[d.wd]}`).join(",")}`);
  if (r.byHour?.length) parts.push(`BYHOUR=${r.byHour.join(",")}`);
  if (r.byMinute?.length) parts.push(`BYMINUTE=${r.byMinute.join(",")}`);
  if (r.count) parts.push(`COUNT=${r.count}`);
  if (r.until) {
    const u = r.until;
    const p2 = (n: number) => String(n).padStart(2, "0");
    parts.push(
      `UNTIL=${u.getUTCFullYear()}${p2(u.getUTCMonth() + 1)}${p2(u.getUTCDate())}T${p2(u.getUTCHours())}${p2(u.getUTCMinutes())}${p2(u.getUTCSeconds())}Z`,
    );
  }
  return parts.join(";");
}

export function isValidRRule(s: string): boolean {
  try {
    parseRRule(s);
    return true;
  } catch {
    return false;
  }
}

type Ymd = { y: number; m: number; d: number };

/** Does a calendar date match an ordinal BYDAY (e.g. 2TU) within its month? */
function matchesNthInMonth(date: Ymd, bd: ByDay): boolean {
  if (weekdayOf(date.y, date.m, date.d) !== bd.wd) return false;
  if (!bd.n) return true;
  if (bd.n > 0) return Math.ceil(date.d / 7) === bd.n;
  const fromEnd = Math.ceil((daysInMonth(date.y, date.m) - date.d + 1) / 7);
  return fromEnd === -bd.n;
}

function monthDayMatches(date: Ymd, list: number[]): boolean {
  const dim = daysInMonth(date.y, date.m);
  return list.some((n) => (n > 0 ? n === date.d : dim + n + 1 === date.d));
}

/** Is this calendar date part of the series (date-level filter)? */
function dateMatches(rule: Rule, start: Ymd, date: Ymd, startWd: number): boolean {
  const diff = dayDiff(start, date);
  if (diff < 0) return false;
  if (rule.byMonth && !rule.byMonth.includes(date.m)) return false;
  switch (rule.freq) {
    case "MINUTELY":
    case "HOURLY":
    case "DAILY": {
      if (rule.freq === "DAILY" && diff % rule.interval !== 0) return false;
      if (rule.byDay && !rule.byDay.some((b) => b.wd === weekdayOf(date.y, date.m, date.d))) return false;
      if (rule.byMonthDay && !monthDayMatches(date, rule.byMonthDay)) return false;
      return true;
    }
    case "WEEKLY": {
      // Week index counted from the Monday of DTSTART's week (WKST=MO).
      const week = Math.floor((diff + startWd) / 7);
      if (week % rule.interval !== 0) return false;
      const wd = weekdayOf(date.y, date.m, date.d);
      const days = rule.byDay?.map((b) => b.wd) ?? [startWd];
      return days.includes(wd);
    }
    case "MONTHLY": {
      const months = (date.y - start.y) * 12 + (date.m - start.m);
      if (months % rule.interval !== 0) return false;
      if (rule.byDay) return rule.byDay.some((b) => matchesNthInMonth(date, b)) && (!rule.byMonthDay || monthDayMatches(date, rule.byMonthDay));
      return monthDayMatches(date, rule.byMonthDay ?? [start.d]);
    }
    case "YEARLY": {
      if ((date.y - start.y) % rule.interval !== 0) return false;
      if (!rule.byMonth && date.m !== start.m) return false;
      if (rule.byDay) return rule.byDay.some((b) => matchesNthInMonth(date, b));
      return monthDayMatches(date, rule.byMonthDay ?? [start.d]);
    }
  }
}

/** Wall-clock times (minutes of day) on a matching date. */
function timesOfDay(rule: Rule, startMin: number, dayIndex: number): number[] {
  const sh = Math.floor(startMin / 60);
  const smi = startMin % 60;
  if (rule.freq === "MINUTELY") {
    const out: number[] = [];
    for (let t = 0; t < 1440; t++) {
      const total = dayIndex * 1440 + t - startMin;
      if (total < 0 || total % rule.interval !== 0) continue;
      if (rule.byHour && !rule.byHour.includes(Math.floor(t / 60))) continue;
      out.push(t);
    }
    return out;
  }
  if (rule.freq === "HOURLY") {
    const minutes = rule.byMinute ?? [smi];
    const out: number[] = [];
    for (let h = 0; h < 24; h++) {
      if (rule.byHour) {
        if (!rule.byHour.includes(h)) continue;
      } else {
        const total = dayIndex * 24 + h - sh;
        if (total < 0 || total % rule.interval !== 0) continue;
      }
      for (const mi of minutes) out.push(h * 60 + mi);
    }
    return out.sort((a, b) => a - b);
  }
  const hours = rule.byHour ?? [sh];
  const minutes = rule.byMinute ?? [smi];
  return hours.flatMap((h) => minutes.map((mi) => h * 60 + mi)).sort((a, b) => a - b);
}

export type ExpandOpts = {
  /** Only return occurrences strictly after this instant (or at, when inclusive). */
  after?: Date;
  inclusive?: boolean;
  limit?: number;
  /** Stop at this instant. */
  before?: Date;
};

/**
 * Expand a series. `dtstart` is the first occurrence (an instant), `rrule` null = one-off.
 * Every candidate counts towards COUNT even if filtered by `after`.
 * Returns occurrences with their 0-based index in the series.
 */
export function expand(
  rrule: string | null,
  dtstart: Date,
  tz: string,
  opts: ExpandOpts = {},
): { at: Date; index: number }[] {
  const limit = opts.limit ?? 10;
  const ok = (t: Date) =>
    (!opts.after || (opts.inclusive ? t.getTime() >= opts.after.getTime() : t.getTime() > opts.after.getTime())) &&
    (!opts.before || t.getTime() <= opts.before.getTime());
  if (!rrule) return ok(dtstart) ? [{ at: dtstart, index: 0 }] : [];
  const rule = parseRRule(rrule);
  const sp = zonedParts(dtstart, tz);
  const start: Ymd = { y: sp.y, m: sp.m, d: sp.d };
  const startMin = sp.h * 60 + sp.mi;
  const out: { at: Date; index: number }[] = [];
  let index = 0;
  // Day cap: enough for yearly rules over ~200 years, keeps runaway loops bounded.
  for (let day = 0; day < 75000; day++) {
    const date = addDays(start.y, start.m, start.d, day);
    if (opts.before && Date.UTC(date.y, date.m - 1, date.d) > opts.before.getTime() + 2 * 86400000) break;
    if (rule.until && Date.UTC(date.y, date.m - 1, date.d) > rule.until.getTime() + 2 * 86400000) break;
    if (!dateMatches(rule, start, date, sp.wd)) continue;
    for (const t of timesOfDay(rule, startMin, day)) {
      if (day === 0 && t < startMin) continue;
      const at = zonedToUtc(date.y, date.m, date.d, Math.floor(t / 60), t % 60, tz);
      if (rule.until && at.getTime() > rule.until.getTime()) return out;
      if (rule.count && index >= rule.count) return out;
      if (ok(at)) {
        out.push({ at, index });
        if (out.length >= limit) return out;
      } else if (opts.before && at.getTime() > opts.before.getTime()) return out;
      index++;
    }
  }
  return out;
}

/** Next occurrence strictly after `after`, or null. */
export function nextOccurrence(rrule: string | null, dtstart: Date, tz: string, after: Date): { at: Date; index: number } | null {
  return expand(rrule, dtstart, tz, { after, limit: 1 })[0] ?? null;
}
