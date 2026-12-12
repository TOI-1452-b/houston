import { getAttachment } from "@/server/notes/service";
import { getObject } from "@/server/notes/storage";
import { idParam, notFound, notesInactive } from "@/server/notes/http";

export const dynamic = "force-dynamic";

// Types the browser may render inline; everything else (SVG, HTML, …) downloads, so a file can't run
// script on the app's origin (QA NOTES-1). The MIME type comes from the uploader, so it isn't trusted.
const INLINE = /^(image\/(png|jpe?g|gif|webp|avif)|application\/pdf|text\/plain|audio\/(mpeg|mp4|ogg|wav|webm)|video\/(mp4|webm|ogg))$/i;

export async function GET(req: Request, { params }: { params: Promise<{ attId: string }> }) {
  const off = await notesInactive();
  if (off) return off;
  const id = idParam((await params).attId);
  const a = id ? await getAttachment(id) : null;
  if (!a) return notFound();
  const body = await getObject(a.objectKey).catch(() => null);
  if (!body) return notFound();
  const download = new URL(req.url).searchParams.get("download") === "1";
  const inline = !download && INLINE.test(a.mime);
  const disposition = `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(a.name)}`;
  return new Response(body, {
    headers: {
      "Content-Type": inline ? a.mime : "application/octet-stream",
      "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'",
      "Content-Length": String(a.sizeBytes),
      "Content-Disposition": disposition,
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
