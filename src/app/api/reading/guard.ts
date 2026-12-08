import { isModuleActive } from "@/server/dashboard";

/** API routes of the Reading module exist only while the module is active. Auth is added by the auth milestone (proxy). */
export async function readingInactive(): Promise<Response | null> {
  return (await isModuleActive("reading")) ? null : Response.json({ error: "Reading is not on your dashboard." }, { status: 404 });
}

export function bookId(raw: string): number | null {
  return /^\d+$/.test(raw) ? Number(raw) : null;
}
