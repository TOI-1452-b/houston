import "server-only";
import { isModuleActive } from "@/server/dashboard";

/** Notes API is only reachable while the Notes widget is on the dashboard (VITA-132). */
export async function notesInactive(): Promise<Response | null> {
  return (await isModuleActive("notes")) ? null : Response.json({ error: "Notes is not on your dashboard" }, { status: 404 });
}

export const notFound = () => Response.json({ error: "Not found" }, { status: 404 });
export const badRequest = (error: string) => Response.json({ error }, { status: 400 });

export function idParam(s: string): number | null {
  const n = Number(s);
  return Number.isInteger(n) && n > 0 ? n : null;
}
