// Owned by milestone "9 · Mail". Replace the placeholder with the real tile.
import type { WidgetDef } from "./types";
import { PlaceholderTile } from "./placeholder";

export const mailWidget: WidgetDef = {
  id: "mail",
  module: "mail",
  title: "Mail",
  description: "Mail at a glance.",
  sizes: ["S", "M", "L"],
  component: (p) => <PlaceholderTile title="Mail" href="/mail" {...p} />,
};
