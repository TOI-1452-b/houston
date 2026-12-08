// Owned by "2 · Overview (L1)". Sample reading sessions so "Last 7 days" has a curve in local dev.
import { and, eq, gte } from "drizzle-orm";
import { db } from "../index";
import { books, readingSessions } from "../schema";
import type { SeedFn } from "./index";

export const seedAnalytics: SeedFn = async ({ sample }) => {
  if (!sample) return;
  const [book] = await db.select({ id: books.id }).from(books).where(eq(books.pinned, true)).limit(1);
  if (!book) return;
  const day = (d: number) => new Date(Date.now() - d * 86400000).toISOString().slice(0, 10);
  const existing = await db
    .select({ id: readingSessions.id })
    .from(readingSessions)
    .where(and(eq(readingSessions.bookId, book.id), gte(readingSessions.date, day(6))))
    .limit(1);
  if (existing.length) return;
  const pages = [12, 8, 0, 21, 14, 9, 11];
  await db
    .insert(readingSessions)
    .values(pages.map((p, i) => ({ bookId: book.id, date: day(6 - i), pagesRead: p })).filter((r) => r.pagesRead > 0))
    .onConflictDoNothing();
};
