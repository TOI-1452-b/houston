// Owned by milestone "5 · Reading" (VITA-100, 101, 102, 111, 115, 116).
// PDFs and everything derived from them live in RustFS (see src/lib/storage.ts); Postgres only holds metadata.
import { boolean, date, index, integer, jsonb, pgTable, primaryKey, real, serial, text, timestamp, uniqueIndex, bigint } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/** Generated cover (VITA-102): ground color + one accent shape, rendered in the dashboard style. */
export type CoverSpec = {
  bg: string;
  accent: string;
  shape: "circle" | "ring" | "bar" | "square" | "arc" | "dot";
  /** Who chose it: Claude (with an Anthropic key) or the deterministic fallback. */
  by: "claude" | "auto";
};

export const books = pgTable(
  "books",
  {
    id: serial("id").primaryKey(),
    title: text("title").notNull(),
    author: text("author"),
    filePath: text("file_path"), // object key in RustFS: books/{id}/original.pdf
    fileName: text("file_name"),
    sourceUrl: text("source_url"), // when added by URL (arXiv etc.)
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    sha256: text("sha256"),
    pages: integer("pages"),
    pinned: boolean("pinned").notNull().default(false),
    /** Title/author were edited by the user; the worker must not overwrite them with PDF metadata. */
    metaEdited: boolean("meta_edited").notNull().default(false),
    coverPath: text("cover_path"), // books/{id}/cover.webp (page 1 render)
    coverSource: text("cover_source"), // page1 | generated
    coverSpec: jsonb("cover_spec").$type<CoverSpec>(),
    /** Heuristic from the worker: page 1 looks like a real cover. */
    page1IsCover: boolean("page1_is_cover"),
    textStatus: text("text_status").notNull().default("pending"), // pending | ready | no_text | failed
    textError: text("text_error"),
    finishedAt: timestamp("finished_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    // Only one pinned book at a time.
    uniqueIndex("books_one_pinned_idx").on(t.pinned).where(sql`${t.pinned} = true`),
    index("books_sha256_idx").on(t.sha256),
  ],
);

export const readingPositions = pgTable("reading_positions", {
  bookId: integer("book_id")
    .primaryKey()
    .references(() => books.id, { onDelete: "cascade" }),
  page: integer("page").notNull().default(1),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** Pages read per book per day (date in Europe/Berlin). Feeds streak, heatmap and goal. */
export const readingSessions = pgTable(
  "reading_sessions",
  {
    id: serial("id").primaryKey(),
    bookId: integer("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    pagesRead: integer("pages_read").notNull().default(0),
  },
  (t) => [uniqueIndex("reading_sessions_book_date_idx").on(t.bookId, t.date), index("reading_sessions_date_idx").on(t.date)],
);

/** Pages that stayed open >= 20 s, so the same page isn't counted twice on one day. */
export const readingPageViews = pgTable(
  "reading_page_views",
  {
    bookId: integer("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    page: integer("page").notNull(),
  },
  (t) => [primaryKey({ columns: [t.bookId, t.date, t.page] })],
);

export const readingGoals = pgTable("reading_goals", {
  bookId: integer("book_id")
    .primaryKey()
    .references(() => books.id, { onDelete: "cascade" }),
  finishBy: date("finish_by"),
  pagesPerPeriod: integer("pages_per_period"),
  period: text("period"), // week | month (null = until date)
  /** Baseline for "ahead / behind": when the goal was set and on which page. */
  startedOn: date("started_on"),
  startPage: integer("start_page"),
});

export const highlights = pgTable("highlights", {
  id: serial("id").primaryKey(),
  bookId: integer("book_id")
    .notNull()
    .references(() => books.id, { onDelete: "cascade" }),
  page: integer("page").notNull(),
  text: text("text").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/** Server-side summaries (VITA-116). The result itself is cached in RustFS under books/{id}/summaries/{hash}.json. */
export const summaryJobs = pgTable(
  "summary_jobs",
  {
    id: serial("id").primaryKey(),
    bookId: integer("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    hash: text("hash").notNull(),
    status: text("status").notNull().default("running"), // running | done | failed
    doneChunks: integer("done_chunks").notNull().default(0),
    totalChunks: integer("total_chunks").notNull().default(0),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    costUsd: real("cost_usd").notNull().default(0),
    /** Set once the job's usage was written to mcp_calls (VITA-116), so it's never counted twice. */
    usageLogged: boolean("usage_logged").notNull().default(false),
    error: text("error"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    finishedAt: timestamp("finished_at"),
  },
  (t) => [index("summary_jobs_hash_idx").on(t.bookId, t.hash)],
);
