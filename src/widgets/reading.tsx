// Owned by milestone "5 · Reading". Replace the placeholder with the real tile.
import type { WidgetDef } from "./types";
import { PlaceholderTile } from "./placeholder";

export const readingWidget: WidgetDef = {
  id: "reading",
  module: "reading",
  title: "Reading",
  description: "Reading at a glance.",
  sizes: ["S", "M"],
  component: (p) => <PlaceholderTile title="Reading" href="/reading" {...p} />,
};
