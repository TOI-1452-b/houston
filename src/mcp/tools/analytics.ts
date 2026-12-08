// Owned by milestone "2 · Overview (L1)".
// - analyticsTools: the "Last 7 days" module, listed only while its widget is on the dashboard.
// - dashboardTools: layout tools (VITA-132). Always on: they are registered with the core tools,
//   otherwise removing widgets could lock Claude out of adding them back.
import { z } from "zod";
import type { ToolDef } from "../types";
import { getOverviewNumbers } from "@/server/overview";
import { getActiveModules } from "@/server/dashboard";
import {
  LayoutError,
  addWidget,
  getDashboard,
  moveWidget,
  removalMessage,
  removeWidget,
  resetDashboard,
  resizeWidget,
  widgetInfo,
  otherDeviceWith,
} from "@/server/dashboard-ops";
import { widgetList } from "@/widgets/registry";

export const analyticsTools: ToolDef[] = [
  {
    name: "get_last_7_days",
    description: "Tasks done and pages read per day over the last 7 days (oldest first).",
    input: {},
    readOnly: true,
    handler: async () => ({ data: (await getOverviewNumbers()).last7, link: "/" }),
  },
];

/** Keeps per-tool input inference while storing tools as plain ToolDef. */
const tool = <S extends z.ZodRawShape>(t: ToolDef<S>) => t as unknown as ToolDef;

const size = z.enum(["S", "M", "L", "XL"]);
const device = z.enum(["desktop", "phone", "both"]);
const widgetId = z.string().describe(`Widget id: ${widgetList().map((w) => w.id).join(", ")}. One widget per module.`);

async function snapshot() {
  const [d, active] = await Promise.all([getDashboard(), getActiveModules()]);
  const fmt = (l: { widget: string; size: string; cols: number; rows: number }[]) =>
    l.map((e, i) => ({ position: i, widget: e.widget, title: widgetInfo(e.widget)?.title, size: e.size, cols: e.cols, rows: e.rows }));
  return { desktop: fmt(d.desktop), phone: fmt(d.phone), activeModules: [...active] };
}

/** Runs a layout change and turns layout errors into a readable tool error. */
async function run(fn: () => Promise<unknown>, extra?: Record<string, unknown>) {
  try {
    const notes = await fn();
    return { data: { ok: true, ...(Array.isArray(notes) && notes.length ? { notes } : {}), ...extra, layout: await snapshot() }, link: "/" };
  } catch (e) {
    if (e instanceof LayoutError) return { error: e.message };
    throw e;
  }
}

export const dashboardTools: ToolDef[] = [
  tool({
    name: "get_dashboard_layout",
    description:
      "Get the overview layout for desktop and phone (order, size, columns) and which modules are active. A module is only active while its widget is on the dashboard. Also lists widgets that can be added.",
    input: {},
    readOnly: true,
    handler: async () => {
      const layout = await snapshot();
      const placed = new Set([...layout.desktop, ...layout.phone].map((e) => e.widget));
      return {
        data: {
          ...layout,
          available: widgetList().filter((w) => !placed.has(w.id)).map((w) => {
            const i = widgetInfo(w.id)!;
            return { widget: i.id, title: i.title, sizes: i.sizes, switchesOn: i.switchesOn, needs: i.needs };
          }),
          sizes: "S = 3 cols, M = 4, L = 6, XL = 8 of 12; phone is always full width",
        },
        link: "/",
      };
    },
  }),
  tool({
    name: "add_widget",
    description:
      "Add a widget to the dashboard. This switches its module on (page, ⌘K, MCP tools, background jobs). Place it with `after` or `before` another widget id, or `index`. Example: add mail in size L after calendar.",
    input: {
      widget: widgetId,
      size: size.optional().describe("Defaults to the widget's default size."),
      after: z.string().optional(),
      before: z.string().optional(),
      index: z.number().int().min(0).optional(),
      device: device.optional().describe("Default both."),
    },
    handler: async (a) => {
      const info = widgetInfo(a.widget);
      return run(() => addWidget(a), {
        switchedOn: info && !info.alwaysOn && info.module !== "analytics" ? info.switchesOn : undefined,
        page: info?.page ?? undefined,
      });
    },
  }),
  tool({
    name: "remove_widget",
    description:
      "Remove a widget from the dashboard. If it is then on neither layout, its module turns off (page hidden, sync stops, its MCP tools disappear). Data is never deleted. Call without confirm first to get the explanation, ask the user, then call again with confirm: true.",
    input: {
      widget: widgetId,
      device: device.optional().describe("Default both."),
      confirm: z.boolean().optional().describe("Must be true to remove."),
    },
    handler: async (a) => {
      const d = a.device ?? "both";
      const stillOn = d === "both" ? null : await otherDeviceWith(a.widget, d);
      const explanation = removalMessage(a.widget, stillOn);
      if (a.confirm !== true)
        return { error: `Not removed yet. ${explanation} Ask the user, then call again with confirm: true.` };
      return run(() => removeWidget(a.widget, d), { explanation });
    },
  }),
  tool({
    name: "resize_widget",
    description: "Change a widget's size (S, M, L, XL; only sizes the widget supports) and optionally its height in rows (1 or 2).",
    input: {
      widget: widgetId,
      size,
      rows: z.number().int().min(1).max(2).optional(),
      device: device.optional().describe("Default desktop."),
    },
    handler: async (a) => run(() => resizeWidget(a.widget, a.size, a.device ?? "desktop", a.rows)),
  }),
  tool({
    name: "move_widget",
    description: "Move a widget to a new position: `index` (0 = first), or `after` / `before` another widget id.",
    input: {
      widget: widgetId,
      index: z.number().int().min(0).optional(),
      after: z.string().optional(),
      before: z.string().optional(),
      device: device.optional().describe("Default desktop."),
    },
    handler: async (a) => {
      if (a.index === undefined && !a.after && !a.before) return { error: "Give index, after or before." };
      return run(() => moveWidget(a.widget, { index: a.index, after: a.after, before: a.before }, a.device ?? "desktop"));
    },
  }),
  tool({
    name: "reset_dashboard",
    description:
      "Restore the default layout from the first start (all widgets, so all modules on). Needs confirm: true. No data is deleted.",
    input: {
      device: z.enum(["desktop", "phone"]).optional().describe("Default both."),
      confirm: z.boolean().optional().describe("Must be true to reset."),
    },
    handler: async (a) => {
      if (a.confirm !== true)
        return {
          error: `Not reset yet. This replaces the ${a.device ?? "desktop and phone"} layout with the default one. Ask the user, then call again with confirm: true.`,
        };
      return run(() => resetDashboard(a.device));
    },
  }),
];
