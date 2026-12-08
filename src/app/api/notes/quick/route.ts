import { checklistItems, removeChecklistItem, setChecklistItem, addChecklistItems } from "@/server/notes/doc";
import { getQuickNote, updateNote } from "@/server/notes/service";
import { badRequest, notesInactive } from "@/server/notes/http";

export const dynamic = "force-dynamic";

async function state() {
  const q = await getQuickNote();
  return { id: q.id, updatedAt: q.updatedAt, locked: q.locked, items: q.locked ? [] : checklistItems(q.doc) };
}

export async function GET() {
  const off = await notesInactive();
  if (off) return off;
  return Response.json(await state());
}

type Body =
  | { action: "add"; text: string }
  | { action: "toggle"; index: number; checked: boolean }
  | { action: "edit"; index: number; text: string }
  | { action: "remove"; index: number };

/** Widget edits operate on the server copy so two open views never overwrite each other's lines. */
export async function POST(req: Request) {
  const off = await notesInactive();
  if (off) return off;
  const b = (await req.json().catch(() => null)) as Body | null;
  if (!b) return badRequest("JSON body required");
  const q = await getQuickNote();
  if (q.locked || !q.doc) return badRequest("The quick note is locked");
  const count = checklistItems(q.doc).length;
  let doc = q.doc;
  if (b.action === "add") {
    if (!b.text?.trim()) return badRequest("text required");
    doc = addChecklistItems(doc, [b.text.trim()]);
  } else if (b.index < 0 || b.index >= count) return badRequest("No such item");
  else if (b.action === "toggle") doc = setChecklistItem(doc, b.index, { checked: !!b.checked });
  else if (b.action === "edit") doc = b.text.trim() ? setChecklistItem(doc, b.index, { text: b.text }) : removeChecklistItem(doc, b.index);
  else if (b.action === "remove") doc = removeChecklistItem(doc, b.index);
  await updateNote(q.id, { doc }, "user");
  return Response.json(await state());
}
