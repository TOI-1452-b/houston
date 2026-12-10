// Display helpers shared by page, tile and client components (no server imports).
import { hhmm, parseYmd, ymd, zonedParts, zonedToUtc } from "@/server/calendar/time";

export function formatDuration(min: number) {
  if (min <= 0) return "0 h";
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${String(m).padStart(2, "0")}` : `${h} h`;
}

const WD = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function formatNextFree(iso: string | null, tz: string, now = new Date()) {
  if (!iso) return "None this week";
  const d = new Date(iso);
  const today = ymd(now, tz);
  const day = ymd(d, tz);
  const tomorrow = ymd(new Date(now.getTime() + 86400000), tz);
  const label = day === today ? "Today" : day === tomorrow ? "Tomorrow" : WD[zonedParts(d, tz).weekday];
  return `${label} ${hhmm(d, tz)}`;
}

export function formatRange(startIso: string, endIso: string, tz: string, allDay: boolean) {
  const s = new Date(startIso);
  const e = new Date(endIso);
  if (allDay) {
    const days = Math.round((e.getTime() - s.getTime()) / 86400000);
    const d = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(s);
    return days > 1 ? `${d} · ${days} days` : `${d} · all day`;
  }
  return `${hhmm(s, tz)}–${hhmm(e, tz)}`;
}

export function formatDayLong(iso: string, tz: string) {
  return new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: tz }).format(new Date(iso));
}

export function relativeIn(iso: string, now = new Date()) {
  const min = Math.round((Date.parse(iso) - now.getTime()) / 60000);
  if (min <= 0) return "now";
  if (min < 60) return `in ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `in ${h} h${min % 60 ? ` ${min % 60} min` : ""}`;
  return `in ${Math.round(h / 24)} d`;
}

export function syncFreshness(lastSyncAt: string | null, now = new Date()) {
  if (!lastSyncAt) return "not synced yet";
  const min = Math.round((now.getTime() - Date.parse(lastSyncAt)) / 60000);
  if (min < 1) return "synced just now";
  if (min < 60) return `synced ${min} min ago`;
  const h = Math.round(min / 60);
  return h < 48 ? `synced ${h} h ago` : `synced ${Math.round(h / 24)} d ago`;
}

/** "2026-12-08" + minutes → instant in tz. */
export function dayMinuteToIso(day: string, minute: number, tz: string) {
  const d = parseYmd(day, tz)!;
  const p = zonedParts(d, tz);
  return zonedToUtc(p.y, p.m, p.d, Math.floor(minute / 60), minute % 60, 0, tz).toISOString();
}

/** Value for <input type="datetime-local"> in tz. */
export function toLocalInput(iso: string, tz: string) {
  const p = zonedParts(new Date(iso), tz);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${p.y}-${pad(p.m)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`;
}

export function fromLocalInput(v: string, tz: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(v);
  if (!m) return null;
  return zonedToUtc(+m[1], +m[2], +m[3], +m[4], +m[5], 0, tz).toISOString();
}

/** Translucent tint of a calendar color for event blocks. */
export function tint(hex: string, alpha = 0.22) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

/**
 * Name of a calendar inside its account: Google names the main calendar after the account's
 * address, which repeated the address shown in the account line right above it.
 */
export function calendarName(c: { name: string; alias: string | null; accountName: string | null; accountLabel: string }) {
  if (c.alias) return c.alias;
  const n = c.name.trim().toLowerCase();
  if (n.includes("@") && (n === c.accountName?.trim().toLowerCase() || n === c.accountLabel.trim().toLowerCase()))
    return "Main calendar";
  return c.name;
}

/** "Google · Main calendar": a calendar named outside its account (selects, rules). */
export function calendarLabel(c: Parameters<typeof calendarName>[0] & { providerLabel: string }) {
  return `${c.providerLabel} · ${calendarName(c)}`;
}
