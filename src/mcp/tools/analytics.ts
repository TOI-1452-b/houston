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
  sizeOn,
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
const widgetId = z.string().describe(
  `Widget id: ${widgetList()
    .map((w) => w.id)
    .join(", ")}. One widget per module.`,
);

async function snapshot() {
  const [d, active] = await Promise.all([getDashboard(), getActiveModules()]);
  const fmt = (device: "desktop" | "phone") =>
    [...d[device]]
      .sort((a, b) => a.y - b.y || a.x - b.x)
      .map((e, i) => ({
        position: i,
        widget: e.widget,
        title: widgetInfo(e.widget)?.title,
        ...(device === "desktop" ? { x: e.x, y: e.y, w: e.w, h: e.h } : {}),
        size: sizeOn(d.desktop, device, e),
      }));
  return { desktop: fmt("desktop"), phone: fmt("phone"), activeModules: [...active] };
}

/** Runs a layout change and turns layout errors into a readable tool error. */
async function run(fn: () => Promise<unknown>, extra?: Record<string, unknown>) {
  try {
    const notes = await fn();
    return {
      data: {
        ok: true,
        ...(Array.isArray(notes) && notes.length ? { notes } : {}),
        ...extra,
        layout: await snapshot(),
      },
      link: "/",
    };
  } catch (e) {
    if (e instanceof LayoutError) return { error: e.message };
    throw e;
  }
}

export const dashboardTools: ToolDef[] = [
  tool({
    name: "get_dashboard_layout",
    description:
      "Get the overview layout and which modules are active. Desktop tiles are rectangles on a 12-column grid (x, y, w, h in cells; one row is 48 px + 16 px gap); phone tiles are one full-width column in order. `size` is what the widget shows, derived from its area. A module is only active while its widget is on the dashboard. Also lists widgets that can be added.",
    input: {},
    readOnly: true,
    handler: async () => {
      const layout = await snapshot();
      const placed = new Set([...layout.desktop, ...layout.phone].map((e) => e.widget));
      return {
        data: {
          ...layout,
          available: widgetList()
            .filter((w) => !placed.has(w.id))
            .map((w) => {
              const i = widgetInfo(w.id)!;
              return { widget: i.id, title: i.title, sizes: i.sizes, switchesOn: i.switchesOn, needs: i.needs };
            }),
          grid: "12 columns. size follows width: S up to 3 columns, M 4, L 5-6, XL 7+; a tile 7+ rows tall shows one size more (S to M, M to L), capped to the sizes the widget supports. Phone tiles are full width and show their desktop size.",
        },
        link: "/",
      };
    },
  }),
  tool({
    name: "add_widget",
    description:
      "Add a widget to the dashboard. This switches its module on (page, ⌘K, MCP tools, background jobs). Place it with `after` or `before` another widget id, or `index` in reading order; without them it takes the first free spot. Example: add mail in size L after calendar.",
    input: {
      widget: widgetId,
      size: size
        .optional()
        .describe("Alias for a width: S = 3, M = 4, L = 6, XL = 8 columns. Defaults to the widget's default."),
      w: z.number().int().min(1).max(12).optional().describe("Width in columns (desktop)."),
      h: z.number().int().min(3).max(12).optional().describe("Height in rows (desktop)."),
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
    description:
      "Resize a widget on the desktop grid: `w` (columns, 1-12) and/or `h` (rows, 3-12), or `size` (S, M, L, XL) as an alias for the width 3 / 4 / 6 / 8 columns. `rows` 1 or 2 is the old height alias (4 or 7 rows). Widgets below make room. The size the widget shows follows its area. Phone tiles are full width and cannot be resized.",
    input: {
      widget: widgetId,
      w: z.number().int().min(1).max(12).optional(),
      h: z.number().int().min(3).max(12).optional(),
      size: size.optional(),
      rows: z.number().int().min(1).max(2).optional(),
      device: z.enum(["desktop"]).optional().describe("Only desktop."),
    },
    handler: async (a) => {
      if (a.w === undefined && a.h === undefined && !a.size && a.rows === undefined)
        return { error: "Give w, h, size or rows." };
      return run(() => resizeWidget(a.widget, { w: a.w, h: a.h, size: a.size, rows: a.rows }, a.device ?? "desktop"));
    },
  }),
  tool({
    name: "move_widget",
    description:
      "Move a widget. Desktop: to a grid cell `x` (column 0-11) / `y` (row), or in reading order with `index` (0 = first) or `after` / `before` another widget id; the widget it lands on trades places or moves down. Phone: `index`, `after` or `before`.",
    input: {
      widget: widgetId,
      x: z.number().int().min(0).max(11).optional(),
      y: z.number().int().min(0).optional(),
      index: z.number().int().min(0).optional(),
      after: z.string().optional(),
      before: z.string().optional(),
      device: device.optional().describe("Default desktop."),
    },
    handler: async (a) => {
      if (a.index === undefined && !a.after && !a.before && a.x === undefined && a.y === undefined)
        return { error: "Give x/y, index, after or before." };
      return run(() =>
        moveWidget(
          a.widget,
          { x: a.x, y: a.y, index: a.index, after: a.after, before: a.before },
          a.device ?? "desktop",
        ),
      );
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
