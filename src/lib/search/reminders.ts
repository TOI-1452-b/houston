// Owned by milestone "11 · Reminders". ⌘K search results for Reminders.
import { listReminders } from "@/server/reminders/service";
import type { SearchProvider } from "./types";

export const remindersSearch: SearchProvider = {
  module: "reminders",
  async search(q) {
    const list = await listReminders({ q, status: "all", limit: 8 });
    return list.map((r) => ({
      id: `reminder-${r.id}`,
      title: r.title,
      subtitle: `${r.group === "done" ? "Done" : r.whenText} · ${r.repeatText}`,
      href: `/reminders/${r.id}`,
      group: "Reminders",
    }));
  },
};
