// pdf.js in Node (worker + server). Loaded lazily; the worker module is registered on
// globalThis so it also works when bundled (no separate worker file needed).
import { existsSync } from "node:fs";
import { join, sep } from "node:path";
import type * as PdfJs from "pdfjs-dist/legacy/build/pdf.mjs";

type PdfLib = typeof PdfJs;
let lib: Promise<PdfLib> | null = null;

export function pdfjs(): Promise<PdfLib> {
  if (!lib) {
    lib = (async () => {
      const g = globalThis as unknown as { pdfjsWorker?: unknown };
      if (!g.pdfjsWorker) g.pdfjsWorker = await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
      return import("pdfjs-dist/legacy/build/pdf.mjs");
    })();
  }
  return lib;
}

/** Standard 14 fonts (Times, Helvetica …) so text renders on covers. Traced into the standalone build via next.config. */
function standardFontDataUrl(): string | undefined {
  const dir = join(process.cwd(), "node_modules", "pdfjs-dist", "standard_fonts") + sep;
  return existsSync(dir) ? dir : undefined;
}

export async function openPdf(data: Uint8Array) {
  const p = await pdfjs();
  return p.getDocument({ data, useSystemFonts: false, disableFontFace: true, verbosity: 0, standardFontDataUrl: standardFontDataUrl() }).promise;
}

export type PdfDoc = Awaited<ReturnType<typeof openPdf>>;

export type OutlineEntry = { title: string; level: number; startPage: number; endPage: number };

/** Chapters from the PDF outline (two levels) with page ranges. Empty if the PDF has none. */
export async function readOutline(doc: PdfDoc): Promise<OutlineEntry[]> {
  const raw = await doc.getOutline().catch(() => null);
  if (!raw?.length) return [];
  const flat: { title: string; level: number; page: number }[] = [];
  const resolve = async (dest: unknown): Promise<number | null> => {
    try {
      const arr = typeof dest === "string" ? await doc.getDestination(dest) : (dest as unknown[] | null);
      if (!arr?.length) return null;
      const ref = arr[0];
      const idx = typeof ref === "number" ? ref : await doc.getPageIndex(ref as never);
      return idx + 1;
    } catch {
      return null;
    }
  };
  type Item = { title: string; dest: unknown; items?: Item[] };
  const walk = async (items: Item[], level: number) => {
    for (const it of items) {
      const page = await resolve(it.dest);
      if (page) flat.push({ title: it.title.trim(), level, page });
      if (level < 2 && it.items?.length) await walk(it.items, level + 1);
    }
  };
  await walk(raw as unknown as Item[], 1);
  // Page ranges: a chapter ends where the next entry at the same or a higher level starts.
  return flat.map((e, i) => {
    let end = doc.numPages;
    for (let j = i + 1; j < flat.length; j++)
      if (flat[j].level <= e.level) {
        end = Math.max(e.page, flat[j].page - 1);
        break;
      }
    return { title: e.title, level: e.level, startPage: e.page, endPage: end };
  });
}

/** Plain text of one page, lines joined by newlines. */
export async function pageText(doc: PdfDoc, n: number): Promise<string> {
  const page = await doc.getPage(n);
  const tc = await page.getTextContent();
  let out = "";
  for (const it of tc.items as { str?: string; hasEOL?: boolean }[]) {
    if (typeof it.str !== "string") continue;
    out += it.str + (it.hasEOL ? "\n" : "");
  }
  page.cleanup();
  return out.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Best guess for a title when the PDF has no metadata: the largest text on page 1. */
export async function guessTitle(doc: PdfDoc): Promise<string | null> {
  try {
    const page = await doc.getPage(1);
    const tc = await page.getTextContent();
    const all = (tc.items as { str?: string; transform?: number[]; height?: number; hasEOL?: boolean }[]).filter((i) => typeof i.str === "string");
    const items = all.filter((i) => i.str!.trim());
    if (!items.length) return null;
    const size = (i: (typeof items)[number]) => Math.round(Math.abs(i.transform?.[3] ?? i.height ?? 0));
    const max = Math.max(...items.map(size));
    if (max < 12) return null;
    // Start at the first big item and keep going while items stay big (small caps are ~70-80 % size).
    const parts: string[] = [];
    let started = false;
    for (const i of all) {
      if (!i.str!.trim()) {
        if (started) parts.push(" ");
        continue;
      }
      const big = size(i) >= max * 0.68;
      if (!started && size(i) >= max - 1) started = true;
      if (!started) continue;
      if (!big) break;
      parts.push(i.str! + (i.hasEOL ? " " : ""));
    }
    let title = parts.join("").replace(/\s+/g, " ").replace(/(\w)- (\w)/g, "$1-$2").trim();
    if (title === title.toUpperCase()) title = title.toLowerCase().replace(/(^|[\s:(-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
    page.cleanup();
    return title.length >= 4 && title.length <= 250 ? title : null;
  } catch {
    return null;
  }
}
