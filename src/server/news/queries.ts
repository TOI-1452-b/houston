// Read/write operations behind the News page, the tile and the MCP tools (VITA-96, VITA-108).
import { and, desc, eq, gte, ilike, isNotNull, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { activity, books, itemScores, itemSources, items, projects, sources, tasks } from "@/db/schema";
import { getSetting } from "@/lib/settings";
import { getUrgencySettings, type Category } from "./config";
import { startOfDay, type Tier } from "./scoring-core";

/** Urgent/top lists only look at recent items: urgency means "needs you within 48 h". */
const RECENT_HOURS = 48;
const when = sql`coalesce(${items.publishedAt}, ${items.createdAt})`;
/** Raw SQL expressions get no column encoder, so dates are bound as ISO strings (UTC, like drizzle's timestamp columns). */
const ts = (d: Date) => d.toISOString();

export const CATEGORY_LABEL: Record<Category, string> = { tech: "Tech", yc: "YC", world: "World", research: "Research" };

export async function todayStart() {
  const tz = await getSetting<string>("profile.timezone", "Europe/Berlin");
  return { start: startOfDay(new Date(), tz), tz };
}

export type NewsRow = {
  id: number;
  title: string;
  url: string | null;
  summary: string | null;
  oneLineSummary: string | null;
  publishedAt: Date;
  category: Category;
  source: string;
  sourceId: number;
  score: number | null;
  tier: Tier | null;
  matchedRule: string | null;
  reason: string | null;
  dismissed: boolean;
  savedBookId: number | null;
  /** Seeded sample item (`--sample`), marked once on the page. */
  sample: boolean;
  /** Tasks made from this item ("Make task"). */
  taskCount: number;
};

const rowSelect = {
  id: items.id,
  title: items.title,
  url: items.url,
  summary: items.summary,
  oneLineSummary: itemScores.oneLineSummary,
  publishedAt: sql<Date>`${when}`.mapWith(items.publishedAt),
  category: items.category,
  source: sources.name,
  sourceId: items.sourceId,
  score: itemScores.score,
  tier: itemScores.tier,
  matchedRule: itemScores.matchedRule,
  reason: itemScores.reason,
  dismissed: sql<boolean>`${itemScores.dismissedAt} is not null`,
  savedBookId: items.savedBookId,
  sample: sql<boolean>`${items.guid} like 'sample:%'`,
  taskCount: sql<number>`(select count(*) from ${tasks} where ${tasks.linkedItemId} = ${items.id})::int`,
};

const baseQuery = () =>
  db.select(rowSelect).from(items).innerJoin(sources, eq(sources.id, items.sourceId)).leftJoin(itemScores, eq(itemScores.itemId, items.id));

export const newsLink = (id?: number) => (id ? `/news?item=${id}` : "/news");

/* ---------- Stats (KPI cards, tile, get_news_stats) ---------- */

export async function getNewsStats() {
  const { start } = await todayStart();
  const recent = new Date(Date.now() - RECENT_HOURS * 3600_000);
  const [[tiers], [today], [srcCount], byCategory, bySource, fetchInfo] = await Promise.all([
    db
      .select({
        urgent: sql<number>`count(*) filter (where ${itemScores.tier} = 'urgent' and ${itemScores.dismissedAt} is null)::int`,
        // Important = scored 60 up to the urgent threshold; never counts urgent items, so both numbers add up.
        important: sql<number>`count(*) filter (where ${itemScores.tier} = 'important' and ${itemScores.dismissedAt} is null)::int`,
      })
      .from(itemScores)
      .innerJoin(items, eq(items.id, itemScores.itemId))
      .where(gte(when, ts(recent))),
    db.select({ n: sql<number>`count(*)::int` }).from(items).where(gte(items.createdAt, start)),
    db.select({ n: sql<number>`count(*)::int` }).from(sources).where(eq(sources.active, true)),
    db
      .select({ category: items.category, n: sql<number>`count(*)::int` })
      .from(items)
      .where(gte(items.createdAt, start))
      .groupBy(items.category),
    db
      .select({ id: sources.id, name: sources.name, n: sql<number>`count(${itemSources.itemId})::int` })
      .from(sources)
      .leftJoin(itemSources, and(eq(itemSources.sourceId, sources.id), gte(itemSources.seenAt, start)))
      .where(eq(sources.active, true))
      .groupBy(sources.id, sources.name)
      .orderBy(desc(sql`count(${itemSources.itemId})`), sources.name),
    getFetchInfo(),
  ]);
  const cats = (["tech", "world", "research", "yc"] as Category[]).map((c) => ({
    category: c,
    label: CATEGORY_LABEL[c],
    count: byCategory.find((b) => b.category === c)?.n ?? 0,
  }));
  return {
    urgent: tiers?.urgent ?? 0,
    important: tiers?.important ?? 0,
    newToday: today?.n ?? 0,
    sources: srcCount?.n ?? 0,
    byCategory: cats,
    bySource: bySource.map((s) => ({ sourceId: s.id, name: s.name, count: s.n })),
    ...fetchInfo,
  };
}

export async function getFetchInfo() {
  const [row] = await db
    .select({
      lastFetchedAt: sql<Date | null>`max(${sources.lastFetchedAt})`.mapWith(sources.lastFetchedAt),
      nextFetchAt: sql<Date | null>`min(coalesce(${sources.nextFetchAt}, now() at time zone 'utc'))`.mapWith(sources.nextFetchAt),
      failing: sql<number>`count(*) filter (where ${sources.lastError} is not null)::int`,
    })
    .from(sources)
    .where(eq(sources.active, true));
  return {
    lastFetchedAt: row?.lastFetchedAt ?? null,
    nextFetchAt: row?.nextFetchAt ?? null,
    failingSources: row?.failing ?? 0,
  };
}

/* ---------- Urgent + top ---------- */

export async function getUrgent(limit = 50): Promise<NewsRow[]> {
  const { threshold } = await getUrgencySettings();
  return baseQuery()
    .where(and(gte(itemScores.score, threshold), isNull(itemScores.dismissedAt), gte(when, ts(new Date(Date.now() - RECENT_HOURS * 3600_000)))))
    .orderBy(desc(itemScores.score), desc(when))
    .limit(limit);
}

/** "Top 3 now": highest scored, not dismissed, recent. */
export async function getTopNews(limit = 3): Promise<NewsRow[]> {
  return baseQuery()
    .where(and(isNotNull(itemScores.score), isNull(itemScores.dismissedAt), gte(when, ts(new Date(Date.now() - RECENT_HOURS * 3600_000)))))
    .orderBy(desc(itemScores.score), desc(when))
    .limit(Math.max(1, Math.min(50, limit)));
}

/* ---------- Feed ---------- */

export type ListNewsOpts = {
  category?: Category;
  tier?: Tier;
  sourceId?: number;
  since?: Date;
  query?: string;
  /** Opaque cursor from the previous page (`nextCursor`). */
  cursor?: string | null;
  limit?: number;
};

export async function listNews(o: ListNewsOpts = {}): Promise<{ items: NewsRow[]; nextCursor: string | null }> {
  const limit = Math.max(1, Math.min(100, o.limit ?? 30));
  const conds: SQL[] = [];
  if (o.category) conds.push(eq(items.category, o.category));
  if (o.tier) conds.push(eq(itemScores.tier, o.tier));
  if (o.sourceId)
    conds.push(
      or(eq(items.sourceId, o.sourceId), sql`exists (select 1 from ${itemSources} where ${itemSources.itemId} = ${items.id} and ${itemSources.sourceId} = ${o.sourceId})`)!,
    );
  if (o.since) conds.push(gte(when, ts(o.since)));
  if (o.query?.trim()) {
    const q = `%${o.query.trim().replace(/[%_]/g, "\\$&")}%`;
    conds.push(or(ilike(items.title, q), ilike(items.summary, q), ilike(itemScores.oneLineSummary, q))!);
  }
  const cur = decodeCursor(o.cursor);
  if (cur) conds.push(or(lt(when, ts(cur.t)), and(eq(when, ts(cur.t)), lt(items.id, cur.id)))!);
  const rows = await baseQuery()
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(when), desc(items.id))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return { items: page, nextCursor: rows.length > limit && last ? encodeCursor(last.publishedAt, last.id) : null };
}

const encodeCursor = (t: Date, id: number) => `${t.toISOString()}_${id}`;
function decodeCursor(c?: string | null) {
  if (!c) return null;
  const [t, id] = c.split("_");
  const d = new Date(t);
  return isNaN(d.getTime()) || !Number(id) ? null : { t: d, id: Number(id) };
}

export async function getNewsItem(id: number) {
  const [row] = await baseQuery().where(eq(items.id, id));
  if (!row) return null;
  const [also, linkedTasks] = await Promise.all([
    db
      .select({ name: sources.name, url: itemSources.url })
      .from(itemSources)
      .innerJoin(sources, eq(sources.id, itemSources.sourceId))
      .where(eq(itemSources.itemId, id)),
    db.select({ id: tasks.id, title: tasks.title, projectId: tasks.projectId }).from(tasks).where(eq(tasks.linkedItemId, id)),
  ]);
  const [score] = await db.select({ model: itemScores.model, dismissedAt: itemScores.dismissedAt }).from(itemScores).where(eq(itemScores.itemId, id));
  return { ...row, model: score?.model ?? null, dismissedAt: score?.dismissedAt ?? null, sources: also, tasks: linkedTasks };
}

/* ---------- Actions ---------- */

/** Hides an item from Urgent / Top; keeps its score. */
export async function setDismissed(itemId: number, dismissed: boolean) {
  const [exists] = await db.select({ id: items.id }).from(items).where(eq(items.id, itemId));
  if (!exists) return false;
  const at = dismissed ? new Date() : null;
  const updated = await db.update(itemScores).set({ dismissedAt: at }).where(eq(itemScores.itemId, itemId)).returning({ id: itemScores.id });
  if (!updated.length && dismissed)
    await db.insert(itemScores).values({ itemId, score: 0, tier: "normal", reason: "not scored", dismissedAt: at });
  return true;
}

export const listProjectsForPicker = () =>
  db
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .where(sql`${projects.status} <> 'done'`)
    .orderBy(projects.sort, projects.name);

/** Creates a task linked to the item (source "news"). Small direct insert; Projects owns the full service. */
export async function makeTaskFromNews(
  itemId: number,
  opts: { projectId?: number | null; title?: string; actor: "user" | "claude_mcp" },
) {
  const item = await getNewsItem(itemId);
  if (!item) throw new Error(`News item ${itemId} not found`);
  const projectId: number | null = opts.projectId ?? null;
  if (projectId) {
    const [p] = await db.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId));
    if (!p) throw new Error(`Project ${projectId} not found`);
  }
  const description = [item.oneLineSummary ?? item.summary, item.url, item.reason ? `Why: ${item.reason}` : null].filter(Boolean).join("\n\n");
  const [task] = await db
    .insert(tasks)
    .values({
      projectId,
      title: (opts.title?.trim() || item.title).slice(0, 300),
      description,
      status: "todo",
      priority: item.tier === "urgent" ? "high" : "medium",
      source: "news",
      linkedItemId: itemId,
      createdBy: opts.actor,
      updatedBy: opts.actor,
    })
    .returning();
  await db.insert(activity).values({
    projectId,
    actor: opts.actor,
    text: opts.actor === "claude_mcp" ? `Task created from news by Claude · MCP: ${task.title}` : `Task created from news: ${task.title}`,
  });
  return task;
}

/**
 * "Save to Reading": downloads the PDF (arXiv abs/pdf or a .pdf link) into the Reading library via
 * Reading's `addBookFromUrl` (dedupes by URL/hash, queues text + cover). If the download fails,
 * a file-less books row keeps the link so nothing is lost.
 */
export async function saveNewsToReading(itemId: number) {
  const item = await getNewsItem(itemId);
  if (!item) throw new Error(`News item ${itemId} not found`);
  if (item.savedBookId) {
    const [still] = await db.select({ id: books.id }).from(books).where(eq(books.id, item.savedBookId));
    if (still) return { bookId: item.savedBookId, created: false, url: item.url, link: `/reading?book=${item.savedBookId}` };
  }
  let bookId: number | null = null;
  let created = true;
  let note: string | undefined;
  if (item.url) {
    try {
      const { addBookFromUrl } = await import("@/server/reading/upload");
      const r = await addBookFromUrl(item.url, item.title);
      bookId = r.book.id;
      created = !r.duplicate;
    } catch (e) {
      note = `PDF not downloaded (${e instanceof Error ? e.message : String(e)}); saved as a link.`;
    }
  }
  if (bookId == null) {
    const [book] = await db
      .insert(books)
      .values({ title: item.title.slice(0, 300), author: item.source, textStatus: "none", sourceUrl: item.url })
      .returning({ id: books.id });
    bookId = book.id;
  }
  await db.update(items).set({ savedBookId: bookId }).where(eq(items.id, itemId));
  return { bookId, created, url: item.url, link: `/reading?book=${bookId}`, ...(note ? { note } : {}) };
}

export const isReadingCandidate = (r: Pick<NewsRow, "url" | "category">) =>
  r.category === "research" || /arxiv\.org|\.pdf($|\?)/i.test(r.url ?? "");

