"use server";
import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { cookies } from "next/headers";
import { moduleById, type ModuleId } from "@/lib/modules";
import { addWidget, replaceLayout, LayoutError } from "@/server/dashboard-ops";
import type { Device, LayoutEntry } from "./layout-model";

/** "Done" in edit mode: saves the draft for this device. */
export async function saveDashboardAction(device: Device, items: LayoutEntry[]) {
  if (device !== "desktop" && device !== "phone") throw new Error("bad device");
  await replaceLayout(device, items);
  refresh();
}

/** "Add widget" on the "X is not on your dashboard" page: adds it on desktop and phone, then opens the module. */
export async function addModuleWidgetAction(module: ModuleId) {
  const m = moduleById(module);
  if (!m) throw new Error("unknown module");
  try {
    await addWidget({ widget: m.id, device: "both" });
  } catch (e) {
    if (!(e instanceof LayoutError)) throw e;
  }
  redirect(m.href ?? "/");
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
