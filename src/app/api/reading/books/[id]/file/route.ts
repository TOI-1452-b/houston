// Streams the PDF from RustFS with HTTP Range support, so pdf.js loads big books page by page.
// No public or presigned URLs: RustFS is not exposed outside the Docker network.
import { Readable } from "node:stream";
import { getBookRow } from "@/server/reading/books";
import { storage } from "@/lib/storage";
import { bookId, readingInactive } from "../../../guard";

export async function GET(req: Request, ctx: RouteContext<"/api/reading/books/[id]/file">) {
  const off = await readingInactive();
  if (off) return off;
  const id = bookId((await ctx.params).id);
  const book = id ? await getBookRow(id) : null;
  if (!book?.filePath) return new Response("Not found", { status: 404 });

  const s = storage();
  const head = await s.head(book.filePath);
  if (!head) return new Response("Not found", { status: 404 });
  const size = head.size;
  const base: Record<string, string> = {
    "content-type": "application/pdf",
    "accept-ranges": "bytes",
    "cache-control": "private, max-age=300",
    "content-disposition": `inline; filename="${encodeURIComponent(book.fileName ?? `book-${book.id}.pdf`)}"`,
    ...(head.etag ? { etag: head.etag } : {}),
  };
  if (req.method === "HEAD") return new Response(null, { headers: { ...base, "content-length": String(size) } });

  const range = req.headers.get("range");
  if (range) {
    const m = range.match(/^bytes=(\d*)-(\d*)$/);
    if (!m || (!m[1] && !m[2])) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
    let start: number;
    let end: number;
    if (!m[1]) {
      start = Math.max(0, size - Number(m[2]));
      end = size - 1;
    } else {
      start = Number(m[1]);
      end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    }
    if (start >= size || start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
    const obj = await s.get(book.filePath, { start, end });
    if (!obj) return new Response("Not found", { status: 404 });
    return new Response(Readable.toWeb(obj.body) as ReadableStream, {
      status: 206,
      headers: { ...base, "content-range": `bytes ${start}-${end}/${size}`, "content-length": String(end - start + 1) },
    });
  }
  const obj = await s.get(book.filePath);
  if (!obj) return new Response("Not found", { status: 404 });
  return new Response(Readable.toWeb(obj.body) as ReadableStream, { headers: { ...base, "content-length": String(size) } });
}

export const HEAD = GET;
