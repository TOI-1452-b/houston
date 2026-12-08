import "server-only";
import { notFound } from "next/navigation";
import type { ModuleId } from "@/lib/modules";
import { isModuleActive } from "./dashboard";

/**
 * Module on/off rule: a module's page only exists while its widget is on the dashboard.
 * The Overview milestone replaces notFound() with the friendly "not on your dashboard" page.
 */
export async function requireModule(id: ModuleId) {
  if (!(await isModuleActive(id))) notFound();
}
