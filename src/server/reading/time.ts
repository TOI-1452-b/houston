// Dates for streaks, sessions and goals are calendar days in the owner's time zone
// (`profile.timezone`, default Europe/Berlin as in VITA-101; VITA-112: changing the time zone
// changes streaks and "today"). Call `syncTz()` in async entry points; the date helpers stay sync.
export const TZ = "Europe/Berlin";

let zone = TZ;
let loadedAt = 0;
const fmts = new Map<string, Intl.DateTimeFormat>();

function dayFmt(tz: string) {
  let f = fmts.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
    fmts.set(tz, f);
  }
  return f;
}

/** The time zone the reading dates use right now. */
export function readingTz() {
  return zone;
}

/** Loads `profile.timezone` (cached for a few seconds). Never throws. */
export async function syncTz(force = false): Promise<string> {
  if (!force && Date.now() - loadedAt < 5_000) return zone;
  loadedAt = Date.now();
  try {
    const { getSetting } = await import("@/lib/settings");
    const tz = await getSetting<string>("profile.timezone", TZ);
    dayFmt(tz); // throws RangeError for an invalid zone
    zone = tz;
  } catch {
    zone = TZ;
  }
  return zone;
}

/** YYYY-MM-DD of `d` in the reading time zone (Europe/Berlin unless the profile says otherwise). */
export function berlinDate(d: Date = new Date(), tz: string = zone): string {
  return dayFmt(tz).format(d);
}

/** Adds days to a YYYY-MM-DD string (calendar arithmetic, no time zone involved). */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

/** Whole days from a to b (b - a) for YYYY-MM-DD strings. */
export function daysBetween(a: string, b: string): number {
  const pa = a.split("-").map(Number);
  const pb = b.split("-").map(Number);
  return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86_400_000);
}

/** hh:mm in the reading time zone. */
export function berlinTime(d: Date, tz: string = zone): string {
  return new Intl.DateTimeFormat("de-DE", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(d);
}
