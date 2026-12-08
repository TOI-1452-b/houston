// Always-on tools. The Overview milestone adds dashboard layout tools here or in analytics.ts.
import { getActiveModules } from "@/server/dashboard";
import { MODULES } from "@/lib/modules";
import type { ToolDef } from "../types";
import { dashboardTools } from "./analytics";

export const coreTools: ToolDef[] = [
  {
    name: "list_modules",
    description: "List dashboard modules and whether each is active (its widget is on the dashboard).",
    input: {},
    readOnly: true,
    handler: async () => {
      const active = await getActiveModules();
      return {
        data: MODULES.map((m) => ({ id: m.id, label: m.label, active: active.has(m.id), page: m.href })),
      };
    },
  },
  // Dashboard layout tools (VITA-132), always on. Defined in ./analytics.ts.
  ...dashboardTools,
];
