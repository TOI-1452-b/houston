import "server-only";
// Snapshot loaders per category. News, Projects, Reading, Reminders, Notes and Assistant read their
// tables directly (read-only); Calendar uses the calendar module's own read path (recurrences
// expanded). Mail plugs in via EXTRA_PROVIDERS through the mail module's own read path: short
// lines (counts and sender names only, never subjects or bodies).
import { and, asc, count, desc, eq, gte, isNull, lt, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  books,
  items,
  itemScores,
  mcpCalls,
  notes,
  projects,
  readingGoals,
  readingPositions,
  readingSessions,
  reminders,
  tasks,
} from "@/db/schema";
import { mailBriefing } from "@/server/mail/stats";
import { getUrgencySettings } from "@/server/news/config";
import { zonedDateKey, zonedDayStart } from "../time";
import type { BriefingCategory } from "./settings-core";
import {
  formatAssistant,
  formatCalendar,
  formatLines,
  formatNotes,
  formatReminders,
  formatNews,
  formatProjects,
  formatReading,
  type Ctx,
  type SnapshotSection,
} from "./snapshot-core";

export type Provider = (ctx: Ctx) => Promise<SnapshotSection | null>;

/** Modules without a built-in provider register here: `calendar: async (ctx) => ({ title, lines })`. */
export const EXTRA_PROVIDERS: Partial<Record<BriefingCategory, (ctx: Ctx) => Promise<{ title: string; lines: string[] } | null>>> = {
  mail: async () => {
    const m = await mailBriefing();
    const from = m.topSenders.map((s) => (s.count > 1 ? `${s.name} (${s.count})` : s.name)).join(", ");
    return {
      title: "Mail",
      lines: [
        m.unreadFocus ? `${m.unreadFocus} unread in Focus${from ? `, most from ${from}` : ""}` : "Focus inbox is clear",
        ...(m.waitingOnMe ? [`${m.waitingOnMe} waiting on your reply${m.longestWaiting ? `, longest from ${m.longestWaiting}` : ""}`] : []),
      ],
    };
  },
};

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
  calendar: async (ctx) => {
    const { findFreeTime, getRange } = await import("@/server/calendar/events");
    const endOfToday = zonedDayStart(ctx.tz, ctx.now, 1);
    const { occurrences } = await getRange({ from: ctx.now, to: new Date(ctx.now.getTime() + 7 * 86400e3) });
    const next = occurrences
      .filter((o) => o.status !== "cancelled" && o.myResponse !== "declined" && !o.busyBlockerOf && new Date(o.end) > ctx.now)
      .sort((a, b) => a.start.localeCompare(b.start))
      .slice(0, 3)
      .map((o) => ({ title: o.title, start: new Date(o.start), end: new Date(o.end), allDay: o.allDay, location: o.location }));
    const free =
      endOfToday > ctx.now
        ? await findFreeTime({ durationMin: 30, from: ctx.now, to: endOfToday, workHoursOnly: true, limit: 3 }).catch(() => [])
        : [];
    return formatCalendar({ next, freeToday: free.map((f) => ({ start: new Date(f.gapStart), end: new Date(f.gapEnd) })) }, ctx);
  },
  reminders: async (ctx) => {
    const endToday = zonedDayStart(ctx.tz, ctx.now, 1);
    const base = and(eq(reminders.status, "active"), eq(reminders.paused, false));
    const [overdue, dueToday] = await Promise.all([
      db
        .select({ title: reminders.title, dueAt: reminders.dueAt })
        .from(reminders)
        .where(and(base, lt(reminders.dueAt, ctx.now)))
        .orderBy(asc(reminders.dueAt))
        .limit(10),
      db
        .select({ title: reminders.title, dueAt: reminders.dueAt })
        .from(reminders)
        .where(and(base, gte(reminders.dueAt, ctx.now), lt(reminders.dueAt, endToday)))
        .orderBy(asc(reminders.dueAt))
        .limit(10),
    ]);
    const rows = (r: { title: string; dueAt: Date | null }[]) => r.filter((x): x is { title: string; dueAt: Date } => !!x.dueAt);
    return formatReminders({ overdue: rows(overdue), dueToday: rows(dueToday) }, ctx);
  },
  notes: async (ctx) => {
    const live = and(isNull(notes.deletedAt), eq(notes.isQuick, false));
    const since = zonedDayStart(ctx.tz, ctx.now);
    const [pinned, recent, [today]] = await Promise.all([
      db.select({ title: notes.title }).from(notes).where(and(live, eq(notes.pinned, true))).orderBy(desc(notes.updatedAt)).limit(5),
      db.select({ title: notes.title }).from(notes).where(live).orderBy(desc(notes.updatedAt)).limit(5),
      db.select({ n: count() }).from(notes).where(and(live, gte(notes.updatedAt, since))),
    ]);
    const title = (r: { title: string }) => r.title || "Untitled";
    return formatNotes({ pinned: pinned.map(title), recent: recent.map(title), editedToday: today?.n ?? 0 });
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
