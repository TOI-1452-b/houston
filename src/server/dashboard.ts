import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { dashboardWidgets } from "@/db/schema";
import { MODULES, moduleById, type ModuleId } from "@/lib/modules";

export type LayoutItem = { widget: string; size: string; cols: number; rows: number; position: number };

/** Default layout from the design (VITA-132): 3 rows on a 12-col grid. */
export const DEFAULT_LAYOUT: Omit<LayoutItem, "position">[] = [
  { widget: "news", size: "XL", cols: 7, rows: 1 },
  { widget: "projects", size: "L", cols: 5, rows: 1 },
  { widget: "calendar", size: "L", cols: 6, rows: 1 },
  { widget: "reading", size: "S", cols: 2, rows: 1 },
  { widget: "assistant", size: "S", cols: 2, rows: 1 },
  { widget: "reminders", size: "S", cols: 2, rows: 1 },
  { widget: "mail", size: "L", cols: 5, rows: 1 },
  { widget: "notes", size: "S", cols: 3, rows: 1 },
  { widget: "analytics", size: "M", cols: 4, rows: 1 },
];

export async function getLayout(device: "desktop" | "phone" = "desktop"): Promise<LayoutItem[]> {
  return db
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
}

export async function saveLayout(device: "desktop" | "phone", items: Omit<LayoutItem, "position">[]) {
  await db.transaction(async (tx) => {
    await tx.delete(dashboardWidgets).where(eq(dashboardWidgets.device, device));
    if (items.length)
      await tx.insert(dashboardWidgets).values(items.map((it, i) => ({ ...it, device, position: i })));
  });
}

/** Seeds the default layout for both devices if none exists. Idempotent. */
export async function ensureDefaultLayout() {
  const existing = await db.select({ id: dashboardWidgets.id }).from(dashboardWidgets).limit(1);
  if (existing.length) return;
  await saveLayout("desktop", DEFAULT_LAYOUT);
  await saveLayout(
    "phone",
    DEFAULT_LAYOUT.map((i) => ({ ...i, cols: 12 })),
  );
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
