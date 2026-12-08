// Owned by milestone "4 · Projects & tasks". Replace the placeholder with the real tile.
import type { WidgetDef } from "./types";
import { PlaceholderTile } from "./placeholder";

export const projectsWidget: WidgetDef = {
  id: "projects",
  module: "projects",
  title: "Projects & tasks",
  description: "Projects & tasks at a glance.",
  sizes: ["S", "M", "L"],
  component: (p) => <PlaceholderTile title="Projects & tasks" href="/projects" {...p} />,
};
