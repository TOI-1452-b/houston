import { getVersion, restoreVersion } from "@/server/notes/service";
import { idParam, notFound, notesInactive } from "@/server/notes/http";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string; vid: string }> };

/** Version content for the preview in the history panel. */
export async function GET(_req: Request, { params }: Ctx) {
  const off = await notesInactive();
  if (off) return off;
  const p = await params;
  const id = idParam(p.id);
  const vid = idParam(p.vid);
  const v = id && vid ? await getVersion(id, vid) : null;
  return v ? Response.json({ version: { id: v.id, title: v.title, doc: v.doc, cipher: v.cipher, createdAt: v.createdAt, createdBy: v.createdBy } }) : notFound();
}

/** Restores the note to this version (adds a new version on top). */
export async function POST(_req: Request, { params }: Ctx) {
  const off = await notesInactive();
  if (off) return off;
  const p = await params;
  const id = idParam(p.id);
  const vid = idParam(p.vid);
  const note = id && vid ? await restoreVersion(id, vid, "user") : null;
  return note ? Response.json({ note }) : notFound();
}
