import { createNote, facets, listNotes } from "@/server/notes/service";
import { notesInactive } from "@/server/notes/http";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const off = await notesInactive();
  if (off) return off;
  const p = new URL(req.url).searchParams;
  const [list, f] = await Promise.all([
    listNotes({
      q: p.get("q") ?? undefined,
      folder: p.get("folder") ?? undefined,
      tag: p.get("tag") ?? undefined,
      blockType: p.get("has") ?? p.get("type") ?? undefined,
      deleted: p.get("deleted") === "1",
      limit: Number(p.get("limit") ?? 200),
    }),
    facets(),
  ]);
  return Response.json({ notes: list, facets: f });
}

export async function POST(req: Request) {
  const off = await notesInactive();
  if (off) return off;
  const body = (await req.json().catch(() => ({}))) as { title?: string; folder?: string | null; tags?: string[] };
  const note = await createNote({ title: body.title ?? "", folder: body.folder ?? null, tags: body.tags ?? [] });
  return Response.json({ note });
}
