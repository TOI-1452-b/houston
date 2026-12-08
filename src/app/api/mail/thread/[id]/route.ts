// One thread for the inbox's right column (loaded client-side so the list keeps its scroll).
import { getThread } from "@/server/mail/list";
import { mailInactive } from "../../_guard";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const off = await mailInactive();
  if (off) return off;
  const t = await getThread(Number((await params).id));
  if (!t) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json(t);
}
