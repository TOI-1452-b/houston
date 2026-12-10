import type { ViewMode } from "./types";

/** Calendar URL; in the browser it keeps the "Show" menu's hidden kinds (`?hide=`). */
export const calendarHref = (view: ViewMode, date: string, extra: Record<string, string> = {}) => {
  const hide = typeof window === "undefined" ? null : new URL(window.location.href).searchParams.get("hide");
  const q = new URLSearchParams({ view, date, ...(hide ? { hide } : {}), ...extra });
  return `/calendar?${q.toString()}`;
};

/** Move a YYYY-MM-DD by one view step. Pure date math (no zone needed). */
export function shiftDate(view: ViewMode, date: string, dir: 1 | -1) {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  if (view === "day") t.setUTCDate(t.getUTCDate() + dir);
  else if (view === "week") t.setUTCDate(t.getUTCDate() + 7 * dir);
  else t.setUTCMonth(t.getUTCMonth() + dir, 1);
  return t.toISOString().slice(0, 10);
}
