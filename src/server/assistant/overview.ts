import "server-only";
// Whole overview in one call for MCP get_overview (VITA-103/112): greeting, urgent count,
// key numbers per active module and the last 7 days.
import { and, count, eq, gte, isNull, lt, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { books, itemScores, mcpCalls, projects, readingPositions, readingSessions, tasks } from "@/db/schema";
import { MODULES } from "@/lib/modules";
import { getActiveModules, getLayout } from "@/server/dashboard";
import { getProfile, getTimeZone } from "./profile";
import { formatDay, formatTime, greetingFor, zonedDateKey, zonedDayStart, zonedHour } from "./time";
import { getUrgencySettings } from "@/server/news/config";

type Tile = { module: string; label: string; link: string | null; numbers: Record<string, number | string | null> };

export async function getOverview() {
  const [profile, tz, active, layout, urgency] = await Promise.all([
    getProfile(),
    getTimeZone(),
    getActiveModules(),
    getLayout("desktop"),
    getUrgencySettings(),
  ]);
  const now = new Date();
  const lang = profile.language === "de" ? "de" : "en";
  const today = zonedDayStart(tz, now);
  const tomorrow = zonedDayStart(tz, now, 1);

  const [[urgent]] = await Promise.all([
    db
      .select({ n: count() })
      .from(itemScores)
      .where(and(gte(itemScores.score, urgency.threshold), isNull(itemScores.dismissedAt), gte(itemScores.createdAt, new Date(Date.now() - 48 * 3600e3)))),
  ]);

  const tiles: Tile[] = [];
  const add = (id: string, numbers: Tile["numbers"]) => {
    const m = MODULES.find((x) => x.id === id);
    tiles.push({ module: id, label: m?.label ?? id, link: m?.href ?? null, numbers });
  };

  if (active.has("news")) add("news", { urgent: urgent.n, threshold: urgency.threshold });
  if (active.has("projects")) {
    const [[overdue], [dueToday], [open], [atRisk]] = await Promise.all([
      db.select({ n: count() }).from(tasks).where(and(ne(tasks.status, "done"), lt(tasks.dueAt, today))),
      db.select({ n: count() }).from(tasks).where(and(ne(tasks.status, "done"), gte(tasks.dueAt, today), lt(tasks.dueAt, tomorrow))),
      db.select({ n: count() }).from(tasks).where(ne(tasks.status, "done")),
      db.select({ n: count() }).from(projects).where(eq(projects.status, "at_risk")),
    ]);
    add("projects", { overdue: overdue.n, dueToday: dueToday.n, openTasks: open.n, projectsAtRisk: atRisk.n });
  }
  if (active.has("reading")) {
    const [b] = await db
      .select({ title: books.title, pages: books.pages, page: readingPositions.page })
      .from(books)
      .leftJoin(readingPositions, eq(readingPositions.bookId, books.id))
      .where(eq(books.pinned, true))
      .limit(1);
    add("reading", {
      pinnedBook: b?.title ?? null,
      page: b?.page ?? null,
      pages: b?.pages ?? null,
      percent: b?.pages && b.page ? Math.round((b.page / b.pages) * 100) : null,
    });
  }
  if (active.has("assistant")) {
    const [calls] = await db.select({ n: count() }).from(mcpCalls).where(gte(mcpCalls.createdAt, today));
    add("assistant", { mcpCallsToday: calls.n });
  }
  for (const id of ["calendar", "mail", "notes", "reminders"]) if (active.has(id as never)) add(id, {});

  // Last 7 days (oldest first).
  const from = zonedDayStart(tz, now, -6);
  const days = Array.from({ length: 7 }, (_, i) => zonedDateKey(tz, zonedDayStart(tz, now, i - 6)));
  const [done, pages, calls] = await Promise.all([
    db.select({ at: tasks.completedAt }).from(tasks).where(gte(tasks.completedAt, from)),
    db
      .select({ d: readingSessions.date, n: sql<number>`sum(${readingSessions.pagesRead})::int` })
      .from(readingSessions)
      .where(gte(readingSessions.date, days[0]))
      .groupBy(readingSessions.date),
    db.select({ at: mcpCalls.createdAt }).from(mcpCalls).where(gte(mcpCalls.createdAt, from)),
  ]);
  const byDay = (dates: (Date | null)[]) => days.map((k) => dates.filter((d) => d && zonedDateKey(tz, d) === k).length);
  const last7 = days.map((date, i) => ({
    date,
    tasksDone: byDay(done.map((r) => r.at))[i],
    pagesRead: pages.find((p) => p.d === date)?.n ?? 0,
    mcpCalls: byDay(calls.map((r) => r.at))[i],
  }));

  const hour = zonedHour(tz, now);
  const urgentTotal = (tiles.find((t) => t.module === "news")?.numbers.urgent as number) ?? 0;
  const overdue = (tiles.find((t) => t.module === "projects")?.numbers.overdue as number) ?? 0;
  return {
    greeting: `${greetingFor(hour, lang)}${profile.name ? `, ${profile.name.split(" ")[0]}` : ""}.`,
    date: formatDay(tz, now, lang),
    time: formatTime(tz, now, lang),
    timeZone: tz,
    needsYou: urgentTotal + overdue,
    urgentCount: urgentTotal,
    tiles,
    layout: layout.map((l) => ({ widget: l.widget, size: l.size })),
    last7Days: last7,
  };
}
