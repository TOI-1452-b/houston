// Page-1 cover image (books/{id}/cover.webp). Generated covers are rendered as HTML (BookCover).
import { Readable } from "node:stream";
import { getBookRow } from "@/server/reading/books";
import { storage } from "@/lib/storage";
import { bookId, readingInactive } from "../../../guard";

export async function GET(_req: Request, ctx: RouteContext<"/api/reading/books/[id]/cover">) {
  const off = await readingInactive();
  if (off) return off;
  const id = bookId((await ctx.params).id);
  const book = id ? await getBookRow(id) : null;
  if (!book?.coverPath) return new Response("Not found", { status: 404 });
  const obj = await storage().get(book.coverPath);
  if (!obj) return new Response("Not found", { status: 404 });
  return new Response(Readable.toWeb(obj.body) as ReadableStream, {
    headers: { "content-type": "image/webp", "cache-control": "private, max-age=3600", "content-length": String(obj.contentLength) },
  });
}
