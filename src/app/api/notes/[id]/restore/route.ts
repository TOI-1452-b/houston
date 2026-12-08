import { restoreNote } from "@/server/notes/service";
import { idParam, notFound, notesInactive } from "@/server/notes/http";

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const off = await notesInactive();
  if (off) return off;
  const id = idParam((await params).id);
  const r = id ? await restoreNote(id) : null;
  return r ? Response.json({ ok: true }) : notFound();
}
