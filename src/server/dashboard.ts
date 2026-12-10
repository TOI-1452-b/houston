import { asc, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/db";
import { dashboardWidgets, settings } from "@/db/schema";
import { MODULES, moduleById, type ModuleId } from "@/lib/modules";
import {
  DEFAULT_DESKTOP,
  RETIRED_WIDGETS,
  SIZES,
  byPosition,
  defaultLayout,
  convertRows,
  sizeFor,
  type Device,
  type GridItem,
  type Size,
} from "@/components/overview/layout-model";

// Kept free of React/widget imports: the worker and seed scripts import this file.

export type { Device, GridItem };
/** A stored tile with the size it shows on desktop width (legacy readers use `size`). */
export type LayoutItem = GridItem & { size: Size; position: number };

/** Default layout from the design (VITA-132): 3 rows on a 12-col grid. */
export const DEFAULT_LAYOUT = DEFAULT_DESKTOP;

const SEEDED_KEY = "dashboard.seeded";

/** Sizes a widget supports, without importing the widget registry (it pulls in React). */
type SizesOf = (widget: string) => Size[];
const anySize: SizesOf = () => SIZES;

export async function getLayout(device: Device = "desktop", sizesOf: SizesOf = anySize): Promise<LayoutItem[]> {
  const rows = await db
    .select({
      widget: dashboardWidgets.widget,
      x: dashboardWidgets.x,
      y: dashboardWidgets.y,
      w: dashboardWidgets.w,
      h: dashboardWidgets.h,
      size: dashboardWidgets.size,
      cols: dashboardWidgets.cols,
      rows: dashboardWidgets.rows,
      position: dashboardWidgets.position,
    })
    .from(dashboardWidgets)
    .where(eq(dashboardWidgets.device, device))
    .orderBy(asc(dashboardWidgets.position));
  // Rows an older build wrote after the upgrade have no rectangle yet: convert them on the fly.
  const legacy = rows.some((r) => r.x == null || r.y == null || r.w == null || r.h == null)
    ? convertRows(rows, device)
    : null;
  return rows.map((r, position) => {
    const g = legacy?.find((l) => l.widget === r.widget) ?? { widget: r.widget, x: r.x!, y: r.y!, w: r.w!, h: r.h! };
    return { ...g, size: sizeFor(sizesOf(r.widget), g.w, g.h), position };
  });
}

export async function saveLayout(device: Device, items: GridItem[], sizesOf: SizesOf = anySize) {
  const sorted = [...items].sort(byPosition);
  await db.transaction(async (tx) => {
    await tx.delete(dashboardWidgets).where(eq(dashboardWidgets.device, device));
    if (sorted.length)
      await tx.insert(dashboardWidgets).values(
        sorted.map((it, i) => ({
          widget: it.widget,
          device,
          x: it.x,
          y: it.y,
          w: it.w,
          h: it.h,
          // Legacy columns, derived (an older build reads these).
          size: sizeFor(sizesOf(it.widget), it.w, it.h),
          cols: it.w,
          rows: it.h >= 6 ? 2 : 1,
          position: i,
        })),
      );
  });
}

/**
 * One-time conversion of the old S/M/L/XL rows (migration 0003 added x/y/w/h as empty columns).
 * Runs on every overview/MCP load but only writes while some row still has no rectangle, so it is
 * idempotent. It only fills x/y/w/h; the old columns stay exactly as they were, so an older build
 * (or a rollback) still shows the old layout.
 */
export async function upgradeLegacyLayout() {
  const pending = await db
    .selectDistinct({ device: dashboardWidgets.device })
    .from(dashboardWidgets)
    .where(isNull(dashboardWidgets.x));
  for (const { device } of pending) {
    await db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(dashboardWidgets)
        .where(eq(dashboardWidgets.device, device))
        .orderBy(asc(dashboardWidgets.position), asc(dashboardWidgets.id));
      const rects = convertRows(rows, device === "phone" ? "phone" : "desktop");
      for (const r of rows) {
        if (r.x != null && r.y != null && r.w != null && r.h != null) continue;
        const g = rects.find((e) => e.widget === r.widget);
        if (g)
          await tx
            .update(dashboardWidgets)
            .set({ x: g.x, y: g.y, w: g.w, h: g.h })
            .where(eq(dashboardWidgets.id, r.id));
      }
    });
  }
}

/** Restores the seeded layout. `device` omitted = both. */
export async function resetLayout(device?: Device) {
  for (const d of device ? [device] : (["desktop", "phone"] as const)) await saveLayout(d, defaultLayout(d));
  await markSeeded();
}

async function markSeeded() {
  await db.insert(settings).values({ key: SEEDED_KEY, value: true }).onConflictDoNothing();
}

/**
 * Seeds the default layout for both devices on first start. Idempotent, and never
 * re-seeds once seeded, so a dashboard the user emptied stays empty.
 */
export async function ensureDefaultLayout() {
  await pruneRetiredWidgets();
  await upgradeLegacyLayout();
  const [flag] = await db.select({ k: settings.key }).from(settings).where(eq(settings.key, SEEDED_KEY));
  if (flag) return;
  const existing = await db.select({ id: dashboardWidgets.id }).from(dashboardWidgets).limit(1);
  if (!existing.length) {
    await saveLayout("desktop", defaultLayout("desktop"));
    await saveLayout("phone", defaultLayout("phone"));
  }
  await markSeeded();
}

/**
 * Drops widgets that were removed from the registry (RETIRED_WIDGETS) from stored layouts, so
 * they no longer count as "on the dashboard". Idempotent; a no-op once they are gone. The other
 * widgets keep their order (positions only sort), and row packing fills the freed columns.
 */
export async function pruneRetiredWidgets() {
  await db.delete(dashboardWidgets).where(inArray(dashboardWidgets.widget, RETIRED_WIDGETS));
}

/** Module on/off rule: active while its widget is on desktop or phone layout, or alwaysOn. */
export async function getActiveModules(): Promise<Set<ModuleId>> {
  const rows = await db.selectDistinct({ widget: dashboardWidgets.widget }).from(dashboardWidgets);
  const active = new Set<ModuleId>();
  for (const r of rows) {
    // One widget per module; widget id == module id.
    const m = moduleById(r.widget);
    if (m) active.add(m.id);
  }
  for (const m of MODULES) if (m.alwaysOn) active.add(m.id);
  return active;
}

export async function isModuleActive(id: ModuleId): Promise<boolean> {
  return (await getActiveModules()).has(id);
}

/** Where each widget is placed, per device. */
export async function getPlacement(): Promise<Record<string, Device[]>> {
  const rows = await db
    .selectDistinct({ widget: dashboardWidgets.widget, device: dashboardWidgets.device })
    .from(dashboardWidgets);
  const out: Record<string, Device[]> = {};
  for (const r of rows) (out[r.widget] ??= []).push(r.device as Device);
  return out;
}
