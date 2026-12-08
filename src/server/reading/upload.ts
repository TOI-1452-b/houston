// Upload flow (VITA-115): stream straight into RustFS with multipart upload, no temp file,
// check PDF magic bytes + size, compute SHA-256 while streaming, dedupe by hash.
import { createHash, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { books } from "@/db/schema";
import { getSetting } from "@/lib/settings";
import { bookKeys, storage } from "@/lib/storage";
import { getBook, type BookView } from "./books";

export class UploadError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

export async function maxUploadBytes(): Promise<number> {
  const mb = Number(await getSetting<number>("reading.maxUploadMb", 200).catch(() => 200)) || 200;
  return mb * 1024 * 1024;
}

/** "Some_Book-title (2nd ed).pdf" -> "Some Book title (2nd ed)" */
export function titleFromFileName(name: string): string {
  const base = name.replace(/\.pdf$/i, "").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  return base || "Untitled";
}

export type IngestResult = { book: BookView; duplicate: boolean };

/**
 * Ingests a PDF byte stream. Memory stays bounded (multipart parts of 8 MB, 2 in flight).
 * The bytes go to uploads/{token}.pdf first and are moved to books/{id}/original.pdf once
 * the hash is known not to be a duplicate.
 */
export async function ingestPdf(
  source: AsyncIterable<Uint8Array>,
  opts: { fileName: string; sourceUrl?: string | null; declaredSize?: number | null },
): Promise<IngestResult> {
  const max = await maxUploadBytes();
  if (opts.declaredSize && opts.declaredSize > max)
    throw new UploadError(`File is larger than ${Math.round(max / 1024 / 1024)} MB.`, 413);

  const hash = createHash("sha256");
  let size = 0;
  let head = Buffer.alloc(0);
  async function* guarded() {
    for await (const chunk of source) {
      const buf = Buffer.from(chunk);
      if (head.length < 5) {
        head = Buffer.concat([head, buf.subarray(0, 5 - head.length)]);
        if (head.length >= 5 && head.toString("latin1") !== "%PDF-") throw new UploadError("This file is not a PDF.", 415);
      }
      size += buf.length;
      if (size > max) throw new UploadError(`File is larger than ${Math.round(max / 1024 / 1024)} MB.`, 413);
      hash.update(buf);
      yield buf;
    }
    if (head.length < 5) throw new UploadError("This file is not a PDF.", 415);
  }

  const tmp = bookKeys.upload(randomUUID());
  const s = storage();
  try {
    await s.put(tmp, Readable.from(guarded()), "application/pdf");
  } catch (e) {
    await s.delete(tmp).catch(() => {});
    if (e instanceof UploadError) throw e;
    // lib-storage wraps errors thrown by the source stream.
    const cause = (e as { cause?: unknown })?.cause;
    if (cause instanceof UploadError) throw cause;
    throw e;
  }

  const sha256 = hash.digest("hex");
  const [existing] = await db.select({ id: books.id }).from(books).where(eq(books.sha256, sha256));
  if (existing) {
    await s.delete(tmp).catch(() => {});
    return { book: (await getBook(existing.id))!, duplicate: true };
  }

  const [row] = await db
    .insert(books)
    .values({
      title: titleFromFileName(opts.fileName),
      fileName: opts.fileName.slice(0, 300),
      sourceUrl: opts.sourceUrl ?? null,
      sizeBytes: size,
      sha256,
      textStatus: "pending",
    })
    .returning();
  try {
    await s.copy(tmp, bookKeys.original(row.id));
    await db.update(books).set({ filePath: bookKeys.original(row.id) }).where(eq(books.id, row.id));
  } catch (e) {
    await db.delete(books).where(eq(books.id, row.id));
    await s.deletePrefix(bookKeys.prefix(row.id)).catch(() => {});
    throw e;
  } finally {
    await s.delete(tmp).catch(() => {});
  }
  return { book: (await getBook(row.id))!, duplicate: false };
}

/** arXiv abstract pages -> PDF links. Other URLs are used as-is. */
export function normalizePdfUrl(raw: string): string {
  const u = new URL(raw.trim());
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new UploadError("Only http(s) URLs are supported.");
  if (/(^|\.)arxiv\.org$/.test(u.hostname)) {
    const m = u.pathname.match(/^\/(abs|pdf|html)\/(.+?)(\.pdf)?\/?$/);
    if (m) return `https://arxiv.org/pdf/${m[2]}`;
  }
  return u.toString();
}

/** Adds a PDF by URL (e.g. arXiv "Save to Reading", MCP add_book_from_url). */
export async function addBookFromUrl(url: string, title?: string | null): Promise<IngestResult> {
  const pdfUrl = normalizePdfUrl(url);
  const [known] = await db.select({ id: books.id }).from(books).where(eq(books.sourceUrl, pdfUrl));
  if (known) return { book: (await getBook(known.id))!, duplicate: true };

  const res = await fetch(pdfUrl, { redirect: "follow", headers: { "user-agent": "command-center/1.0 (+reading)" } });
  if (!res.ok || !res.body) throw new UploadError(`Download failed (HTTP ${res.status}).`, 502);
  const len = Number(res.headers.get("content-length")) || null;
  const fileName = decodeURIComponent(new URL(res.url || pdfUrl).pathname.split("/").pop() || "download") + (/\.pdf$/i.test(pdfUrl) ? "" : ".pdf");
  const out = await ingestPdf(res.body as unknown as AsyncIterable<Uint8Array>, { fileName, sourceUrl: pdfUrl, declaredSize: len });
  if (title && !out.duplicate) {
    await db.update(books).set({ title: title.trim().slice(0, 300), metaEdited: true }).where(eq(books.id, out.book.id));
    return { book: (await getBook(out.book.id))!, duplicate: false };
  }
  return out;
}
