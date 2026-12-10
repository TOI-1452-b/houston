import { asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { dashboardWidgets, settings } from "@/db/schema";
import { MODULES, moduleById, type ModuleId } from "@/lib/modules";
import {
  DEFAULT_DESKTOP,
  RETIRED_WIDGETS,
  defaultLayout,
  type Device,
  type LayoutEntry,
  type Size,
} from "@/components/overview/layout-model";

// Kept free of React/widget imports: the worker and seed scripts import this file.

export type { Device, LayoutEntry };
export type LayoutItem = LayoutEntry & { position: number };

/** Default layout from the design (VITA-132): 3 rows on a 12-col grid. */
export const DEFAULT_LAYOUT = DEFAULT_DESKTOP;

const SEEDED_KEY = "dashboard.seeded";

export async function getLayout(device: Device = "desktop"): Promise<LayoutItem[]> {
  const rows = await db
    .select({
      widget: dashboardWidgets.widget,
      size: dashboardWidgets.size,
      cols: dashboardWidgets.cols,
      rows: dashboardWidgets.rows,
      position: dashboardWidgets.position,
    })
    .from(dashboardWidgets)
    .where(eq(dashboardWidgets.device, device))
    .orderBy(asc(dashboardWidgets.position));
  return rows.map((r) => ({ ...r, size: r.size as Size }));
}

export async function saveLayout(device: Device, items: LayoutEntry[]) {
  await db.transaction(async (tx) => {
    await tx.delete(dashboardWidgets).where(eq(dashboardWidgets.device, device));
    if (items.length)
      await tx.insert(dashboardWidgets).values(
        items.map((it, i) => ({ widget: it.widget, size: it.size, cols: it.cols, rows: it.rows, device, position: i })),
      );
  });
}

/** Restores the seeded layout. `device` omitted = both. */
export async function resetLayout(device?: Device) {
  for (const d of device ? [device] : (["desktop", "phone"] as const)) await saveLayout(d, defaultLayout(d));
  await markSeeded();
}

async function markSeeded() {
  await db
    .insert(settings)
    .values({ key: SEEDED_KEY, value: true })
    .onConflictDoNothing();
}

/**
 * Seeds the default layout for both devices on first start. Idempotent, and never
 * re-seeds once seeded, so a dashboard the user emptied stays empty.
 */
export async function ensureDefaultLayout() {
  await pruneRetiredWidgets();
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
