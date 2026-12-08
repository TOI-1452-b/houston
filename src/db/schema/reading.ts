import { boolean, date, index, integer, pgTable, serial, text, timestamp, uniqueIndex, bigint } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const books = pgTable(
  "books",
  {
    id: serial("id").primaryKey(),
    title: text("title").notNull(),
    author: text("author"),
    filePath: text("file_path"), // object key in RustFS
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    pages: integer("pages"),
    pinned: boolean("pinned").notNull().default(false),
    coverPath: text("cover_path"),
    coverSource: text("cover_source"), // page1 | generated
    textStatus: text("text_status").notNull().default("pending"), // pending | ready | failed | none
    finishedAt: timestamp("finished_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  // Only one pinned book at a time.
  (t) => [uniqueIndex("books_one_pinned_idx").on(t.pinned).where(sql`${t.pinned} = true`)],
);

export const readingPositions = pgTable("reading_positions", {
  bookId: integer("book_id")
    .primaryKey()
    .references(() => books.id, { onDelete: "cascade" }),
  page: integer("page").notNull().default(1),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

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

export const readingGoals = pgTable("reading_goals", {
  bookId: integer("book_id")
    .primaryKey()
    .references(() => books.id, { onDelete: "cascade" }),
  finishBy: date("finish_by"),
  pagesPerPeriod: integer("pages_per_period"),
  period: text("period"), // week | month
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
