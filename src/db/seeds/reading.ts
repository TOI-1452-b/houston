// Owned by milestone "5 · Reading". Idempotent: sample reading sessions for the heatmap/streak (sample mode only).
import { count, eq } from "drizzle-orm";
import { db } from "../index";
import { books, readingGoals, readingSessions } from "../schema";
import { addDays, berlinDate } from "../../server/reading/time";
import type { SeedFn } from "./index";

export const seedReading: SeedFn = async ({ sample }) => {
  if (!sample) return;
  const [b] = await db.select().from(books).where(eq(books.title, "Sample Book"));
  if (!b) return;
  if ((await db.select({ n: count() }).from(readingSessions))[0].n > 0) return;
  const today = berlinDate();
  // 28 days, a few gaps; the last 5 days in a row give a streak.
  const pattern = [12, 8, 0, 14, 10, 4, 0, 9, 15, 11, 0, 6, 8, 13, 0, 0, 7, 12, 16, 9, 5, 14, 9, 0, 11, 12, 15, 10];
  const rows = pattern
    .map((pages, i) => ({ bookId: b.id, date: addDays(today, i - pattern.length + 1), pagesRead: pages }))
    .filter((r) => r.pagesRead > 0);
  await db.insert(readingSessions).values(rows).onConflictDoNothing();
  await db
    .update(readingGoals)
    .set({ startedOn: addDays(today, -30), startPage: 1 })
    .where(eq(readingGoals.bookId, b.id));
};
