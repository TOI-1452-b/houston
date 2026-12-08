// Background processing of an uploaded PDF (worker job, VITA-115/102):
// metadata + page count, text per page -> pages.jsonl, outline -> outline.json, cover.
import { and, asc, eq, isNotNull } from "drizzle-orm";
import { db } from "@/db";
import { books } from "@/db/schema";
import { bookKeys, storage } from "@/lib/storage";
import { guessTitle, openPdf, pageText, readOutline } from "./pdf";
import { chooseCoverSpec, renderPage1 } from "./cover";

/** Average characters per page below which a PDF counts as scanned (no text layer). */
const MIN_CHARS_PER_PAGE = 25;

export async function processBook(id: number): Promise<void> {
  const [b] = await db.select().from(books).where(eq(books.id, id));
  if (!b?.filePath) return;
  const s = storage();
  try {
    const buf = await s.getBuffer(b.filePath);
    if (!buf) throw new Error("PDF object is missing in storage.");
    const doc = await openPdf(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
    try {
      const meta = await doc.getMetadata().catch(() => null);
      const info = (meta?.info ?? {}) as { Title?: string; Author?: string };
      const metaTitle = clean(info.Title);
      const metaAuthor = clean(info.Author);

      // Text per page, streamed into one JSONL object.
      const lines: string[] = [];
      let chars = 0;
      for (let n = 1; n <= doc.numPages; n++) {
        let text = "";
        try {
          text = await pageText(doc, n);
        } catch {}
        chars += text.length;
        lines.push(JSON.stringify({ page: n, text }));
      }
      await s.put(bookKeys.pages(id), lines.join("\n") + "\n", "application/x-ndjson");
      const outline = await readOutline(doc);
      await s.put(bookKeys.outline(id), JSON.stringify({ pages: doc.numPages, chapters: outline }), "application/json");

      // Cover: always render page 1 (so "Use page 1" works), pick the default by heuristic.
      let coverPath: string | null = null;
      let looksLikeCover = false;
      try {
        const r = await renderPage1(doc);
        await s.put(bookKeys.cover(id), r.webp, "image/webp");
        coverPath = bookKeys.cover(id);
        looksLikeCover = r.looksLikeCover;
      } catch (e) {
        console.warn(`[reading] cover render failed for book ${id}:`, e instanceof Error ? e.message : e);
      }
      const found = metaTitle && metaTitle.length > 2 ? metaTitle : await guessTitle(doc);
      const title = !b.metaEdited && found ? found : b.title;
      const author = (!b.metaEdited || !b.author) && metaAuthor ? metaAuthor : b.author;
      const useGenerated = !coverPath || !looksLikeCover;
      const keepUserChoice = !!b.coverSource; // user already picked one
      const coverSpec = useGenerated && !b.coverSpec ? await chooseCoverSpec(title, author) : b.coverSpec;

      await db
        .update(books)
        .set({
          title,
          author,
          pages: doc.numPages,
          coverPath,
          page1IsCover: looksLikeCover,
          coverSpec,
          coverSource: keepUserChoice ? b.coverSource : useGenerated ? "generated" : "page1",
          textStatus: chars >= doc.numPages * MIN_CHARS_PER_PAGE ? "ready" : "no_text",
          textError: null,
        })
        .where(eq(books.id, id));
    } finally {
      await doc.loadingTask.destroy();
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`[reading] processing book ${id} failed:`, msg);
    await db.update(books).set({ textStatus: "failed", textError: msg.slice(0, 500) }).where(eq(books.id, id));
  }
}

/** Processes up to `limit` pending books (oldest first). */
export async function processPending(limit = 2): Promise<number> {
  const rows = await db
    .select({ id: books.id })
    .from(books)
    .where(and(eq(books.textStatus, "pending"), isNotNull(books.filePath)))
    .orderBy(asc(books.id))
    .limit(limit);
  for (const r of rows) await processBook(r.id);
  return rows.length;
}

function clean(s: unknown): string | null {
  if (typeof s !== "string") return null;
  const t = s.replace(/\s+/g, " ").trim();
  if (!t || /^(untitled|microsoft word|unknown)/i.test(t) || /\.(docx?|tex|indd|pdf)$/i.test(t)) return null;
  return t.slice(0, 300);
}
