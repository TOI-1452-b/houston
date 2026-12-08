// Owned by milestone "10 · Notes" (VITA-133). Design: Quick note tile in docs/design/project/Main.dc.html.
// S: quick note (3 checklist lines + jot input). M: quick note + 3 latest notes. L: one pinned note, editable.
import type { WidgetDef } from "./types";
import { checklistItems } from "@/server/notes/doc";
import { getQuickNote, getWidgetPinned, recentNotes } from "@/server/notes/service";
import { PinnedNoteTile, QuickNoteTile } from "@/components/notes/QuickNote";

export const notesWidget: WidgetDef = {
  id: "notes",
  module: "notes",
  title: "Notes",
  description: "Quick note with a checklist; larger sizes add recent notes or one pinned note to edit in place.",
  sizes: ["S", "M", "L"],
  component: async ({ size }) => {
    if (size === "L" || size === "XL") return <PinnedNoteTile note={await getWidgetPinned()} />;
    const q = await getQuickNote();
    const initial = { id: q.id, updatedAt: q.updatedAt, locked: q.locked, items: q.locked ? [] : checklistItems(q.doc) };
    if (size === "M") return <QuickNoteTile initial={initial} recent={await recentNotes(3)} lines={3} />;
    return <QuickNoteTile initial={initial} lines={3} />;
  },
};
