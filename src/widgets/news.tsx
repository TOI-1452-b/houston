// Owned by milestone "3 · News & urgent". Replace the placeholder with the real tile.
import type { WidgetDef } from "./types";
import { PlaceholderTile } from "./placeholder";

export const newsWidget: WidgetDef = {
  id: "news",
  module: "news",
  title: "News & urgent",
  description: "News & urgent at a glance.",
  sizes: ["M", "L", "XL"],
  component: (p) => <PlaceholderTile title="News & urgent" href="/news" {...p} />,
};
