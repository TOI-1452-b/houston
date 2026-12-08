// Shared guard for the mail API routes: 404 while the module is off the dashboard.
import { isModuleActive } from "@/server/dashboard";

export async function mailInactive(): Promise<Response | null> {
  if (await isModuleActive("mail")) return null;
  return Response.json({ error: "Mail is not on your dashboard." }, { status: 404 });
}
