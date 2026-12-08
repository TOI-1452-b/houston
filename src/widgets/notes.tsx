// Owned by milestone "10 · Notes". Replace the placeholder with the real tile.
import type { WidgetDef } from "./types";
import { PlaceholderTile } from "./placeholder";

export const notesWidget: WidgetDef = {
  id: "notes",
  module: "notes",
  title: "Notes",
  description: "Notes at a glance.",
  sizes: ["S", "M", "L"],
  component: (p) => <PlaceholderTile title="Notes" href="/notes" {...p} />,
};
