// Owned by milestone "8 · Calendar". Replace the placeholder with the real tile.
import type { WidgetDef } from "./types";
import { PlaceholderTile } from "./placeholder";

export const calendarWidget: WidgetDef = {
  id: "calendar",
  module: "calendar",
  title: "Calendar",
  description: "Calendar at a glance.",
  sizes: ["S", "M", "L", "XL"],
  component: (p) => <PlaceholderTile title="Calendar" href="/calendar" {...p} />,
};
