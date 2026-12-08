// Owned by milestone "8 · Calendar". ⌘K search results for Calendar ("calendar: notary" also works).
import type { SearchProvider } from "./types";
import { searchEvents } from "@/server/calendar/events";
import { getUserTz } from "@/server/calendar/config";
import { hhmm } from "@/server/calendar/time";

export const calendarSearch: SearchProvider = {
  module: "calendar",
  async search(q) {
    const text = q.replace(/^\s*(calendar|cal|event)s?\s*:\s*/i, "");
    if (text.trim().length < 2) return [];
    const [rows, tz] = await Promise.all([searchEvents(text, 6), getUserTz()]);
    return rows.map((r) => ({
      id: `event-${r.id}`,
      title: r.title,
      subtitle: `${r.date} · ${hhmm(r.startsAt, tz)}${r.rrule ? " · repeats" : ""}`,
      href: `/calendar?date=${r.date}&event=${r.id}`,
      group: "Events",
    }));
  },
};
