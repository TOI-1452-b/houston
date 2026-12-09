// Reading service layer: UI, API routes and MCP tools all call these functions.
import { and, asc, desc, eq, gte, ilike, isNotNull, isNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { books, highlights, readingGoals, readingPageViews, readingPositions, readingSessions } from "@/db/schema";
import { bookKeys, storage } from "@/lib/storage";
import { addDays, berlinDate, daysBetween, syncTz } from "./time";
import { chooseCoverSpec } from "./cover";

export type Book = typeof books.$inferSelect;

export type BookView = {
  id: number;
  title: string;
  author: string | null;
  pages: number | null;
  page: number;
  percent: number;
  pinned: boolean;
  finished: boolean;
  textStatus: string;
  coverSource: string | null;
  coverSpec: Book["coverSpec"];
  coverUrl: string | null;
  hasFile: boolean;
  sizeBytes: number | null;
  sourceUrl: string | null;
  positionSavedAt: Date | null;
  createdAt: Date;
};

export function percentOf(page: number, pages: number | null, finished: boolean) {
  if (finished) return 100;
  if (!pages) return 0;
  return Math.max(0, Math.min(100, Math.round((page / pages) * 100)));
}

function toView(b: Book, pos?: { page: number; updatedAt: Date } | null): BookView {
  const page = pos?.page ?? 1;
  const finished = !!b.finishedAt;
  return {
    id: b.id,
    title: b.title,
    author: b.author,
    pages: b.pages,
    page,
    percent: pos ? percentOf(page, b.pages, finished) : finished ? 100 : 0,
    pinned: b.pinned,
    finished,
    textStatus: b.textStatus,
    coverSource: b.coverSource,
    coverSpec: b.coverSpec,
    coverUrl: b.coverPath ? `/api/reading/books/${b.id}/cover?v=${b.coverPath.length}` : null,
    hasFile: !!b.filePath,
    sizeBytes: b.sizeBytes,
    sourceUrl: b.sourceUrl,
    positionSavedAt: pos?.updatedAt ?? null,
    createdAt: b.createdAt,
  };
}

const withPos = () =>
  db
    .select({ b: books, p: { page: readingPositions.page, updatedAt: readingPositions.updatedAt } })
    .from(books)
    .leftJoin(readingPositions, eq(readingPositions.bookId, books.id));

/** Library order: pinned first, then unfinished by recent, finished last. */
/**
 * Settings › Storage counts "books" and "papers" (VITA-113). There is no kind column: a PDF
 * under 80 pages, or one saved from a paper site (arXiv, DOI, OpenReview), counts as a paper.
 */
export function isPaper(b: Pick<BookView, "pages" | "sourceUrl">) {
  if (b.sourceUrl && /arxiv\.org|doi\.org|openreview\.net|semanticscholar\.org|acm\.org\/doi|ieeexplore/i.test(b.sourceUrl)) return true;
  return b.pages != null && b.pages < 80;
}

export async function listBooks(): Promise<BookView[]> {
  const rows = await withPos().orderBy(
    desc(books.pinned),
    sql`${books.finishedAt} is not null`,
    desc(sql`coalesce(${readingPositions.updatedAt}, ${books.createdAt})`),
  );
  return rows.map((r) => toView(r.b, r.p));
}

export async function getBook(id: number): Promise<BookView | null> {
  const [r] = await withPos().where(eq(books.id, id));
  return r ? toView(r.b, r.p) : null;
}

export async function getBookRow(id: number): Promise<Book | null> {
  const [b] = await db.select().from(books).where(eq(books.id, id));
  return b ?? null;
}

export async function getPinned(): Promise<BookView | null> {
  const [r] = await withPos().where(eq(books.pinned, true));
  return r ? toView(r.b, r.p) : null;
}

/** Accepts an id, "pinned", or (part of) a title. */
export async function resolveBook(ref: string | number | undefined | null): Promise<BookView | null> {
  if (ref === undefined || ref === null || ref === "" || ref === "pinned") return getPinned();
  if (typeof ref === "number" || /^\d+$/.test(String(ref))) return getBook(Number(ref));
  const q = String(ref).trim();
  const [r] = await withPos()
    .where(or(ilike(books.title, q), ilike(books.title, `%${q}%`)))
    .orderBy(sql`length(${books.title})`)
    .limit(1);
  return r ? toView(r.b, r.p) : null;
}

export async function updateBook(id: number, patch: { title?: string; author?: string | null }) {
  const set: Partial<Book> = { metaEdited: true };
  if (patch.title !== undefined) {
    const t = patch.title.trim();
    if (!t) throw new Error("Title can't be empty.");
    set.title = t.slice(0, 300);
  }
  if (patch.author !== undefined) set.author = patch.author?.trim().slice(0, 200) || null;
  await db.update(books).set(set).where(eq(books.id, id));
  return getBook(id);
}

/** Only one pinned book at a time. */
export async function pinBook(id: number) {
  await db.transaction(async (tx) => {
    await tx.update(books).set({ pinned: false }).where(eq(books.pinned, true));
    await tx.update(books).set({ pinned: true }).where(eq(books.id, id));
  });
  return getBook(id);
}

export async function unpinBook(id?: number) {
  await db
    .update(books)
    .set({ pinned: false })
    .where(id ? eq(books.id, id) : eq(books.pinned, true));
}

/** Deletes the row (positions, sessions, goal, highlights cascade) and every object under books/{id}/. */
export async function deleteBook(id: number) {
  const b = await getBookRow(id);
  if (!b) return false;
  if (b.filePath || b.coverPath) await storage().deletePrefix(bookKeys.prefix(id));
  await db.delete(books).where(eq(books.id, id));
  return true;
}

/* ---------- Position & sessions ---------- */

export async function setPosition(id: number, page: number) {
  const b = await getBookRow(id);
  if (!b) throw new Error("Book not found.");
  const p = Math.max(1, Math.min(b.pages ?? Number.MAX_SAFE_INTEGER, Math.round(page)));
  const now = new Date();
  await db
    .insert(readingPositions)
    .values({ bookId: id, page: p, updatedAt: now })
    .onConflictDoUpdate({ target: readingPositions.bookId, set: { page: p, updatedAt: now } });
  if (b.pages && p >= b.pages && !b.finishedAt) await db.update(books).set({ finishedAt: now }).where(eq(books.id, id));
  return { page: p, savedAt: now, finished: !!b.pages && p >= b.pages };
}

async function addPages(id: number, date: string, n: number) {
  await db
    .insert(readingSessions)
    .values({ bookId: id, date, pagesRead: n })
    .onConflictDoUpdate({
      target: [readingSessions.bookId, readingSessions.date],
      set: { pagesRead: sql`${readingSessions.pagesRead} + ${n}` },
    });
}

/** Called by the reader when a page stayed open >= 20 s. Each page counts once per day. */
export async function recordPageRead(id: number, page: number) {
  await syncTz();
  const date = berlinDate();
  const ins = await db.insert(readingPageViews).values({ bookId: id, date, page }).onConflictDoNothing().returning();
  if (ins.length) await addPages(id, date, 1);
  return { counted: ins.length > 0 };
}

/** "I read 15 pages on paper today": counts for streak and goal. Moves the position forward too. */
export async function logReadingSession(id: number, pages: number, date?: string, advancePosition = true) {
  await syncTz();
  const n = Math.max(1, Math.min(2000, Math.round(pages)));
  const day = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : berlinDate();
  await addPages(id, day, n);
  if (advancePosition) {
    const b = await getBook(id);
    if (b) await setPosition(id, b.page + n);
  }
  return { date: day, pages: n };
}

/* ---------- Goal ---------- */

export type GoalInput = { finishBy?: string | null; pagesPerPeriod?: number | null; period?: "week" | "month" | null };

export async function setGoal(id: number, g: GoalInput) {
  await syncTz();
  const b = await getBook(id);
  if (!b) throw new Error("Book not found.");
  const byDate = !!g.finishBy;
  if (byDate && !/^\d{4}-\d{2}-\d{2}$/.test(g.finishBy!)) throw new Error("finishBy must be YYYY-MM-DD.");
  if (!byDate && !(g.pagesPerPeriod && g.pagesPerPeriod > 0 && (g.period === "week" || g.period === "month")))
    throw new Error("Give either finishBy, or pagesPerPeriod with period week or month.");
  const row = {
    bookId: id,
    finishBy: byDate ? g.finishBy! : null,
    pagesPerPeriod: byDate ? null : Math.round(g.pagesPerPeriod!),
    period: byDate ? null : g.period!,
    startedOn: berlinDate(),
    startPage: b.page,
  };
  await db.insert(readingGoals).values(row).onConflictDoUpdate({ target: readingGoals.bookId, set: row });
  return goalStatus(id);
}

export async function clearGoal(id: number) {
  await db.delete(readingGoals).where(eq(readingGoals.bookId, id));
}

export type GoalStatus = {
  mode: "date" | "week" | "month";
  finishBy: string | null;
  pagesPerPeriod: number | null;
  /** Pages per day needed to stay on plan. */
  neededPerDay: number;
  /** Positive = ahead, negative = behind (pages). */
  delta: number;
  label: string;
  /** One status for every view (page, overview tile, MCP): never "on track" for a finished book. */
  status: "ahead" | "on track" | "behind" | "finished";
};

export async function goalStatus(id: number): Promise<GoalStatus | null> {
  await syncTz();
  const [g] = await db.select().from(readingGoals).where(eq(readingGoals.bookId, id));
  const b = await getBook(id);
  if (!g || !b) return null;
  return computeGoal(g, b.page, b.pages ?? 0, berlinDate(), b.finished);
}

export function computeGoal(
  g: { finishBy: string | null; pagesPerPeriod: number | null; period: string | null; startedOn: string | null; startPage: number | null },
  page: number,
  pages: number,
  today: string,
  finished = false,
): GoalStatus {
  const started = g.startedOn ?? today;
  const startPage = g.startedOn ? (g.startPage ?? 1) : page;
  const elapsed = Math.max(0, daysBetween(started, today));
  // A book marked finished needs nothing more, even if the reader was reopened at page 1.
  const remaining = finished ? 0 : Math.max(0, pages - page);
  let needed: number;
  let expected: number;
  let mode: GoalStatus["mode"];
  if (g.finishBy) {
    mode = "date";
    const daysLeft = Math.max(1, daysBetween(today, g.finishBy) + 1);
    needed = remaining / daysLeft;
    const total = Math.max(1, daysBetween(started, g.finishBy) + 1);
    expected = startPage + ((pages - startPage) * elapsed) / total;
  } else {
    mode = g.period === "month" ? "month" : "week";
    const per = g.pagesPerPeriod ?? 0;
    needed = remaining === 0 ? 0 : per / (mode === "week" ? 7 : 30);
    expected = startPage + needed * elapsed;
  }
  const done = finished || (pages > 0 && remaining === 0);
  const delta = done ? 0 : Math.round(page - Math.min(pages || Infinity, expected));
  const status: GoalStatus["status"] = done ? "finished" : delta > 0 ? "ahead" : delta < 0 ? "behind" : "on track";
  const label = done ? "finished" : delta > 0 ? `+${delta} pages ahead` : delta < 0 ? `${-delta} pages behind` : "on track";
  return {
    mode,
    finishBy: g.finishBy,
    pagesPerPeriod: g.pagesPerPeriod,
    // Never "0 pages a day" while pages are left: round up to the smallest step instead.
    neededPerDay: done ? 0 : needed > 0 ? Math.max(0.1, Math.round(needed * 10) / 10) : 0,
    delta,
    label,
    status,
  };
}

/* ---------- Stats: KPIs, streak, heatmap ---------- */

export async function pagesPerDay(days: number): Promise<{ date: string; pages: number }[]> {
  await syncTz();
  const today = berlinDate();
  const from = addDays(today, -(days - 1));
  const rows = await db
    .select({ date: readingSessions.date, pages: sql<number>`sum(${readingSessions.pagesRead})::int` })
    .from(readingSessions)
    .where(gte(readingSessions.date, from))
    .groupBy(readingSessions.date);
  const m = new Map(rows.map((r) => [r.date, r.pages]));
  return Array.from({ length: days }, (_, i) => {
    const d = addDays(from, i);
    return { date: d, pages: m.get(d) ?? 0 };
  });
}

/** Consecutive days with at least one session, ending today (or yesterday if nothing read yet today). */
export async function streak(): Promise<number> {
  await syncTz();
  const today = berlinDate();
  const rows = await db
    .selectDistinct({ date: readingSessions.date })
    .from(readingSessions)
    .where(and(gte(readingSessions.date, addDays(today, -800)), sql`${readingSessions.pagesRead} > 0`))
    .orderBy(desc(readingSessions.date));
  const set = new Set(rows.map((r) => r.date));
  let d = set.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (set.has(d)) {
    n++;
    d = addDays(d, -1);
  }
  return n;
}

export async function finishedThisYear(): Promise<number> {
  await syncTz();
  const year = berlinDate().slice(0, 4);
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(books)
    .where(and(isNotNull(books.finishedAt), sql`to_char(${books.finishedAt} at time zone 'Europe/Berlin', 'YYYY') = ${year}`));
  return r?.n ?? 0;
}

export type ReadingStats = {
  pinned: (BookView & { goal: GoalStatus | null }) | null;
  pinnedPercent: number | null;
  /** The book to suggest when the pinned one is finished (or nothing is pinned): first unfinished one in library order. */
  nextBook: { id: number; title: string } | null;
  neededPerDay: number | null;
  streak: number;
  finishedThisYear: number;
  year: string;
  heatmap: { date: string; pages: number }[];
  pagesToday: number;
};

export async function readingStats(): Promise<ReadingStats> {
  await syncTz();
  const [pinned, s, f, heat, next] = await Promise.all([
    getPinned(),
    streak(),
    finishedThisYear(),
    pagesPerDay(28),
    withPos()
      .where(and(eq(books.pinned, false), isNull(books.finishedAt)))
      .orderBy(desc(sql`coalesce(${readingPositions.updatedAt}, ${books.createdAt})`))
      .limit(1),
  ]);
  const goal = pinned ? await goalStatus(pinned.id) : null;
  return {
    pinned: pinned ? { ...pinned, goal } : null,
    pinnedPercent: pinned?.percent ?? null,
    nextBook: next[0] ? { id: next[0].b.id, title: next[0].b.title } : null,
    neededPerDay: goal?.neededPerDay ?? null,
    streak: s,
    finishedThisYear: f,
    year: berlinDate().slice(0, 4),
    heatmap: heat,
    pagesToday: heat[heat.length - 1]?.pages ?? 0,
  };
}

/* ---------- Highlights ---------- */

export async function listHighlights(bookId?: number) {
  return db
    .select({ id: highlights.id, bookId: highlights.bookId, page: highlights.page, text: highlights.text, createdAt: highlights.createdAt, book: books.title })
    .from(highlights)
    .innerJoin(books, eq(books.id, highlights.bookId))
    .where(bookId ? eq(highlights.bookId, bookId) : undefined)
    .orderBy(asc(highlights.page), asc(highlights.id));
}

export async function addHighlight(bookId: number, page: number, text: string) {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) throw new Error("Highlight text is empty.");
  const [h] = await db.insert(highlights).values({ bookId, page: Math.max(1, Math.round(page)), text: t.slice(0, 4000) }).returning();
  return h;
}

export async function deleteHighlight(id: number) {
  const r = await db.delete(highlights).where(eq(highlights.id, id)).returning({ id: highlights.id });
  return r.length > 0;
}

/* ---------- Cover controls ---------- */

export async function usePage1Cover(id: number) {
  const b = await getBookRow(id);
  if (!b) throw new Error("Book not found.");
  if (!b.coverPath) throw new Error("Page 1 hasn't been rendered yet (the PDF is still being processed or has no file).");
  await db.update(books).set({ coverSource: "page1" }).where(eq(books.id, id));
  return getBook(id);
}

/** Generates a (new) cover spec. Uses Claude when an Anthropic key is set. */
export async function generateCover(id: number, regenerate = true) {
  const b = await getBookRow(id);
  if (!b) throw new Error("Book not found.");
  const variant = regenerate ? Math.floor(Math.random() * 1_000_000) + 1 : 0;
  const spec = await chooseCoverSpec(b.title, b.author, variant);
  await db.update(books).set({ coverSource: "generated", coverSpec: spec }).where(eq(books.id, id));
  return getBook(id);
}
