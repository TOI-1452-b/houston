// Display helpers shared by the Projects pages, widget and panels (client-safe).
import type { DateFormat, Priority, ProjectStatus } from "@/server/projects/rules";

export const PRIORITY_COLOR: Record<Priority, string> = { high: "#F08A6E", medium: "#E0B567", low: "#6E6D68" };
export const PRIORITY_LABEL: Record<Priority, string> = { high: "High", medium: "Medium", low: "Low" };

export function statusTone(s: ProjectStatus): string {
  return s === "at_risk" ? "text-accent" : s === "building" || s === "daily" ? "text-ok" : "text-muted";
}

/** Day without year in the user's format: "08.12." / "12-08" / "12/08". */
export function fmtShort(day: string | null | undefined, fmt: DateFormat): string {
  if (!day) return "";
  const [, m, d] = day.split("-");
  if (fmt === "YYYY-MM-DD") return `${m}-${d}`;
  if (fmt === "MM/DD/YYYY") return `${m}/${d}`;
  return `${d}.${m}.`;
}

/** Minutes -> "6 h", "1 h 30 min", "45 min". */
export function fmtEstimate(min: number | null | undefined): string {
  if (min == null) return "";
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** "6h", "6 h", "1.5h", "90m", "90 min", "1h 30m", "90" (minutes) -> minutes. */
export function parseEstimate(s: string): number | null {
  const v = s.trim().toLowerCase();
  if (!v) return null;
  if (/^\d+$/.test(v)) return Number(v);
  let total = 0;
  let matched = false;
  for (const m of v.matchAll(/(\d+(?:[.,]\d+)?)\s*(h|std|hours?|m|min|minutes?|d|days?)/g)) {
    matched = true;
    const n = Number(m[1].replace(",", "."));
    total += m[2].startsWith("h") || m[2] === "std" ? n * 60 : m[2].startsWith("d") ? n * 480 : n;
  }
  if (!matched) throw new Error('Estimate like "6 h", "90 min" or "1h 30m"');
  return Math.round(total);
}
