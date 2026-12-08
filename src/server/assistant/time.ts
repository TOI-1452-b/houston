// Time-zone helpers (profile.timezone). Pure, unit tested.
export const DEFAULT_TZ = "Europe/Berlin";

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Offset of `tz` from UTC at `date`, in ms (positive east of UTC). */
export function tzOffsetMs(tz: string, date: Date): number {
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  const n = (t: string) => Number(p.find((x) => x.type === t)?.value);
  const asUtc = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** YYYY-MM-DD of `date` in `tz`. */
export function zonedDateKey(tz: string, date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

/** UTC instant of local midnight (start of the day containing `date`) in `tz`, shifted by `addDays`. */
export function zonedDayStart(tz: string, date = new Date(), addDays = 0): Date {
  const [y, m, d] = zonedDateKey(tz, date).split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d + addDays);
  const off = tzOffsetMs(tz, new Date(guess));
  const first = guess - off;
  // Re-check around DST switches.
  return new Date(guess - tzOffsetMs(tz, new Date(first)));
}

export function zonedHour(tz: string, date = new Date()): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "2-digit", hourCycle: "h23" }).format(date));
}

export function greetingFor(hour: number, lang: "en" | "de" = "en"): string {
  if (lang === "de") return hour < 11 ? "Guten Morgen" : hour < 18 ? "Guten Tag" : "Guten Abend";
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

export function formatTime(tz: string, date: Date, lang: "en" | "de" = "en"): string {
  return new Intl.DateTimeFormat(lang === "de" ? "de-DE" : "en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(date);
}

export function formatDay(tz: string, date: Date, lang: "en" | "de" = "en"): string {
  return new Intl.DateTimeFormat(lang === "de" ? "de-DE" : "en-GB", {
    timeZone: tz,
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(date);
}
