// Owned by milestone "11 · Reminders". Replace the placeholder with the real tile.
import type { WidgetDef } from "./types";
import { PlaceholderTile } from "./placeholder";

export const remindersWidget: WidgetDef = {
  id: "reminders",
  module: "reminders",
  title: "Reminders",
  description: "Reminders at a glance.",
  sizes: ["S", "M", "L"],
  component: (p) => <PlaceholderTile title="Reminders" href="/reminders" {...p} />,
};
