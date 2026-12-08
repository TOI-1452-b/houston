// Owned by milestone "6 · Assistant & MCP". Replace the placeholder with the real tile.
import type { WidgetDef } from "./types";
import { PlaceholderTile } from "./placeholder";

export const assistantWidget: WidgetDef = {
  id: "assistant",
  module: "assistant",
  title: "Assistant",
  description: "Assistant at a glance.",
  sizes: ["S", "M"],
  component: (p) => <PlaceholderTile title="Assistant" href="/assistant" {...p} />,
};
