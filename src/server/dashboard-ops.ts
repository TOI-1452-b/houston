import "server-only";
import { widgetList, widgetById } from "@/widgets/registry";
import { moduleById, type ModuleId } from "@/lib/modules";
import {
  LayoutError,
  addEntry,
  moveEntry,
  removeEntry,
  resizeEntry,
  sanitize,
  type Device,
  type LayoutEntry,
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
  return widgetList().map((w) => ({ id: w.id, sizes: w.sizes, heights: w.heights }));
}

export function widgetInfo(id: string) {
  const w = widgetById(id);
  if (!w) return null;
  const mod = moduleById(w.module);
  return {
    id: w.id,
    title: w.title,
    description: w.description,
    sizes: w.sizes,
    heights: w.heights ?? [1],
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

function capital(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export type DeviceArg = Device | "both";
const devicesOf = (d: DeviceArg): Device[] => (d === "both" ? ["desktop", "phone"] : [d]);

async function load(device: Device) {
  await ensureDefaultLayout();
  const items = await getLayout(device);
  return sanitize(items, widgetMetas(), device);
}

async function change(device: DeviceArg, fn: (layout: LayoutEntry[], d: Device) => LayoutEntry[], tolerant = false) {
  const errors: string[] = [];
  let changed = 0;
  for (const d of devicesOf(device)) {
    try {
      const next = fn(await load(d), d);
      await saveLayout(d, sanitize(next, widgetMetas(), d));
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

export async function addWidget(opts: {
  widget: string;
  size?: Size;
  device?: DeviceArg;
  after?: string;
  before?: string;
  index?: number;
}) {
  const metas = widgetMetas();
  return change(
    opts.device ?? "both",
    (l, d) =>
      addEntry(l, metas, d, {
        widget: opts.widget,
        size: opts.size,
        // On the phone, `after`/`before` may point at a widget that isn't there: append instead.
        ...(l.some((e) => e.widget === (opts.after ?? opts.before)) ? { after: opts.after, before: opts.before } : {}),
        index: opts.index,
      }),
    true,
  );
}

export async function removeWidget(widget: string, device: DeviceArg = "both") {
  return change(device, (l) => removeEntry(l, widget), true);
}

export async function resizeWidget(widget: string, size: Size, device: DeviceArg = "desktop", rows?: number) {
  const metas = widgetMetas();
  return change(device, (l, d) => resizeEntry(l, metas, d, widget, size, rows));
}

export async function moveWidget(
  widget: string,
  to: { index?: number; after?: string; before?: string },
  device: DeviceArg = "desktop",
) {
  return change(device, (l) => moveEntry(l, widget, to));
}

export async function resetDashboard(device?: Device) {
  await resetLayout(device);
}

/** Saves a whole layout from the edit mode, validated. */
export async function replaceLayout(device: Device, items: LayoutEntry[]) {
  await saveLayout(device, sanitize(items, widgetMetas(), device));
}

/** For a removal: which other device still has the widget after removing it from `device`. */
export async function otherDeviceWith(widget: string, device: Device): Promise<Device | null> {
  const other: Device = device === "desktop" ? "phone" : "desktop";
  const placement = await getPlacement();
  return placement[widget]?.includes(other) ? other : null;
}
