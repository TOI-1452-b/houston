import { deleteNote, discardIfEmpty, getNote, getNoteStamp, updateNote, type NoteInput } from "@/server/notes/service";
import { badRequest, idParam, notFound, notesInactive } from "@/server/notes/http";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const off = await notesInactive();
  if (off) return off;
  const id = idParam((await params).id);
  if (!id) return notFound();
  // ?stamp=1: cheap poll for live updates between the widget and the Notes page.
  if (new URL(req.url).searchParams.get("stamp")) {
    const updatedAt = await getNoteStamp(id);
    return updatedAt ? Response.json({ updatedAt }) : notFound();
  }
  const note = await getNote(id, { includeDeleted: true });
  return note ? Response.json({ note }) : notFound();
}

export async function PATCH(req: Request, { params }: Ctx) {
  const off = await notesInactive();
  if (off) return off;
  const id = idParam((await params).id);
  if (!id) return notFound();
  const body = (await req.json().catch(() => null)) as NoteInput | null;
  if (!body || typeof body !== "object") return badRequest("JSON body required");
  if (body.doc !== undefined && body.doc !== null && body.doc.type !== "doc") return badRequest("doc must be a Tiptap document");
  if (body.locked && body.cipher === undefined && body.doc !== undefined) return badRequest("Locked notes only accept encrypted content");
  const patch: NoteInput = {};
  for (const k of ["title", "doc", "folder", "tags", "pinned", "locked", "cipher"] as const) {
    if (body[k] !== undefined) (patch as Record<string, unknown>)[k] = body[k];
  }
  const note = await updateNote(id, patch, "user");
  return note ? Response.json({ note }) : notFound();
}

export async function DELETE(req: Request, { params }: Ctx) {
  const off = await notesInactive();
  if (off) return off;
  const id = idParam((await params).id);
  if (!id) return notFound();
  // ?ifEmpty=1: the editor was left without any content, drop the note for good (no-op otherwise).
  if (new URL(req.url).searchParams.get("ifEmpty")) return Response.json({ discarded: await discardIfEmpty(id) });
  const r = await deleteNote(id, "user");
  return r ? Response.json({ ok: true }) : badRequest("Note not found or it is the Quick note");
}
