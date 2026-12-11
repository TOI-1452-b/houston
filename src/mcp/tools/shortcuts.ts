// Always-on: the keyboard shortcuts of the dashboard (docs/shortcuts.md). Read only; the user
// changes them in the ⌘K launcher or Settings › Shortcuts.
import type { ToolDef } from "../types";
import { listShortcuts } from "@/server/shortcuts/service";
import { settingsHref } from "@/lib/settings-sections";

export const shortcutsTools: ToolDef[] = [
  {
    name: "list_shortcuts",
    description:
      "List the dashboard's keyboard shortcuts: every action with its current keys (\"shift+m n\" = Shift+M, then N; mod = ⌘/Ctrl), the default, and whether the user changed it. keys null = turned off.",
    input: {},
    readOnly: true,
    handler: async () => ({ data: await listShortcuts(), link: settingsHref("shortcuts") }),
  },
];
