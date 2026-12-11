// Local natural-language parser for quick-add and MCP ("remind me every Monday at 9 to
// send the weekly report"). Returns null when the text has no recognisable time; callers
// may then fall back to the Anthropic API. Safe for client and server.
import type { ReminderChannel } from "@/db/schema/reminders";
import { specToRRule, ruleChip, type RepeatSpec } from "./repeat";
import { nextOccurrence } from "./rrule";
import { addDays, daysInMonth, weekdayOf, zonedParts, zonedToUtc } from "./time";

export type ParsedReminder = {
  title: string;
  startAt: Date;
  rrule: string | null;
  /** Minutes before; always includes 0 (at time). */
  alerts: number[];
  channels?: ReminderChannel[];
  /** "Mon 09:00 · weekly" */
  chip: string;
};

const DAY_RE = "(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|nesday|rsday|urday|sday)?";
const DAY_NAMES = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const MONTH_NAMES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_RE = "(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
const ORDINALS: Record<string, number> = { first: 1, "1st": 1, second: 2, "2nd": 2, third: 3, "3rd": 3, fourth: 4, "4th": 4, last: -1 };

const dayIndex = (s: string) => DAY_NAMES.indexOf(s.slice(0, 3).toLowerCase());
const monthIndex = (s: string) => MONTH_NAMES.indexOf(s.slice(0, 3).toLowerCase());

function unitMinutes(u: string): number {
  const x = u.toLowerCase();
  if (x.startsWith("mo")) return 30 * 1440;
  if (x.startsWith("m")) return 1;
  if (x.startsWith("h")) return 60;
  if (x.startsWith("d")) return 1440;
  if (x.startsWith("w")) return 10080;
  return 1;
}

export function parseReminderText(
  input: string,
  opts: { now?: Date; tz: string; defaultHour?: number },
): ParsedReminder | null {
  const now = opts.now ?? new Date();
  const tz = opts.tz;
  let s = ` ${input.trim()} `;
  const take = (re: RegExp): RegExpExecArray | null => {
    const m = re.exec(s);
    if (m) s = s.slice(0, m.index) + " " + s.slice(m.index + m[0].length);
    return m;
  };

  take(/[\s,]*(?:please\s+)?(?:remind\s+me|reminder|erinnere\s+mich)\b\s*(?:to\b|that\b|about\b|:)?/i);

  // Channels
  const channels = new Set<ReminderChannel>();
  const chRe = /\s(?:on|via|per|by|over|through|in)\s+(telegram|whatsapp|wa|e-?mail|mail)((?:\s*(?:,|and|&|\+)\s*(?:telegram|whatsapp|wa|e-?mail|mail))*)\b/i;
  for (let m = take(chRe); m; m = take(chRe)) {
    for (const c of (m[1] + " " + m[2]).toLowerCase().match(/telegram|whatsapp|wa|e-?mail|mail/g) ?? []) {
      channels.add(c === "telegram" ? "telegram" : c === "whatsapp" || c === "wa" ? "whatsapp" : "mail");
    }
  }

  // Advance alerts: "10 min before (too)", "a day before"
  const alerts = new Set<number>([0]);
  const alRe = /(?:,\s*|\s)(?:and\s+|plus\s+|also\s+)?(\d+|an?|one)\s*(minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|w)\s+(?:before|earlier|in advance|ahead)(?:\s+too|\s+as well)?/i;
  for (let m = take(alRe); m; m = take(alRe)) {
    const n = /^\d+$/.test(m[1]) ? Number(m[1]) : 1;
    alerts.add(n * unitMinutes(m[2]));
  }

  // Time window "between 9 and 19" / "09–19"
  let window: [number, number] | null = null;
  const win =
    take(/\s(?:between|from)\s+(\d{1,2})(?::00)?\s*(?:h|uhr)?\s*(?:and|to|until|-|–)\s*(\d{1,2})(?::00)?\s*(?:h|uhr)?\b/i) ??
    take(/\s(\d{1,2})(?::00)?\s*[–-]\s*(\d{1,2})(?::00)?\b(?!\s*(?:min|h|day))/i);
  if (win) {
    const a = Number(win[1]);
    const b = Number(win[2]);
    if (a < 24 && b < 24 && a < b) window = [a, b];
  }

  // Recurrence
  let spec: RepeatSpec | null = null;
  let monthDay: number | null = null;
  let nth: { n: number; wd: number } | null = null;
  let m: RegExpExecArray | null;
  if ((m = take(/\s(?:every|each)\s+(\d+)\s*(minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|w|months?)\b/i))) {
    const u = m[2].toLowerCase();
    const unit = u.startsWith("mo") ? "months" : u.startsWith("m") ? "minutes" : u.startsWith("h") ? "hours" : u.startsWith("d") ? "days" : "weeks";
    spec = { kind: "custom", interval: Number(m[1]), unit, windowStart: window?.[0], windowEnd: window?.[1] };
    const on = unit === "weeks" ? take(new RegExp(`\\s(?:on\\s+)?(${DAY_RE}s?(?:\\s*(?:,|and|&|\\+)\\s*${DAY_RE}s?)*)\\b`, "i")) : null;
    if (on) spec.days = [...new Set([...on[1].matchAll(new RegExp(DAY_RE, "gi"))].map((x) => dayIndex(x[1])))];
  } else if ((m = take(/\s(?:every|each)\s+(hour|minute)\b|\s(hourly)\b/i))) {
    spec = { kind: "custom", interval: 1, unit: (m[1] ?? "hour").startsWith("m") ? "minutes" : "hours", windowStart: window?.[0], windowEnd: window?.[1] };
  } else if ((m = take(new RegExp(`\\s(?:on\\s+)?(?:every|each)\\s+(first|1st|second|2nd|third|3rd|fourth|4th|last)\\s+${DAY_RE}(?:\\s+of\\s+(?:the|every|each)\\s+month)?`, "i")))) {
    nth = { n: ORDINALS[m[1].toLowerCase()], wd: dayIndex(m[2]) };
    spec = { kind: "monthly", monthly: "nth" };
  } else if ((m = take(new RegExp(`\\s(?:on\\s+)?(?:the\\s+)?(first|1st|second|2nd|third|3rd|fourth|4th|last)\\s+${DAY_RE}\\s+(?:of\\s+)?(?:every|each)\\s+month\\b`, "i")))) {
    nth = { n: ORDINALS[m[1].toLowerCase()], wd: dayIndex(m[2]) };
    spec = { kind: "monthly", monthly: "nth" };
  } else if ((m = take(/\s(?:every|each|on)\s+(?:week|work)days?\b|\s(?:on\s+)?weekdays\b/i))) {
    spec = { kind: "weekdays" };
  } else if ((m = take(/\s(?:every\s*day|each\s+day|daily|every\s+morning|every\s+evening|every\s+night)\b/i))) {
    spec = { kind: "daily" };
    if (/morning/i.test(m[0])) s += " at 09:00 ";
    if (/evening/i.test(m[0])) s += " at 18:00 ";
    if (/night/i.test(m[0])) s += " at 21:00 ";
  } else if ((m = take(new RegExp(`\\s(?:every|each|weekly\\s+on)\\s+(${DAY_RE}s?(?:\\s*(?:,|and|&|\\+)\\s*${DAY_RE}s?)*)\\b`, "i")))) {
    const days = [...m[1].matchAll(new RegExp(DAY_RE, "gi"))].map((x) => dayIndex(x[1]));
    spec = { kind: "weekly", days: [...new Set(days)] };
  } else if ((m = take(/\s(?:every|each)\s+week\b|\sweekly\b/i))) spec = { kind: "weekly" };
  // "of every month" as well, so "on the 1st of every month" doesn't leave "of" in the title.
  else if ((m = take(/\s(?:of\s+)?(?:every|each)\s+month\b|\smonthly\b/i))) spec = { kind: "monthly", monthly: "day" };
  else if ((m = take(/\s(?:every|each)\s+year\b|\syearly\b|\sannually\b/i))) spec = { kind: "yearly" };
  if (spec?.kind === "monthly" && spec.monthly === "day" && (m = take(new RegExp(`\\s(?:on\\s+)?(?:the\\s+)?(first|1st|second|2nd|third|3rd|fourth|4th|last)\\s+${DAY_RE}\\b`, "i")))) {
    nth = { n: ORDINALS[m[1].toLowerCase()], wd: dayIndex(m[2]) };
    spec = { kind: "monthly", monthly: "nth" };
  }
  if (spec?.kind === "monthly" && spec.monthly === "day" && (m = take(/\s(?:on\s+)?the\s+(\d{1,2})(?:st|nd|rd|th)?\b/i))) {
    monthDay = Math.min(31, Math.max(1, Number(m[1])));
  }

  // Relative "in 2 hours"
  let relative: number | null = null;
  if ((m = take(/\sin\s+(\d+|an?|one|half an?)\s*(minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|w)\b/i))) {
    const n = /^\d+$/.test(m[1]) ? Number(m[1]) : /half/i.test(m[1]) ? 0.5 : 1;
    relative = Math.round(n * unitMinutes(m[2]));
  }

  // Date. A bare hour right after a date word is the time: "tomorrow 15 call mom", "fri 9:30".
  const BARE = String.raw`(?:\s+(?:at\s+|um\s+)?(\d{1,2})(?:[:.](\d{2}))?(?![\d:.])(?!\s*(?:min|mins|minutes?|h|hrs?|hours?|days?|d|weeks?|w|months?|times|x|uhr|am|pm|o'?clock)\b)(?=\s))?`;
  let bare: { h: number; mi: number } | null = null;
  const takeBare = (h?: string, mi?: string) => {
    if (h != null) bare = { h: Number(h), mi: mi ? Number(mi) : 0 };
  };
  const np = zonedParts(now, tz);
  let date: { y: number; m: number; d: number } | null = null;
  let weekday: number | null = null;
  let impliedHour: number | null = null;
  let tonight = false;
  if ((m = take(new RegExp(String.raw`\s(?:the\s+)?day\s+after\s+tomorrow\b${BARE}`, "i")))) {
    date = addDays(np.y, np.m, np.d, 2);
    takeBare(m[1], m[2]);
  } else if ((m = take(new RegExp(String.raw`\s(?:tomorrow|tmrw|morgen)\b(?:\s+(morning|afternoon|evening|night))?${BARE}`, "i")))) {
    date = addDays(np.y, np.m, np.d, 1);
    if (m[1]) impliedHour = { morning: 9, afternoon: 15, evening: 18, night: 21 }[m[1].toLowerCase()] ?? null;
    takeBare(m[2], m[3]);
  } else if ((m = take(new RegExp(String.raw`\s(?:today|heute)\b${BARE}`, "i")))) {
    date = { y: np.y, m: np.m, d: np.d };
    takeBare(m[1], m[2]);
  } else if ((m = take(new RegExp(String.raw`\stonight\b${BARE}`, "i")))) {
    date = { y: np.y, m: np.m, d: np.d };
    impliedHour = 20;
    tonight = true;
    takeBare(m[1], m[2]);
  }
  if (!date && (m = take(/\s(\d{4})-(\d{2})-(\d{2})\b/))) date = { y: +m[1], m: +m[2], d: +m[3] };
  if (!date && (m = take(/\s(\d{1,2})\.(\d{1,2})\.(\d{2,4})?(?=\s)/))) {
    const y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : np.y;
    date = { y, m: +m[2], d: +m[1] };
    if (!m[3] && Date.UTC(y, +m[2] - 1, +m[1]) < Date.UTC(np.y, np.m - 1, np.d)) date.y++;
  }
  if (!date && (m = take(new RegExp(`\\s(?:on\\s+)?(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\.?\\s+(?:of\\s+)?${MONTH_RE}(?:\\s+(\\d{4}))?\\b`, "i")))) {
    date = { y: m[3] ? +m[3] : np.y, m: monthIndex(m[2]) + 1, d: +m[1] };
    if (!m[3] && Date.UTC(date.y, date.m - 1, date.d) < Date.UTC(np.y, np.m - 1, np.d)) date.y++;
  }
  if (!date && (m = take(new RegExp(`\\s(?:on\\s+)?${MONTH_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, "i")))) {
    date = { y: m[3] ? +m[3] : np.y, m: monthIndex(m[1]) + 1, d: +m[2] };
    if (!m[3] && Date.UTC(date.y, date.m - 1, date.d) < Date.UTC(np.y, np.m - 1, np.d)) date.y++;
  }
  if (!date && !spec && (m = take(new RegExp(`\\s(?:on\\s+|next\\s+|this\\s+|coming\\s+)?${DAY_RE}\\b${BARE}`, "i")))) {
    weekday = dayIndex(m[1]);
    takeBare(m[2], m[3]);
  }

  // Time
  let time: { h: number; mi: number } | null = bare;
  if (time) {
    // Taken with the date word above.
  } else if ((m = take(/\s(?:at\s+|um\s+|@\s*)?(\d{1,2})(?::|\.)(\d{2})\s*(am|pm|uhr|h)?\b/i))) {
    time = { h: Number(m[1]), mi: Number(m[2]) };
    if (m[3]?.toLowerCase() === "pm" && time.h < 12) time.h += 12;
    if (m[3]?.toLowerCase() === "am" && time.h === 12) time.h = 0;
  } else if ((m = take(/\s(?:at\s+|um\s+|@\s*)?(\d{1,2})\s*(am|pm|uhr|h|o'?clock)\b/i))) {
    time = { h: Number(m[1]), mi: 0 };
    if (m[2].toLowerCase() === "pm" && time.h < 12) time.h += 12;
    if (m[2].toLowerCase() === "am" && time.h === 12) time.h = 0;
  } else if ((m = take(/\s(?:at|um)\s+(\d{1,2})\b(?!\s*(?:min|h|day|times))/i))) {
    time = { h: Number(m[1]), mi: 0 };
  } else if ((m = take(/\s(?:at\s+)?(noon|midday|midnight)\b/i))) {
    time = { h: /mid(?!day)/i.test(m[1]) ? 0 : 12, mi: 0 };
  } else if ((m = take(/\s(?:in\s+the\s+)?(morning|afternoon|evening)\b/i))) {
    time = { h: { morning: 9, afternoon: 15, evening: 18 }[m[1].toLowerCase()]!, mi: 0 };
  }
  if (time && (time.h > 23 || time.mi > 59)) time = null;
  // "tonight at 8" means 20:00.
  if (time && tonight && time.h < 12) time.h += 12;
  if (!time && impliedHour != null) time = { h: impliedHour, mi: 0 };

  if (!spec && !date && weekday == null && !time && relative == null) return null;

  // Title = what's left
  let title = s
    .replace(/\s+/g, " ")
    .replace(/^[\s,.:;-]*(?:(?:to|that|about|and|at|on|please)\s+)+/i, "")
    .replace(/(?:\s+(?:to|at|on|and|too|also|please|with|,))+[\s,.;:!-]*$/i, "")
    .replace(/[\s,.;:-]+$/, "")
    .trim();
  if (!title) title = "Reminder";
  title = title.charAt(0).toUpperCase() + title.slice(1);

  // Start instant
  const defH = opts.defaultHour ?? 9;
  let startAt: Date;
  if (relative != null) {
    startAt = new Date(Math.ceil((now.getTime() + relative * 60000) / 60000) * 60000);
  } else {
    const t = time ?? (spec?.kind === "custom" && window ? { h: window[0], mi: 0 } : spec?.kind === "custom" ? { h: np.h, mi: np.mi } : { h: defH, mi: 0 });
    const at = (d: { y: number; m: number; d: number }) => zonedToUtc(d.y, d.m, d.d, t.h, t.mi, tz);
    const today = { y: np.y, m: np.m, d: np.d };
    if (date) startAt = at(date);
    else if (weekday != null) {
      let delta = (weekday - np.wd + 7) % 7;
      if (delta === 0 && at(today).getTime() <= now.getTime()) delta = 7;
      startAt = at(addDays(np.y, np.m, np.d, delta));
    } else if ((spec?.kind === "weekly" || (spec?.kind === "custom" && spec.unit === "weeks")) && spec.days?.length) {
      let best: Date | null = null;
      for (let i = 0; i < 8 && !best; i++) {
        const d = addDays(np.y, np.m, np.d, i);
        const c = at(d);
        if (spec.days.includes(weekdayOf(d.y, d.m, d.d)) && c.getTime() > now.getTime()) best = c;
      }
      startAt = best!;
    } else if (spec?.kind === "weekdays") {
      let best: Date | null = null;
      for (let i = 0; i < 8 && !best; i++) {
        const d = addDays(np.y, np.m, np.d, i);
        const c = at(d);
        if (weekdayOf(d.y, d.m, d.d) < 5 && c.getTime() > now.getTime()) best = c;
      }
      startAt = best!;
    } else if (nth) {
      let best: Date | null = null;
      for (let i = 0; i < 400 && !best; i++) {
        const d = addDays(np.y, np.m, np.d, i);
        if (weekdayOf(d.y, d.m, d.d) !== nth.wd) continue;
        const n = Math.ceil(d.d / 7);
        const fromEnd = Math.ceil((daysInMonth(d.y, d.m) - d.d + 1) / 7);
        if ((nth.n > 0 && n === nth.n) || (nth.n < 0 && fromEnd === -nth.n)) {
          const c = at(d);
          if (c.getTime() > now.getTime()) best = c;
        }
      }
      startAt = best!;
    } else if (monthDay) {
      let y = np.y;
      let mo = np.m;
      let c = at({ y, m: mo, d: Math.min(monthDay, daysInMonth(y, mo)) });
      for (let i = 0; i < 24 && (c.getTime() <= now.getTime() || monthDay > daysInMonth(y, mo)); i++) {
        mo++;
        if (mo > 12) {
          mo = 1;
          y++;
        }
        c = at({ y, m: mo, d: Math.min(monthDay, daysInMonth(y, mo)) });
      }
      startAt = c;
    } else if (spec?.kind === "custom" && (spec.unit === "hours" || spec.unit === "minutes")) {
      startAt = at(today);
    } else {
      startAt = at(today);
      if (startAt.getTime() <= now.getTime()) startAt = at(addDays(np.y, np.m, np.d, 1));
    }
  }

  let rrule = spec ? specToRRule(spec, startAt, tz) : null;
  if (rrule && nth) rrule = rrule.replace(/BYDAY=[^;]+/, `BYDAY=${nth.n}${["MO", "TU", "WE", "TH", "FR", "SA", "SU"][nth.wd]}`);
  // A rule whose window starts in the past: move DTSTART to the first upcoming occurrence.
  if (rrule && startAt.getTime() <= now.getTime()) {
    const next = nextOccurrence(rrule, startAt, tz, now);
    if (next) startAt = next.at;
  }

  return {
    title,
    startAt,
    rrule,
    alerts: [...alerts].sort((a, b) => a - b),
    channels: channels.size ? [...channels] : undefined,
    chip: ruleChip(rrule, startAt, tz),
  };
}
