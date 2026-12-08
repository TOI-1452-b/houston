import { addAttachment, getNote } from "@/server/notes/service";
import { attachmentKey, putObject } from "@/server/notes/storage";
import { badRequest, idParam, notFound, notesInactive } from "@/server/notes/http";

const MAX_BYTES = 50 * 1024 * 1024;

/** Paste / drop upload. Stores the file in RustFS under notes/{noteId}/… */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const off = await notesInactive();
  if (off) return off;
  const id = idParam((await params).id);
  if (!id || !(await getNote(id))) return notFound();
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return badRequest("file required");
  if (file.size > MAX_BYTES) return badRequest("File is larger than 50 MB");
  const key = attachmentKey(id, file.name || "file");
  const mime = file.type || "application/octet-stream";
  await putObject(key, new Uint8Array(await file.arrayBuffer()), mime);
  const a = await addAttachment({ noteId: id, objectKey: key, name: file.name || "file", mime, sizeBytes: file.size });
  return Response.json({ attachment: { id: a.id, name: a.name, mime: a.mime, size: a.sizeBytes, url: `/api/notes/attachments/${a.id}` } });
}
