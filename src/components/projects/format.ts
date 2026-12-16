// Display helpers shared by the Projects pages, widget and panels (client-safe).
import { dayInTz, type DueInfo, type Priority, type ProjectStatus } from "@/server/projects/rules";

/** Text tone of a priority icon: high needs you (amber), the rest stay quiet. */
export const PRIORITY_TONE: Record<Priority, string> = { high: "text-accent-text", medium: "text-text-soft", low: "text-faint" };
export const PRIORITY_LABEL: Record<Priority, string> = { high: "High", medium: "Medium", low: "Low" };

export function statusTone(s: ProjectStatus): string {
  return s === "at_risk" ? "text-accent-text" : s === "building" || s === "daily" ? "text-ok" : "text-muted";
}

/** Routines ("daily" projects) are listed apart and have no progress (VITA-145). */
export const isRoutine = (s: ProjectStatus) => s === "daily";

/**
 * ux-rules 3.8: one view never mixes "19.12." with "09.01.2027". True when any of the dates shown
 * together falls outside the current year: then the whole view prints the year.
 */
export function viewNeedsYear(dates: (string | Date | null | undefined)[], now: Date, tz: string): boolean {
  const year = dayInTz(now, tz).slice(0, 4);
  return dates.some((d) => {
    if (!d) return false;
    const day = typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : dayInTz(new Date(d), tz);
    return day.slice(0, 4) !== year;
  });
}

type DateFmt = (d: Date | string | null | undefined, opts?: { time?: boolean }) => string;

/**
 * Text of the due chip on a board card (VITA-145): dates through the shared formatter
 * (Settings › Date format, year only outside the current year), words in sentence case.
 */
export function dueChipText(
  due: DueInfo,
  t: { dueAt: string | null; dueHasTime: boolean; completedAt: string | null },
  fmt: DateFmt,
  fmtTime: (d: string) => string,
): string {
  switch (due.kind) {
    case "done":
      // A bare "Done" would only repeat the column it sits in.
      return t.completedAt ? `Done ${fmt(t.completedAt)}` : "";
    case "overdue": {
      const h = due.hours ?? 0;
      if (t.dueHasTime && h < 48) return `Overdue ${h} h`;
      const d = Math.floor(h / 24);
      return `Overdue ${d} ${d === 1 ? "day" : "days"}`;
    }
    case "today":
      return t.dueHasTime && t.dueAt ? `Today ${fmtTime(t.dueAt)}` : "Today";
    case "future":
      return t.dueAt ? fmt(t.dueAt) : "";
    default:
      return "";
  }
}

/** Minutes -> "6 h", "1 h 30 min", "45 min". */
export function fmtEstimate(min: number | null | undefined): string {
  if (min == null) return "";
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** "6h", "6 h", "1.5h", "90m", "90 min", "1h 30m", "1h30", "90" (minutes) -> minutes. Throws on text it can't read (PROJ-9). */
export function parseEstimate(s: string): number | null {
  const v = s.trim().toLowerCase();
  if (!v) return null;
  if (/^\d+$/.test(v)) return Number(v);
  const unit = /(\d+(?:[.,]\d+)?)\s*(hours?|hrs?|h|std|minutes?|mins?|m|days?|d)(?![a-z])|(\d+)$/y;
  let total = 0;
  let afterHours = false;
  let i = 0;
  while (i < v.length) {
    while (v[i] === " ") i++;
    if (i >= v.length) break;
    unit.lastIndex = i;
    const m = unit.exec(v);
    if (!m) throw new Error('Estimate like "6 h", "90 min" or "1h 30"');
    i = unit.lastIndex;
    if (m[3] !== undefined) {
      // A bare number after hours means minutes ("1h30").
      if (!afterHours) throw new Error('Estimate like "6 h", "90 min" or "1h 30"');
      total += Number(m[3]);
      afterHours = false;
      continue;
    }
    const n = Number(m[1].replace(",", "."));
    const u = m[2];
    afterHours = u.startsWith("h") || u === "std";
    total += afterHours ? n * 60 : u.startsWith("d") ? n * 480 : n;
  }
  return Math.round(total);
}
