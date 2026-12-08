// Text access for MCP (VITA-116): pages.jsonl and outline.json from RustFS.
import { bookKeys, storage } from "@/lib/storage";
import type { OutlineEntry } from "./pdf";

const cache = new Map<number, { etag: string; pages: string[] }>();

/** All page texts (index 0 = page 1). Small in-memory cache keyed by object etag. */
export async function getPagesText(bookId: number): Promise<string[] | null> {
  const s = storage();
  const head = await s.head(bookKeys.pages(bookId));
  if (!head) return null;
  const hit = cache.get(bookId);
  if (hit && hit.etag === head.etag) return hit.pages;
  const buf = await s.getBuffer(bookKeys.pages(bookId));
  if (!buf) return null;
  const pages: string[] = [];
  for (const line of buf.toString("utf8").split("\n")) {
    if (!line) continue;
    const { page, text } = JSON.parse(line) as { page: number; text: string };
    pages[page - 1] = text;
  }
  if (cache.size > 4) cache.delete(cache.keys().next().value!);
  cache.set(bookId, { etag: head.etag ?? "", pages });
  return pages;
}

export type Chapter = OutlineEntry & { index: number };

/** Chapters from the PDF outline; without an outline, blocks of 20 pages. */
export async function getOutline(bookId: number, pageCount: number | null): Promise<{ source: "pdf" | "blocks"; chapters: Chapter[] }> {
  const buf = await storage().getBuffer(bookKeys.outline(bookId)).catch(() => null);
  const parsed = buf ? (JSON.parse(buf.toString("utf8")) as { pages: number; chapters: OutlineEntry[] }) : null;
  const total = parsed?.pages ?? pageCount ?? 0;
  if (parsed?.chapters.length) return { source: "pdf", chapters: parsed.chapters.map((c, i) => ({ ...c, index: i + 1 })) };
  const chapters: Chapter[] = [];
  for (let start = 1, i = 1; start <= total; start += 20, i++)
    chapters.push({ index: i, title: `Pages ${start}–${Math.min(total, start + 19)}`, level: 1, startPage: start, endPage: Math.min(total, start + 19) });
  return { source: "blocks", chapters };
}

/** Text of a page range with page markers. */
export function withMarkers(pages: string[], from: number, to: number): string {
  const out: string[] = [];
  for (let p = from; p <= to; p++) out.push(`--- p. ${p} ---\n${pages[p - 1] ?? ""}`);
  return out.join("\n\n");
}
