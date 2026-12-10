"use server";
import { refresh } from "next/cache";
import { cookies } from "next/headers";
import type { ModuleId } from "@/lib/modules";
import { replaceLayout } from "@/server/dashboard-ops";
import type { Device, GridItem } from "./layout-model";

/** Edit mode autosave (debounced in the client after each drop, resize, add or remove). */
export async function saveDashboardAction(device: Device, items: GridItem[]) {
  if (device !== "desktop" && device !== "phone") throw new Error("bad device");
  if (!Array.isArray(items)) throw new Error("bad layout");
  await replaceLayout(
    device,
    items.map((i) => ({ widget: String(i.widget), x: Number(i.x), y: Number(i.y), w: Number(i.w), h: Number(i.h) })),
  );
}

/** Remembers which layout this browser shows (set from the window width). */
export async function setDeviceAction(device: Device) {
  (await cookies()).set("cc-device", device, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  refresh();
}

/** Settings › Modules & data: permanently deletes one module's content (typed confirmation in the UI). */
export async function deleteModuleDataAction(module: ModuleId) {
  const { deleteModuleData } = await import("@/server/module-data");
  await deleteModuleData(module);
  refresh();
}
