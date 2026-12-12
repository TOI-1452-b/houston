"use server";
import { assertOwnerOrDevBypass } from "@/server/auth/session";
import { refresh } from "next/cache";
import { cookies } from "next/headers";
import type { ModuleId } from "@/lib/modules";
import { getDashboard, replaceLayout } from "@/server/dashboard-ops";
import type { Device, GridItem } from "./layout-model";

/** Edit mode autosave (debounced in the client after each drop, resize, add or remove). */
export async function saveDashboardAction(device: Device, items: GridItem[]) {
  await assertOwnerOrDevBypass();
  if (device !== "desktop" && device !== "phone") throw new Error("bad device");
  if (!Array.isArray(items)) throw new Error("bad layout");
  const before = new Set((await getDashboard())[device].map((i) => i.widget));
  await replaceLayout(
    device,
    items.map((i) => ({ widget: String(i.widget), x: Number(i.x), y: Number(i.y), w: Number(i.w), h: Number(i.h) })),
  );
  // A widget was added or removed: re-render the whole tree, so the (app) layout's ⌘K pages and
  // module-gated actions follow the module state and a widget brought back by Undo gets its tile
  // (a soft navigation keeps the layout's old payload). Moves and resizes need no refresh.
  const after = new Set((await getDashboard())[device].map((i) => i.widget));
  if (before.size !== after.size || [...after].some((w) => !before.has(w))) refresh();
}

/** Remembers which layout this browser shows (set from the window width). */
export async function setDeviceAction(device: Device) {
  await assertOwnerOrDevBypass();
  (await cookies()).set("cc-device", device, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  refresh();
}

/** Settings › Dashboard and modules: permanently deletes one module's content (typed confirmation in the UI). */
export async function deleteModuleDataAction(module: ModuleId) {
  await assertOwnerOrDevBypass();
  const { deleteModuleData } = await import("@/server/module-data");
  await deleteModuleData(module);
  refresh();
}
