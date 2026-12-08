// Shared date helper (VITA-140, ux-rules 3.8). Client- and server-safe: no DB access here.
// Read the prefs on the server with `getDatePrefs()` (src/lib/date-prefs.ts); client components
// get them from `useFormatDate()` (src/components/ui/date.tsx), which Shell provides.

export const DATE_FORMATS = ["DD.MM.YYYY", "YYYY-MM-DD", "MM/DD/YYYY", "D MMM YYYY"] as const;
export type DateFormatPref = (typeof DATE_FORMATS)[number];

export type DatePrefs = { dateFormat: DateFormatPref; timeZone: string; language?: string };

export const DEFAULT_DATE_PREFS: DatePrefs = { dateFormat: "DD.MM.YYYY", timeZone: "Europe/Berlin", language: "en" };

export type FormatDateOptions = {
  /** Add the time ("14:05", or "2:05 PM" for MM/DD/YYYY). */
  time?: boolean;
  /** Prefix a short weekday ("Tue 08.12."). */
  weekday?: boolean;
  /** "always" shows the year even in the current year (e.g. inside one view that spans years). */
  year?: "auto" | "always";
  /** Reference "now" (tests, or one fixed instant for a whole render). */
  now?: Date;
};

type Parts = { y: string; m: string; d: string; mon: string; wd: string; time: string };

function partsOf(at: Date, prefs: DatePrefs): Parts {
  const lang = prefs.language || "en";
  const us = prefs.dateFormat === "MM/DD/YYYY";
  const get = (opts: Intl.DateTimeFormatOptions, type: Intl.DateTimeFormatPartTypes) =>
    new Intl.DateTimeFormat(lang, { timeZone: prefs.timeZone, ...opts }).formatToParts(at).find((p) => p.type === type)
      ?.value ?? "";
  const num = new Intl.DateTimeFormat("en-GB", {
    timeZone: prefs.timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at);
  const pick = (t: Intl.DateTimeFormatPartTypes) => num.find((p) => p.type === t)?.value ?? "";
  const time = new Intl.DateTimeFormat(us ? "en-US" : "en-GB", {
    timeZone: prefs.timeZone,
    hour: us ? "numeric" : "2-digit",
    minute: "2-digit",
    hourCycle: us ? "h12" : "h23",
  }).format(at);
  return {
    y: pick("year"),
    m: pick("month"),
    d: pick("day"),
    mon: get({ month: "short" }, "month"),
    wd: get({ weekday: "short" }, "weekday"),
    time,
  };
}

/** Plain "YYYY-MM-DD" day strings are calendar days, not instants: keep them on that day. */
function toDate(input: Date | string | number): { at: Date; dayOnly: boolean } {
  if (typeof input === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input))
    return { at: new Date(`${input}T12:00:00Z`), dayOnly: true };
  return { at: input instanceof Date ? input : new Date(input), dayOnly: false };
}

/**
 * Formats a date in the user's Settings › Date format and time zone.
 * The year is shown only outside the current year (ux-rules 3.8), so one view never mixes
 * "06.12." with "06.12.2026" for dates of the same year.
 */
export function formatDate(
  input: Date | string | number | null | undefined,
  prefs: DatePrefs = DEFAULT_DATE_PREFS,
  opts: FormatDateOptions = {},
): string {
  if (input == null || input === "") return "";
  const { at, dayOnly } = toDate(input);
  if (Number.isNaN(at.getTime())) return "";
  const p = partsOf(at, dayOnly ? { ...prefs, timeZone: "UTC" } : prefs);
  const nowYear = partsOf(opts.now ?? new Date(), prefs).y;
  const withYear = opts.year === "always" || p.y !== nowYear;
  let day: string;
  switch (prefs.dateFormat) {
    case "YYYY-MM-DD":
      day = withYear ? `${p.y}-${p.m}-${p.d}` : `${p.m}-${p.d}`;
      break;
    case "MM/DD/YYYY":
      day = withYear ? `${p.m}/${p.d}/${p.y}` : `${p.m}/${p.d}`;
      break;
    case "D MMM YYYY":
      day = withYear ? `${Number(p.d)} ${p.mon} ${p.y}` : `${Number(p.d)} ${p.mon}`;
      break;
    default:
      day = withYear ? `${p.d}.${p.m}.${p.y}` : `${p.d}.${p.m}.`;
  }
  if (opts.weekday) day = `${p.wd} ${day}`;
  if (opts.time && !dayOnly) day = `${day} ${p.time}`;
  return day;
}

/** Time only ("14:05" / "2:05 PM") in the user's time zone. */
export function formatTime(
  input: Date | string | number | null | undefined,
  prefs: DatePrefs = DEFAULT_DATE_PREFS,
): string {
  if (input == null || input === "") return "";
  const at = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(at.getTime())) return "";
  return partsOf(at, prefs).time;
}

export function isDateFormat(v: unknown): v is DateFormatPref {
  return typeof v === "string" && (DATE_FORMATS as readonly string[]).includes(v);
}
