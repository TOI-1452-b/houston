import "server-only";
import { redirect } from "next/navigation";
import type { ModuleId } from "@/lib/modules";
import { isModuleActive } from "./dashboard";

/**
 * Module on/off rule (VITA-132): a module's page only exists while its widget is on
 * the dashboard. Otherwise the user lands on the friendly "X is not on your dashboard"
 * page, whose "Add to dashboard" opens the overview edit mode with the widget placed.
 */
export async function requireModule(id: ModuleId) {
  if (!(await isModuleActive(id))) redirect(`/not-on-dashboard/${id}`);
}
