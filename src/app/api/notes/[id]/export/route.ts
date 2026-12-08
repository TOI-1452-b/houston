import { getNote } from "@/server/notes/service";
import { docToMarkdown } from "@/server/notes/markdown";
import { idParam, notFound, notesInactive } from "@/server/notes/http";

export const dynamic = "force-dynamic";

/** Markdown export. PDF and image exports are rendered in the browser. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const off = await notesInactive();
  if (off) return off;
  const id = idParam((await params).id);
  const note = id ? await getNote(id) : null;
  if (!note) return notFound();
  if (note.locked) return Response.json({ error: "Unlock the note to export it" }, { status: 409 });
  const name = (note.title || "note").replace(/[^\w\- ]+/g, "").trim() || "note";
  return new Response(docToMarkdown(note.doc, note.title), {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}.md`,
    },
  });
}
