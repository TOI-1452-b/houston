import "server-only";
import { widgetList, widgetById } from "@/widgets/registry";
import { moduleById, type ModuleId } from "@/lib/modules";
import {
  GRID_COLS,
  LayoutError,
  SIZE_W,
  addItem,
  byPosition,
  displaySize,
  minWFor,
  moveIndex,
  moveTo,
  removeItem,
  resizeTo,
  sanitize,
  stack,
  type Device,
  type GridItem,
  type Size,
  type WidgetMeta,
} from "@/components/overview/layout-model";
import { ensureDefaultLayout, getLayout, getPlacement, resetLayout, saveLayout } from "./dashboard";

export { LayoutError };

/** What a widget switches on (VITA-132 table). Widgets can override with `switchesOn`. */
const SWITCHES_ON: Record<ModuleId, string> = {
  news: "News feed and urgency scoring",
  projects: "Projects, tasks and task notifications",
  calendar: "Calendar sync and the Calendar page",
  mail: "Mail sync, inbox and chat view",
  reading: "Library, reader and covers",
  assistant: "Nothing; MCP and the voice briefing are always on",
  notes: "Notes page and editor",
  reminders: "Reminders page, reminder sends and Telegram replies",
  analytics: "Nothing else, analytics only",
};

/** What stops when a module is switched off, used in the remove confirmation. */
const STOPS: Partial<Record<ModuleId, string>> = {
  news: "the news feed and urgency scoring stop",
  projects: "task notifications stop",
  calendar: "calendar sync stops",
  mail: "Mail sync stops",
  reading: "the reader is hidden",
  notes: "notes are hidden",
  reminders: "reminders are no longer sent",
};

export function widgetMetas(): WidgetMeta[] {
  return widgetList().map((w) => ({ id: w.id, sizes: w.sizes }));
}

const sizesOf = (id: string): Size[] => widgetById(id)?.sizes ?? ["M"];

export function widgetInfo(id: string) {
  const w = widgetById(id);
  if (!w) return null;
  const mod = moduleById(w.module);
  return {
    id: w.id,
    title: w.title,
    description: w.description,
    sizes: w.sizes,
    minW: minWFor(w.sizes),
    module: w.module,
    page: mod?.href ?? null,
    alwaysOn: !!mod?.alwaysOn,
    switchesOn: w.switchesOn ?? SWITCHES_ON[w.module],
    needs: w.needs ?? null,
  };
}
export type WidgetInfo = NonNullable<ReturnType<typeof widgetInfo>>;

/**
 * The sentence shown before removing a widget. `stillOn` = the widget stays on the
 * other device's layout, so the module stays active.
 */
export function removalMessage(id: string, stillOn: Device | null): string {
  const info = widgetInfo(id);
  if (!info) return `Remove "${id}" from the dashboard?`;
  const name = moduleById(info.module)?.label ?? info.title;
  const ask = `Remove ${info.title} from the ${stillOn ? (stillOn === "phone" ? "desktop " : "phone ") : ""}dashboard?`;
  if (info.module === "analytics") return `${ask} Nothing else turns off.`;
  if (info.alwaysOn) return `${ask} ${name} keeps working; only the tile goes away.`;
  if (stillOn) return `${ask} It stays on your ${stillOn} layout, so ${name} stays on.`;
  const parts = [STOPS[info.module], info.page ? `the ${name} page is hidden` : null].filter(Boolean);
  const off = parts.length ? ` ${capital(parts.join(" and "))}.` : "";
  return `${ask}${off} Your ${name.toLowerCase()} data and settings stay and come back when you add the widget again.`;
}

/** The toast after removing a widget in edit mode (past tense; Undo is next to it). */
export function removedMessage(id: string, stillOn: Device | null): string {
  const info = widgetInfo(id);
  if (!info) return "Widget removed.";
  const name = moduleById(info.module)?.label ?? info.title;
  const done = `${info.title} removed.`;
  if (info.module === "analytics" || info.alwaysOn) return done;
  if (stillOn) return `${done} It stays on your ${stillOn} layout, so ${name} stays on.`;
  // "the reader is hidden" already says the page is gone; don't say "hidden" twice.
  const stops = STOPS[info.module];
  const parts = [stops, info.page && !stops?.includes("hidden") ? `the ${name} page is hidden` : null].filter(Boolean);
  return `${done}${parts.length ? ` ${capital(parts.join(" and "))}.` : ""} Your data stays.`;
}

function capital(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export type DeviceArg = Device | "both";
const devicesOf = (d: DeviceArg): Device[] => (d === "both" ? ["desktop", "phone"] : [d]);

async function load(device: Device) {
  await ensureDefaultLayout();
  const items = await getLayout(device, sizesOf);
  return sanitize(items, widgetMetas(), device);
}

async function change(device: DeviceArg, fn: (layout: GridItem[], d: Device) => GridItem[], tolerant = false) {
  const errors: string[] = [];
  let changed = 0;
  for (const d of devicesOf(device)) {
    try {
      const next = fn(await load(d), d);
      await saveLayout(d, sanitize(next, widgetMetas(), d), sizesOf);
      changed++;
    } catch (e) {
      if (!(e instanceof LayoutError)) throw e;
      errors.push(device === "both" ? `${d}: ${e.message}` : e.message);
    }
  }
  if (!changed || (!tolerant && errors.length)) throw new LayoutError(errors.join(" "));
  return errors;
}

export async function getDashboard() {
  const [desktop, phone] = [await load("desktop"), await load("phone")];
  return { desktop, phone };
}

/** Size a widget shows on a device. Phone tiles are full width and show their desktop size. */
export function sizeOn(desktop: GridItem[], device: Device, it: GridItem): Size {
  return displaySize(sizesOf(it.widget), device, it, desktop);
}

type Where = { index?: number; after?: string; before?: string };

/** Turns `after` / `before` / `index` (reading order) into a grid spot on a device. */
function spotFor(layout: GridItem[], d: Device, where: Where, w: number): { x: number; y: number } | null {
  const list = [...layout].sort(byPosition);
  let ref: GridItem | undefined;
  let after = false;
  if (where.after) {
    ref = list.find((e) => e.widget === where.after);
    after = true;
    if (!ref) throw new LayoutError(`"${where.after}" is not on the dashboard.`);
  } else if (where.before) {
    ref = list.find((e) => e.widget === where.before);
    if (!ref) throw new LayoutError(`"${where.before}" is not on the dashboard.`);
  } else if (where.index !== undefined) {
    ref = list[where.index];
    if (!ref) return { x: 0, y: list.reduce((m, i) => Math.max(m, i.y + i.h), 0) };
  } else return null;
  if (d === "phone") return { x: 0, y: after ? ref.y + 1 : ref.y };
  if (after) return ref.x + ref.w + w <= GRID_COLS ? { x: ref.x + ref.w, y: ref.y } : { x: ref.x, y: ref.y + ref.h };
  return { x: ref.x, y: ref.y };
}

function indexFor(layout: GridItem[], where: Where): number {
  const list = stack(layout);
  if (where.after) return list.findIndex((e) => e.widget === where.after) + 1;
  if (where.before)
    return Math.max(
      0,
      list.findIndex((e) => e.widget === where.before),
    );
  return where.index ?? list.length;
}

export async function addWidget(opts: {
  widget: string;
  size?: Size;
  w?: number;
  h?: number;
  device?: DeviceArg;
  after?: string;
  before?: string;
  index?: number;
}) {
  const metas = widgetMetas();
  return change(
    opts.device ?? "both",
    (l, d) => {
      const m = metas.find((x) => x.id === opts.widget);
      if (!m) throw new LayoutError(`Unknown widget "${opts.widget}". Known: ${metas.map((x) => x.id).join(", ")}.`);
      if (opts.size && !m.sizes.includes(opts.size))
        throw new LayoutError(`"${opts.widget}" supports sizes ${m.sizes.join(", ")}, not ${opts.size}.`);
      const w = d === "phone" ? GRID_COLS : (opts.w ?? (opts.size ? SIZE_W[opts.size] : undefined));
      // On the phone, `after`/`before` may point at a widget that isn't there: append instead.
      const ref = opts.after ?? opts.before;
      const where: Where = ref && !l.some((e) => e.widget === ref) ? {} : opts;
      if (d === "phone") {
        const added = addItem(l, m, { w: GRID_COLS, h: opts.h });
        return moveIndex(added, m.id, indexFor(l, where));
      }
      const spot = spotFor(l, d, where, w ?? 4);
      return addItem(l, m, { w, h: opts.h, ...(spot ?? {}) });
    },
    true,
  );
}

export async function removeWidget(widget: string, device: DeviceArg = "both") {
  return change(device, (l) => removeItem(l, widget), true);
}

/**
 * Resize on the desktop grid: `w` / `h` in cells, or a size name as an alias for its width
 * (S = 3, M = 4, L = 6, XL = 8 columns). `rows` (1 | 2) is the old height alias (1 = 4, 2 = 7 rows).
 * Phone tiles are full width and take their natural height, so there is nothing to resize there.
 */
export async function resizeWidget(
  widget: string,
  opts: { size?: Size; w?: number; h?: number; rows?: number },
  device: DeviceArg = "desktop",
) {
  const metas = widgetMetas();
  const m = metas.find((x) => x.id === widget);
  if (!m) throw new LayoutError(`Unknown widget "${widget}".`);
  if (opts.size && !m.sizes.includes(opts.size))
    throw new LayoutError(`"${widget}" supports sizes ${m.sizes.join(", ")}, not ${opts.size}.`);
  if (device === "phone") throw new LayoutError("Phone tiles are full width; resize on the desktop layout.");
  return change("desktop", (l) => {
    const cur = l.find((e) => e.widget === widget);
    if (!cur) throw new LayoutError(`"${widget}" is not on the dashboard.`);
    const w = opts.w ?? (opts.size ? Math.max(SIZE_W[opts.size], minWFor(m.sizes)) : cur.w);
    const h = opts.h ?? (opts.rows !== undefined ? (opts.rows >= 2 ? 7 : 4) : cur.h);
    return resizeTo(l, widget, w, h, minWFor(m.sizes));
  });
}

/** Move to a grid cell (`x`, `y`) or, as before, to a place in reading order (`index`, `after`, `before`). */
export async function moveWidget(
  widget: string,
  to: Where & { x?: number; y?: number },
  device: DeviceArg = "desktop",
) {
  return change(device, (l, d) => {
    if (!l.some((e) => e.widget === widget)) throw new LayoutError(`"${widget}" is not on the dashboard.`);
    if (d === "phone") {
      const rest = l.filter((e) => e.widget !== widget);
      const index = to.y !== undefined ? to.y : indexFor(rest, to);
      return moveIndex(l, widget, index);
    }
    if (to.x !== undefined || to.y !== undefined) {
      const cur = l.find((e) => e.widget === widget)!;
      return moveTo(l, widget, to.x ?? cur.x, to.y ?? cur.y);
    }
    const rest = l.filter((e) => e.widget !== widget);
    const cur = l.find((e) => e.widget === widget)!;
    const spot = spotFor(rest, d, to, cur.w) ?? { x: cur.x, y: cur.y };
    return moveTo(l, widget, spot.x, spot.y);
  });
}

export async function resetDashboard(device?: Device) {
  await resetLayout(device);
}

/** Saves a whole layout from the edit mode, validated. */
export async function replaceLayout(device: Device, items: GridItem[]) {
  await saveLayout(device, sanitize(items, widgetMetas(), device), sizesOf);
}

/** For a removal: which other device still has the widget after removing it from `device`. */
export async function otherDeviceWith(widget: string, device: Device): Promise<Device | null> {
  const other: Device = device === "desktop" ? "phone" : "desktop";
  const placement = await getPlacement();
  return placement[widget]?.includes(other) ? other : null;
}
