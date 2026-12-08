// Owned by milestone "2 · Overview (L1)". Replace the placeholder with the real tile.
import type { WidgetDef } from "./types";
import { PlaceholderTile } from "./placeholder";

export const analyticsWidget: WidgetDef = {
  id: "analytics",
  module: "analytics",
  title: "Last 7 days",
  description: "Last 7 days at a glance.",
  sizes: ["M", "L", "XL"],
  component: (p) => <PlaceholderTile title="Last 7 days" href={null} {...p} />,
};
