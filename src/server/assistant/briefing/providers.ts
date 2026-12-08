import "server-only";
// Snapshot loaders per category. News, Projects, Reading and Assistant read their tables
// directly (read-only). Calendar, Mail, Reminders and Notes plug in via EXTRA_PROVIDERS:
// their milestone adds one line here returning short lines (titles, times, names only).
import { and, asc, count, desc, eq, gte, isNull, lt, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { books, items, itemScores, mcpCalls, projects, readingGoals, readingPositions, readingSessions, tasks } from "@/db/schema";
import { getUrgencySettings } from "../urgency";
import { zonedDateKey, zonedDayStart } from "../time";
import type { BriefingCategory } from "./settings-core";
import {
  formatAssistant,
  formatLines,
  formatNews,
  formatProjects,
  formatReading,
  type Ctx,
  type SnapshotSection,
} from "./snapshot-core";

export type Provider = (ctx: Ctx) => Promise<SnapshotSection | null>;

/** Modules without a built-in provider register here: `calendar: async (ctx) => ({ title, lines })`. */
export const EXTRA_PROVIDERS: Partial<Record<BriefingCategory, (ctx: Ctx) => Promise<{ title: string; lines: string[] } | null>>> = {};

export const PROVIDERS: Partial<Record<BriefingCategory, Provider>> = {
  news: async () => {
    const { threshold } = await getUrgencySettings();
    const rows = await db
      .select({ title: items.title, score: itemScores.score, reason: itemScores.reason, category: items.category })
      .from(itemScores)
      .innerJoin(items, eq(items.id, itemScores.itemId))
      .where(and(gte(itemScores.score, threshold), isNull(itemScores.dismissedAt), gte(items.createdAt, new Date(Date.now() - 48 * 3600e3))))
      .orderBy(desc(itemScores.score))
      .limit(5);
    return formatNews({ threshold, urgent: rows });
  },
  projects: async (ctx) => {
    const today = zonedDayStart(ctx.tz, ctx.now);
    const tomorrow = zonedDayStart(ctx.tz, ctx.now, 1);
    const base = db
      .select({ title: tasks.title, project: projects.name, dueAt: tasks.dueAt, dueHasTime: tasks.dueHasTime, priority: tasks.priority })
      .from(tasks)
      .leftJoin(projects, eq(projects.id, tasks.projectId));
    const [overdue, dueToday, atRisk] = await Promise.all([
      base.where(and(ne(tasks.status, "done"), lt(tasks.dueAt, today))).orderBy(asc(tasks.dueAt)).limit(10),
      db
        .select({ title: tasks.title, project: projects.name, dueAt: tasks.dueAt, dueHasTime: tasks.dueHasTime, priority: tasks.priority })
        .from(tasks)
        .leftJoin(projects, eq(projects.id, tasks.projectId))
        .where(and(ne(tasks.status, "done"), gte(tasks.dueAt, today), lt(tasks.dueAt, tomorrow)))
        .orderBy(asc(tasks.dueAt))
        .limit(10),
      db.select({ name: projects.name }).from(projects).where(eq(projects.status, "at_risk")),
    ]);
    return formatProjects({ overdue, dueToday, atRisk: atRisk.map((p) => p.name) }, ctx);
  },
  reading: async (ctx) => {
    const [b] = await db
      .select({ id: books.id, title: books.title, author: books.author, pages: books.pages, page: readingPositions.page })
      .from(books)
      .leftJoin(readingPositions, eq(readingPositions.bookId, books.id))
      .where(eq(books.pinned, true))
      .limit(1);
    const todayKey = zonedDateKey(ctx.tz, ctx.now);
    if (!b) return formatReading({ book: null, goal: null, pagesToday: 0, todayKey });
    const [[goal], [today]] = await Promise.all([
      db.select().from(readingGoals).where(eq(readingGoals.bookId, b.id)),
      db
        .select({ n: sql<number>`coalesce(sum(${readingSessions.pagesRead}), 0)::int` })
        .from(readingSessions)
        .where(and(eq(readingSessions.bookId, b.id), eq(readingSessions.date, todayKey))),
    ]);
    return formatReading({
      book: { title: b.title, author: b.author, pages: b.pages, page: b.page ?? 1 },
      goal: goal ? { finishBy: goal.finishBy, pagesPerPeriod: goal.pagesPerPeriod, period: goal.period } : null,
      pagesToday: today?.n ?? 0,
      todayKey,
    });
  },
  assistant: async (ctx) => {
    const since = zonedDayStart(ctx.tz, ctx.now);
    const rows = await db
      .select({ tool: mcpCalls.tool, n: count() })
      .from(mcpCalls)
      .where(gte(mcpCalls.createdAt, since))
      .groupBy(mcpCalls.tool)
      .orderBy(desc(count()));
    return formatAssistant({ callsToday: rows.reduce((a, r) => a + r.n, 0), tools: rows.map((r) => r.tool) });
  },
};

export async function loadSection(cat: BriefingCategory, ctx: Ctx): Promise<SnapshotSection | null> {
  try {
    const p = PROVIDERS[cat];
    if (p) return await p(ctx);
    const extra = EXTRA_PROVIDERS[cat];
    if (!extra) return null;
    const r = await extra(ctx);
    return r ? formatLines(cat, r.title, r.lines) : null;
  } catch (e) {
    console.warn(`[briefing] ${cat} snapshot failed`, e);
    return null;
  }
}
