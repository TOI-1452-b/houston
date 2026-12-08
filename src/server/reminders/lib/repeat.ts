// UI repeat model <-> RRULE, plus human-readable descriptions. Safe for client and server.
import { DAY_CODES, formatRRule, parseRRule, type Rule } from "./rrule";
import { MONTHS, WEEKDAYS, zonedParts } from "./time";

export type RepeatKind = "never" | "daily" | "weekdays" | "weekly" | "monthly" | "yearly" | "custom";
export type CustomUnit = "minutes" | "hours" | "days" | "weeks" | "months";

export type RepeatSpec = {
  kind: RepeatKind;
  /** weekly / custom weeks: weekdays 0=Mon..6=Sun */
  days?: number[];
  /** monthly: "day" = same day of month, "nth" = e.g. 2nd Tuesday */
  monthly?: "day" | "nth";
  interval?: number;
  unit?: CustomUnit;
  /** custom minutes/hours: only between these hours (e.g. 9 and 19) */
  windowStart?: number;
  windowEnd?: number;
  ends?: { mode: "never" } | { mode: "on"; date: string } | { mode: "after"; count: number };
};

const WEEKDAY_SET = [0, 1, 2, 3, 4];

function nthOf(day: number): number {
  const n = Math.ceil(day / 7);
  return n >= 5 ? -1 : n;
}

/** Build the RRULE for a spec, relative to the first occurrence (dtstart) in tz. null = once. */
export function specToRRule(spec: RepeatSpec, dtstart: Date, tz: string): string | null {
  const p = zonedParts(dtstart, tz);
  let r: Rule;
  switch (spec.kind) {
    case "never":
      return null;
    case "daily":
      r = { freq: "DAILY", interval: 1 };
      break;
    case "weekdays":
      r = { freq: "WEEKLY", interval: 1, byDay: WEEKDAY_SET.map((wd) => ({ wd })) };
      break;
    case "weekly":
      r = { freq: "WEEKLY", interval: 1, byDay: (spec.days?.length ? spec.days : [p.wd]).map((wd) => ({ wd })) };
      break;
    case "monthly":
      r =
        spec.monthly === "nth"
          ? { freq: "MONTHLY", interval: 1, byDay: [{ wd: p.wd, n: nthOf(p.d) }] }
          : { freq: "MONTHLY", interval: 1, byMonthDay: [p.d] };
      break;
    case "yearly":
      r = { freq: "YEARLY", interval: 1 };
      break;
    case "custom": {
      const interval = Math.max(1, Math.floor(spec.interval ?? 1));
      const unit = spec.unit ?? "days";
      if (unit === "minutes" || unit === "hours") {
        const ws = spec.windowStart;
        const we = spec.windowEnd;
        if (unit === "hours" && ws != null && we != null) {
          const hours: number[] = [];
          for (let h = ws; h <= we; h += interval) hours.push(h);
          r = { freq: "HOURLY", interval: 1, byHour: hours, byMinute: [p.mi] };
        } else {
          r = { freq: unit === "hours" ? "HOURLY" : "MINUTELY", interval };
          if (ws != null && we != null) {
            const hours: number[] = [];
            for (let h = ws; h < we; h++) hours.push(h);
            r.byHour = hours;
          }
        }
      } else if (unit === "weeks") {
        r = { freq: "WEEKLY", interval, byDay: (spec.days?.length ? spec.days : [p.wd]).map((wd) => ({ wd })) };
      } else if (unit === "months") {
        r = { freq: "MONTHLY", interval, byMonthDay: [p.d] };
      } else {
        r = { freq: "DAILY", interval };
      }
      break;
    }
  }
  const ends = spec.ends;
  if (ends?.mode === "after" && ends.count > 0) r.count = Math.floor(ends.count);
  if (ends?.mode === "on" && /^\d{4}-\d{2}-\d{2}$/.test(ends.date)) {
    const [y, m, d] = ends.date.split("-").map(Number);
    r.until = new Date(Date.UTC(y, m - 1, d, 23, 59, 59));
  }
  return formatRRule(r);
}

/** Best-effort reverse mapping for the editor. Unknown shapes become "custom". */
export function rruleToSpec(rrule: string | null): RepeatSpec {
  if (!rrule) return { kind: "never", ends: { mode: "never" } };
  let r: Rule;
  try {
    r = parseRRule(rrule);
  } catch {
    return { kind: "never", ends: { mode: "never" } };
  }
  const ends: RepeatSpec["ends"] = r.count
    ? { mode: "after", count: r.count }
    : r.until
      ? { mode: "on", date: r.until.toISOString().slice(0, 10) }
      : { mode: "never" };
  const days = r.byDay?.filter((d) => !d.n).map((d) => d.wd);
  if (r.freq === "DAILY" && r.interval === 1 && !r.byDay) return { kind: "daily", ends };
  if (r.freq === "WEEKLY" && r.interval === 1) {
    if (days && days.length === 5 && WEEKDAY_SET.every((d) => days.includes(d))) return { kind: "weekdays", ends };
    return { kind: "weekly", days, ends };
  }
  if (r.freq === "MONTHLY" && r.interval === 1) return { kind: "monthly", monthly: r.byDay?.some((d) => d.n) ? "nth" : "day", ends };
  if (r.freq === "YEARLY" && r.interval === 1) return { kind: "yearly", ends };
  if (r.freq === "HOURLY" && r.byHour?.length) {
    const hs = r.byHour;
    const step = hs.length > 1 ? hs[1] - hs[0] : 1;
    return { kind: "custom", unit: "hours", interval: step, windowStart: hs[0], windowEnd: hs[hs.length - 1], ends };
  }
  const unit: CustomUnit =
    r.freq === "MINUTELY" ? "minutes" : r.freq === "HOURLY" ? "hours" : r.freq === "WEEKLY" ? "weeks" : r.freq === "MONTHLY" ? "months" : "days";
  return { kind: "custom", unit, interval: r.interval, days, ends };
}

const pad = (n: number) => String(n).padStart(2, "0");
const ord = (n: number) => {
  if (n === -1) return "last";
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};

function dayList(wds: number[]): string {
  const sorted = [...wds].sort((a, b) => a - b);
  if (sorted.length === 5 && WEEKDAY_SET.every((d) => sorted.includes(d))) return "weekdays";
  if (sorted.length === 7) return "every day";
  return sorted.map((d) => WEEKDAYS[d]).join(", ");
}

/** Short rule text for lists: "weekly", "Mon, Wed, Fri", "every 2 h, 09–19", "monthly on the 10th". */
export function describeRRule(rrule: string | null, dtstart: Date, tz: string): string {
  if (!rrule) return "once";
  let r: Rule;
  try {
    r = parseRRule(rrule);
  } catch {
    return "custom";
  }
  const p = zonedParts(dtstart, tz);
  const every = (n: number, unit: string) => (n === 1 ? `every ${unit}` : `every ${n} ${unit}s`);
  let s: string;
  switch (r.freq) {
    case "MINUTELY":
      s = r.interval === 1 ? "every minute" : `every ${r.interval} min`;
      break;
    case "HOURLY":
      if (r.byHour?.length) {
        const hs = r.byHour;
        const step = hs.length > 1 ? hs[1] - hs[0] : 1;
        s = `every ${step === 1 ? "" : step + " "}h, ${pad(hs[0])}–${pad(hs[hs.length - 1])}`.replace("every h", "hourly");
      } else s = r.interval === 1 ? "hourly" : `every ${r.interval} h`;
      break;
    case "DAILY":
      s = r.byDay ? dayList(r.byDay.map((d) => d.wd)) : r.interval === 1 ? "daily" : every(r.interval, "day");
      break;
    case "WEEKLY": {
      const wds = r.byDay?.map((d) => d.wd) ?? [p.wd];
      const list = dayList(wds);
      if (r.interval === 1) s = wds.length === 1 ? "weekly" : list;
      else s = `${every(r.interval, "week")} on ${list}`;
      break;
    }
    case "MONTHLY": {
      const base = r.interval === 1 ? "monthly" : every(r.interval, "month");
      if (r.byDay?.length) s = `${base} on the ${ord(r.byDay[0].n ?? 1)} ${WEEKDAYS[r.byDay[0].wd]}`;
      else s = `${base} on the ${ord((r.byMonthDay ?? [p.d])[0])}`;
      break;
    }
    case "YEARLY":
      s = r.interval === 1 ? "yearly" : every(r.interval, "year");
      break;
  }
  if (r.count) s += `, ${r.count} times`;
  if (r.until) s += `, until ${r.until.getUTCDate()} ${MONTHS[r.until.getUTCMonth()]} ${r.until.getUTCFullYear()}`;
  return s;
}

/** Chip text like the design: "Mon 09:00 · weekly", "Today 16:00 · once". */
export function ruleChip(rrule: string | null, dtstart: Date, tz: string): string {
  const p = zonedParts(dtstart, tz);
  const time = `${pad(p.h)}:${pad(p.mi)}`;
  const desc = describeRRule(rrule, dtstart, tz);
  if (!rrule) return `${p.d} ${MONTHS[p.m - 1]} ${time} · once`;
  if (/^every \d+ (min|h)|hourly|every minute/.test(desc)) return desc;
  return `${WEEKDAYS[p.wd]} ${time} · ${desc}`;
}

export { DAY_CODES };
