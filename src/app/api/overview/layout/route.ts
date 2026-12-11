import { replaceLayout } from "@/server/dashboard-ops";
import { assertOwnerOrDevBypass } from "@/server/auth/session";
import type { GridItem } from "@/components/overview/layout-model";

export const dynamic = "force-dynamic";

/**
 * Edit mode's last-chance save while the page goes away (reload, tab closed): sent with
 * `fetch(..., { keepalive: true })` on `pagehide`, where a server action would be aborted (QA SHELL-6).
 * Same validation as `saveDashboardAction`.
 */
export async function POST(req: Request) {
  try {
    await assertOwnerOrDevBypass();
  } catch {
    return Response.json({ error: "Not signed in" }, { status: 401 });
  }
  const body = (await req.json().catch(() => null)) as { device?: unknown; items?: unknown } | null;
  const device = body?.device;
  if ((device !== "desktop" && device !== "phone") || !Array.isArray(body?.items))
    return Response.json({ error: "Bad layout" }, { status: 400 });
  const items = (body.items as GridItem[]).map((i) => ({
    widget: String(i.widget),
    x: Number(i.x),
    y: Number(i.y),
    w: Number(i.w),
    h: Number(i.h),
  }));
  try {
    await replaceLayout(device, items);
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Couldn't save" }, { status: 400 });
  }
  return new Response(null, { status: 204 });
}
