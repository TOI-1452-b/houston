import { getAttachment } from "@/server/notes/service";
import { getObject } from "@/server/notes/storage";
import { idParam, notFound, notesInactive } from "@/server/notes/http";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ attId: string }> }) {
  const off = await notesInactive();
  if (off) return off;
  const id = idParam((await params).attId);
  const a = id ? await getAttachment(id) : null;
  if (!a) return notFound();
  const body = await getObject(a.objectKey).catch(() => null);
  if (!body) return notFound();
  const download = new URL(req.url).searchParams.get("download") === "1";
  const disposition = `${download ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(a.name)}`;
  return new Response(body, {
    headers: {
      "Content-Type": a.mime,
      "Content-Length": String(a.sizeBytes),
      "Content-Disposition": disposition,
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
