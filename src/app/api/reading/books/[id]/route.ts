// GET: one book (the reader polls this while a fresh upload is being processed).
import { getBook, goalStatus } from "@/server/reading/books";
import { bookId, readingInactive } from "../../guard";

export async function GET(_req: Request, ctx: RouteContext<"/api/reading/books/[id]">) {
  const off = await readingInactive();
  if (off) return off;
  const id = bookId((await ctx.params).id);
  const book = id ? await getBook(id) : null;
  if (!book) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ book, goal: await goalStatus(book.id) });
}
