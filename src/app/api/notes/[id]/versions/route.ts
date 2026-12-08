import { listVersions } from "@/server/notes/service";
import { idParam, notFound, notesInactive } from "@/server/notes/http";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const off = await notesInactive();
  if (off) return off;
  const id = idParam((await params).id);
  if (!id) return notFound();
  return Response.json({ versions: await listVersions(id) });
}
