// Owned by milestone "5 · Reading". MCP tools for the Reading module (VITA-103 reading_progress /
// set_reading_goal, VITA-111 library + reader, VITA-116 stored PDFs: list_files, outline, text, summaries).
// Tools here are only listed while the module is active (see src/mcp/server.ts).
import { z } from "zod";
import * as svc from "@/server/reading/books";
import { addBookFromUrl } from "@/server/reading/upload";
import { getOutline, getPagesText, withMarkers } from "@/server/reading/text";
import { claimJobUsage, summarizeFile, summaryStatus } from "@/server/reading/summarize";
import { requireRef } from "../guardrails";
import type { ToolDef } from "../types";

const bookRef = z
  .union([z.number(), z.string()])
  .optional()
  .describe('Book id, (part of) the title, or "pinned". Default: the pinned book.');

/** id, "pinned" or a unique (part of a) title; ambiguous titles return candidates (VITA-107). */
async function need(ref: unknown) {
  if (typeof ref === "string" && ref.trim() && ref !== "pinned" && !/^#?\d+$/.test(ref.trim())) {
    const all = await svc.listBooks();
    const hit = requireRef(ref, all.map((b) => ({ id: b.id, name: b.title })), "book");
    return (await svc.getBook(Number(hit.id)))!;
  }
  const b = await svc.resolveBook(typeof ref === "string" ? ref.replace(/^#/, "") : (ref as number | undefined));
  if (!b) throw new Error(ref ? `No book matches "${String(ref)}". Call list_books.` : "No pinned book. Pass a book id or title.");
  return b;
}

/** Typed wrapper so each handler gets its own input type. */
const tool = <S extends z.ZodRawShape>(t: ToolDef<S>) => t as unknown as ToolDef;

const link = (id: number, page?: number) => `/reading?book=${id}${page ? `&page=${page}` : ""}`;

function bookOut(b: svc.BookView, goal?: svc.GoalStatus | null) {
  return {
    id: b.id,
    title: b.title,
    author: b.author,
    page: b.page,
    pages: b.pages,
    percent: b.percent,
    pinned: b.pinned,
    finished: b.finished,
    textStatus: b.textStatus,
    coverSource: b.coverSource,
    coverBy: b.coverSource === "generated" ? (b.coverSpec?.by ?? "auto") : b.coverSource ? "page1" : null,
    ...(goal !== undefined ? { goal } : {}),
    sourceUrl: b.sourceUrl,
    link: link(b.id, b.page),
  };
}

/**
 * Anthropic usage to log in mcp_calls (VITA-116): only for the call that first sees a finished
 * job, so polling or cache hits don't count the same tokens twice.
 */
async function usageOf(r: { status: string; jobId?: number }) {
  if (r.status !== "done" || !r.jobId) return undefined;
  return (await claimJobUsage(r.jobId)) ?? undefined;
}

/** Same numbers as the overview tile. */
async function progress() {
  const s = await svc.readingStats();
  if (!s.pinned) return { pinned: null, streak: s.streak, finishedThisYear: s.finishedThisYear };
  return {
    pinned: bookOut(s.pinned, s.pinned.goal),
    neededPerDay: s.neededPerDay,
    goalStatus: s.pinned.goal?.label ?? null,
    streak: s.streak,
    finishedThisYear: s.finishedThisYear,
    pagesToday: s.pagesToday,
  };
}

export const readingTools: ToolDef[] = [
  /* ---- VITA-103 core ---- */
  tool({
    name: "reading_progress",
    description: "Pinned book: page, percent, goal status (pages/day needed, ahead/behind), streak. Same numbers as the overview tile.",
    input: {},
    readOnly: true,
    handler: async () => {
      const p = await progress();
      return { data: p, link: p.pinned ? link(p.pinned.id, p.pinned.page) : "/reading" };
    },
  }),
  tool({
    name: "get_reading_stats",
    description: "Reading KPIs (pinned %, pages/day needed, streak, finished this year) plus the 28-day heatmap (pages per day).",
    input: {},
    readOnly: true,
    handler: async () => {
      const s = await svc.readingStats();
      return {
        data: {
          pinnedPercent: s.pinnedPercent,
          neededPerDay: s.neededPerDay,
          streak: s.streak,
          finishedThisYear: s.finishedThisYear,
          year: s.year,
          heatmap: s.heatmap,
        },
        link: "/reading",
      };
    },
  }),

  /* ---- Library ---- */
  tool({
    name: "list_books",
    description: "Library: all books with page, percent, pinned, finished.",
    input: {},
    readOnly: true,
    handler: async () => ({ data: (await svc.listBooks()).map((b) => bookOut(b)), link: "/reading" }),
  }),
  tool({
    name: "get_book",
    description: "One book with page, percent, goal and cover source.",
    input: { book: bookRef },
    readOnly: true,
    handler: async ({ book }) => {
      const b = await need(book);
      return { data: bookOut(b, await svc.goalStatus(b.id)), link: link(b.id) };
    },
  }),
  tool({
    name: "add_book_from_url",
    description: "Add a PDF by URL (e.g. an arXiv abs or pdf link). Direct file upload stays in the UI. Optional title.",
    input: { url: z.string().url(), title: z.string().optional() },
    handler: async ({ url, title }) => {
      const r = await addBookFromUrl(url, title);
      return {
        data: { ...bookOut(r.book), duplicate: r.duplicate, note: r.duplicate ? "Already in the library." : "Added. Text and cover are processed in the background." },
        link: link(r.book.id),
        ...(r.duplicate ? {} : { activity: `Book added by Claude · MCP: ${r.book.title}` }),
      };
    },
  }),
  tool({
    name: "update_book",
    description: "Fix the title and/or author of a book.",
    input: { book: bookRef, title: z.string().min(1).optional(), author: z.string().optional() },
    handler: async ({ book, title, author }) => {
      const b = await need(book);
      const u = await svc.updateBook(b.id, { title, author });
      return { data: u && bookOut(u), link: link(b.id), activity: `Book details changed by Claude · MCP: ${u?.title ?? b.title}` };
    },
  }),
  tool({
    name: "pin_book",
    description: "Pin a book (only one pinned book at a time; the previous one is unpinned).",
    input: { book: z.union([z.number(), z.string()]).describe("Book id or title") },
    handler: async ({ book }) => {
      const b = await need(book);
      const u = await svc.pinBook(b.id);
      return { data: u && bookOut(u), link: link(b.id), activity: `Book pinned by Claude · MCP: ${b.title}` };
    },
  }),
  tool({
    name: "unpin_book",
    description: "Unpin the pinned book (or the given one).",
    input: { book: z.union([z.number(), z.string()]).optional() },
    handler: async ({ book }) => {
      const b = book ? await need(book) : null;
      await svc.unpinBook(b?.id);
      return { data: { ok: true }, link: "/reading", activity: `Book unpinned by Claude · MCP${b ? `: ${b.title}` : ""}` };
    },
  }),
  tool({
    name: "set_reading_position",
    description: "Jump to a page (same as turning pages in the reader). Shows in the reader on next open.",
    input: { book: bookRef, page: z.number().int().min(1) },
    handler: async ({ book, page }) => {
      const b = await need(book);
      const r = await svc.setPosition(b.id, page);
      return {
        data: { book: b.title, page: r.page, pages: b.pages, finished: r.finished },
        link: link(b.id, r.page),
        activity: `Reading position set by Claude · MCP: ${b.title}, page ${r.page}`,
      };
    },
  }),
  tool({
    name: "log_reading_session",
    description: 'Log pages read outside the reader ("I read 15 pages on paper today"). Counts for streak and goal and moves the position forward.',
    input: {
      book: bookRef,
      pages: z.number().int().min(1).max(2000),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD, default today (Europe/Berlin)"),
      advancePosition: z.boolean().optional().describe("Default true"),
    },
    handler: async ({ book, pages, date, advancePosition }) => {
      const b = await need(book);
      const r = await svc.logReadingSession(b.id, pages, date, advancePosition ?? true);
      return {
        data: { book: b.title, ...r, streak: await svc.streak() },
        link: link(b.id),
        activity: `Reading session logged by Claude · MCP: ${pages} pages of ${b.title}`,
      };
    },
  }),
  tool({
    name: "set_reading_goal",
    description: "Goal for a book: finishBy (YYYY-MM-DD) OR pagesPerPeriod + period (week | month).",
    input: {
      book: bookRef,
      finishBy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      pagesPerPeriod: z.number().int().min(1).optional(),
      period: z.enum(["week", "month"]).optional(),
    },
    handler: async ({ book, finishBy, pagesPerPeriod, period }) => {
      const b = await need(book);
      return {
        data: { book: b.title, goal: await svc.setGoal(b.id, { finishBy, pagesPerPeriod, period }) },
        link: link(b.id),
        activity: `Reading goal set by Claude · MCP: ${b.title}`,
      };
    },
  }),
  tool({
    name: "clear_reading_goal",
    description: "Remove the goal of a book.",
    input: { book: bookRef },
    handler: async ({ book }) => {
      const b = await need(book);
      await svc.clearGoal(b.id);
      return { data: { ok: true }, link: link(b.id), activity: `Reading goal cleared by Claude · MCP: ${b.title}` };
    },
  }),

  /* ---- Highlights ---- */
  tool({
    name: "list_highlights",
    description: "Highlights (text + page) of a book, or of all books if book is omitted and nothing is pinned.",
    input: { book: z.union([z.number(), z.string()]).optional().describe('Book id, title, "pinned" or "all"') },
    readOnly: true,
    handler: async ({ book }) => {
      const b = book === "all" ? null : await svc.resolveBook(book as string | number | undefined);
      const rows = await svc.listHighlights(b?.id);
      return {
        data: rows.map((h) => ({ id: h.id, book: h.book, bookId: h.bookId, page: h.page, text: h.text, link: link(h.bookId, h.page) })),
        link: b ? link(b.id) : "/reading",
      };
    },
  }),
  tool({
    name: "add_highlight",
    description: "Save a highlight (text) on a page of a book.",
    input: { book: bookRef, page: z.number().int().min(1), text: z.string().min(1) },
    handler: async ({ book, page, text }) => {
      const b = await need(book);
      const h = await svc.addHighlight(b.id, page, text);
      return { data: { id: h.id, page: h.page }, link: link(b.id, page), activity: `Highlight added by Claude · MCP: ${b.title}, p. ${page}` };
    },
  }),
  tool({
    name: "delete_highlight",
    description: "Delete a highlight by id (from list_highlights).",
    input: { id: z.number().int() },
    destructive: true,
    preview: async ({ id }) => {
      const h = (await svc.listHighlights()).find((x) => x.id === id);
      if (!h) return { error: `No highlight ${id}. Call list_highlights.` };
      return { data: { highlight: { id: h.id, book: h.book, page: h.page, text: h.text } }, link: link(h.bookId, h.page) };
    },
    handler: async ({ id }) => {
      const h = (await svc.listHighlights()).find((x) => x.id === id);
      if (!h) return { error: `No highlight ${id}. Call list_highlights.` };
      await svc.deleteHighlight(id);
      return { data: { deleted: { id, book: h.book, page: h.page } }, link: link(h.bookId), activity: `Highlight deleted by Claude · MCP: ${h.book}, p. ${h.page}` };
    },
  }),

  /* ---- Cover ---- */
  tool({
    name: "regenerate_cover",
    description: "Generate a new cover (Claude picks color and shape when an Anthropic key is set).",
    input: { book: bookRef },
    handler: async ({ book }) => {
      const b = await need(book);
      const u = await svc.generateCover(b.id, true);
      return { data: { coverSource: u?.coverSource, coverSpec: u?.coverSpec }, link: link(b.id), activity: `Cover regenerated by Claude · MCP: ${b.title}` };
    },
  }),
  tool({
    name: "use_page1_cover",
    description: "Use the rendered page 1 as the cover.",
    input: { book: bookRef },
    handler: async ({ book }) => {
      const b = await need(book);
      await svc.usePage1Cover(b.id);
      return { data: { coverSource: "page1" }, link: link(b.id), activity: `Cover set to page 1 by Claude · MCP: ${b.title}` };
    },
  }),
  tool({
    name: "delete_book",
    description: "Delete a book: the PDF, derived files, position, sessions, goal and highlights.",
    input: { book: z.union([z.number(), z.string()]).describe("Book id or exact title") },
    destructive: true,
    preview: async ({ book }) => {
      const b = await need(book);
      const highlights = (await svc.listHighlights(b.id)).length;
      return {
        data: {
          book: { id: b.id, title: b.title, author: b.author, pages: b.pages, page: b.page, pinned: b.pinned },
          alsoDeletes: { pdfAndDerivedFiles: b.hasFile, highlights, positionSessionsAndGoal: true },
        },
        link: link(b.id),
      };
    },
    handler: async ({ book }) => {
      const b = await need(book);
      await svc.deleteBook(b.id);
      return { data: { deleted: b.title }, link: "/reading", activity: `Book deleted by Claude · MCP: ${b.title}` };
    },
  }),

  /* ---- VITA-116: stored PDFs ---- */
  tool({
    name: "list_files",
    description: "All stored PDFs: id, title, author, pages, size, text_status (ready | no_text | pending | failed), pinned, added at.",
    input: {},
    readOnly: true,
    handler: async () => ({
      data: (await svc.listBooks())
        .filter((b) => b.hasFile)
        .map((b) => ({
          id: b.id,
          title: b.title,
          author: b.author,
          pages: b.pages,
          sizeMb: b.sizeBytes ? Math.round((b.sizeBytes / 1024 / 1024) * 10) / 10 : null,
          textStatus: b.textStatus,
          pinned: b.pinned,
          addedAt: b.createdAt.toISOString(),
          sourceUrl: b.sourceUrl,
          resource: `cc://files/${b.id}`,
          link: link(b.id),
        })),
      link: "/reading",
    }),
  }),
  tool({
    name: "get_file_outline",
    description: "Chapters with page ranges (from the PDF outline; otherwise blocks of 20 pages). file: id, title or \"pinned\".",
    input: { file: bookRef },
    readOnly: true,
    handler: async ({ file }) => {
      const b = await need(file);
      const o = await getOutline(b.id, b.pages);
      return { data: { id: b.id, title: b.title, pages: b.pages, outlineSource: o.source, chapters: o.chapters }, link: link(b.id) };
    },
  }),
  tool({
    name: "get_file_text",
    description: "Text of a page range with page markers, max 20 pages per call. file: id, title or \"pinned\".",
    input: { file: bookRef, fromPage: z.number().int().min(1), toPage: z.number().int().min(1).optional() },
    readOnly: true,
    handler: async ({ file, fromPage, toPage }) => {
      const b = await need(file);
      if (b.textStatus === "no_text") return { error: "This PDF is a scan without a text layer; there is no text (OCR is not supported yet)." };
      if (b.textStatus === "pending") return { error: "The PDF is still being processed. Try again in a minute." };
      const pages = await getPagesText(b.id);
      if (!pages) return { error: "No extracted text for this file." };
      const total = pages.length;
      const from = Math.min(fromPage, total);
      const to = Math.min(total, toPage ?? from, from + 19);
      return {
        data: { id: b.id, title: b.title, from, to, totalPages: total, more: to < total ? `Next: fromPage ${to + 1}` : null, text: withMarkers(pages, from, to) },
        link: link(b.id, from),
      };
    },
  }),
  tool({
    name: "summarize_file",
    description:
      "Summarize a stored PDF. scope: whole | chapter (give chapter number or title from get_file_outline) | pages (fromPage/toPage). " +
      "length: short | medium | detailed. Optional focus (\"only the method\"). With an Anthropic key: done server-side and cached; " +
      "long jobs return a jobId for get_summary_status. Without a key: returns the outline + first chunk to summarize yourself.",
    input: {
      file: bookRef,
      scope: z.enum(["whole", "chapter", "pages"]).default("whole"),
      chapter: z.union([z.number(), z.string()]).optional(),
      fromPage: z.number().int().min(1).optional(),
      toPage: z.number().int().min(1).optional(),
      length: z.enum(["short", "medium", "detailed"]).default("medium"),
      focus: z.string().max(300).optional(),
    },
    readOnly: true,
    handler: async ({ file, scope, chapter, fromPage, toPage, length, focus }) => {
      const b = await need(file);
      const r = await summarizeFile(b.id, { scope: scope ?? "whole", chapter, fromPage, toPage, length: length ?? "medium", focus });
      if (r.status === "unavailable") return { error: r.message };
      if (r.status === "running")
        return { data: { ...r, note: "Still running. Call get_summary_status with this jobId in ~20 s." }, link: link(b.id) };
      return { data: { file: { id: b.id, title: b.title }, ...r }, link: link(b.id), usage: await usageOf(r) };
    },
  }),
  tool({
    name: "get_summary_status",
    description: "Progress or result of a long-running summarize_file job.",
    input: { jobId: z.number().int() },
    readOnly: true,
    handler: async ({ jobId }) => {
      const r = await summaryStatus(jobId);
      if (r.status === "failed") return { error: `Summary failed: ${r.error}` };
      return { data: r, link: "bookId" in r && r.bookId ? link(r.bookId) : "/reading", usage: await usageOf(r) };
    },
  }),
];
