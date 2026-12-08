// Owned by milestone "10 · Notes". ⌘K search results for Notes (title, text, checklist items, table cells, #tags).
import type { SearchProvider } from "./types";
import { listNotes } from "@/server/notes/service";

export const notesSearch: SearchProvider = {
  module: "notes",
  async search(q) {
    const rows = await listNotes({ q, limit: 8 });
    return rows.map((n) => ({
      id: `note-${n.id}`,
      title: n.title,
      subtitle: n.locked ? "Locked" : n.snippet,
      href: `/notes/${n.id}`,
      group: "Notes",
    }));
  },
};
