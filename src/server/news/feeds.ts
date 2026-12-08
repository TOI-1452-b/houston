// Feed ingestion (VITA-94): fetch RSS/Atom, dedup, store, backoff, cleanup.
// Used by the worker (worker/jobs/news.ts) and by "refresh_feeds" / "+ RSS" validation.
import Parser from "rss-parser";
import { and, eq, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { itemSources, items, sources, tasks } from "@/db/schema";
import { backoffMinutes, dedupKeys, findDuplicate } from "./dedup";
import { feedSummary, stripHtml } from "./feed-text";

export type ParsedEntry = { guid: string | null; url: string | null; title: string; summary: string | null; publishedAt: Date | null };
type Source = typeof sources.$inferSelect;

const parser = new Parser({ timeout: 20_000 });
const MAX_AGE_DAYS = 30;
const FETCH_TIMEOUT_MS = 20_000;

export async function fetchFeed(url: string): Promise<{ title: string | null; entries: ParsedEntry[] }> {
  const res = await fetch(url, {
    headers: {
      "user-agent": "CommandCenter/1.0 (personal RSS reader)",
      accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
    },
    redirect: "follow",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`.trim());
  const body = await res.text();
  let feed: Awaited<ReturnType<typeof parser.parseString>>;
  try {
    feed = await parser.parseString(body);
  } catch (e) {
    throw new Error(`Not a valid RSS or Atom feed (${e instanceof Error ? e.message : String(e)})`);
  }
  const entries: ParsedEntry[] = [];
  for (const it of feed.items ?? []) {
    const title = stripHtml(it.title ?? "");
    if (!title) continue;
    const date = it.isoDate ?? it.pubDate;
    const d = date ? new Date(date) : null;
    entries.push({
      guid: (it.guid ?? (it as { id?: string }).id ?? null) || null,
      url: it.link?.trim() || null,
      title: title.slice(0, 500),
      summary: feedSummary(it.contentSnippet ?? it.summary ?? it.content),
      publishedAt: d && !isNaN(d.getTime()) ? d : null,
    });
  }
  return { title: feed.title ?? null, entries };
}

/** Stores new entries for a source. Returns the number of new items (queued for scoring). */
export async function storeEntries(source: Pick<Source, "id" | "category">, entries: ParsedEntry[]): Promise<number> {
  const now = Date.now();
  const cutoff = now - MAX_AGE_DAYS * 86400_000;
  const fresh = entries.filter((e) => !e.publishedAt || e.publishedAt.getTime() >= cutoff);
  if (!fresh.length) return 0;

  const withKeys = fresh.map((e) => ({ e, k: dedupKeys(e, source.id) }));
  const hashes = withKeys.map((x) => x.k.dedupHash);
  const urlKeys = withKeys.map((x) => x.k.urlKey).filter((x): x is string => !!x);
  const titleKeys = withKeys.map((x) => x.k.titleKey).filter((x): x is string => !!x);
  const conds = [inArray(items.dedupHash, hashes)];
  if (urlKeys.length) conds.push(inArray(items.urlKey, urlKeys));
  if (titleKeys.length) conds.push(inArray(items.titleKey, titleKeys));
  const existing = await db
    .select({ id: items.id, dedupHash: items.dedupHash, urlKey: items.urlKey, titleKey: items.titleKey })
    .from(items)
    .where(or(...conds));

  let added = 0;
  for (const { e, k } of withKeys) {
    const dup = findDuplicate(k, existing);
    if (dup) {
      await db.insert(itemSources).values({ itemId: dup.id, sourceId: source.id, url: e.url }).onConflictDoNothing();
      continue;
    }
    const [row] = await db
      .insert(items)
      .values({
        sourceId: source.id,
        guid: e.guid,
        url: e.url,
        title: e.title,
        summary: e.summary,
        publishedAt: e.publishedAt && e.publishedAt.getTime() <= now + 3600_000 ? e.publishedAt : new Date(now),
        category: source.category,
        dedupHash: k.dedupHash,
        urlKey: k.urlKey,
        titleKey: k.titleKey,
      })
      .onConflictDoNothing()
      .returning({ id: items.id });
    if (!row) continue;
    existing.push({ id: row.id, dedupHash: k.dedupHash, urlKey: k.urlKey, titleKey: k.titleKey });
    await db.insert(itemSources).values({ itemId: row.id, sourceId: source.id, url: e.url }).onConflictDoNothing();
    added++;
  }
  return added;
}

/** Fetches one source, records success or failure with backoff. Never throws. */
export async function ingestSource(source: Source): Promise<{ sourceId: number; added: number; error?: string }> {
  try {
    const { entries } = await fetchFeed(source.url);
    const added = await storeEntries(source, entries);
    await db
      .update(sources)
      .set({
        lastFetchedAt: new Date(),
        lastError: null,
        failureCount: 0,
        lastItemCount: entries.length,
        nextFetchAt: new Date(Date.now() + source.fetchIntervalMinutes * 60_000),
      })
      .where(eq(sources.id, source.id));
    return { sourceId: source.id, added };
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    const failures = source.failureCount + 1;
    const wait = Math.min(backoffMinutes(failures), Math.max(source.fetchIntervalMinutes, 2));
    await db
      .update(sources)
      .set({ lastError: msg, failureCount: failures, nextFetchAt: new Date(Date.now() + wait * 60_000) })
      .where(eq(sources.id, source.id));
    console.warn(`[news] ${source.name}: ${msg} (retry in ${wait} min)`);
    return { sourceId: source.id, added: 0, error: msg };
  }
}

/** Fetches all active sources that are due (or the given ones, regardless of schedule). */
export async function ingestDue(opts: { sourceIds?: number[]; force?: boolean } = {}) {
  const where = opts.sourceIds?.length
    ? inArray(sources.id, opts.sourceIds)
    : opts.force
      ? eq(sources.active, true)
      : and(eq(sources.active, true), or(isNull(sources.nextFetchAt), lte(sources.nextFetchAt, new Date())));
  const due = await db.select().from(sources).where(where);
  const results: Awaited<ReturnType<typeof ingestSource>>[] = [];
  // Small concurrency so one slow feed doesn't block the rest.
  const queue = [...due];
  await Promise.all(
    Array.from({ length: Math.min(3, queue.length) }, async () => {
      for (let s = queue.shift(); s; s = queue.shift()) results.push(await ingestSource(s));
    }),
  );
  return results;
}

/** Deletes items older than 30 days unless linked to a task or saved to Reading. */
export async function cleanupOldItems(): Promise<number> {
  const cutoff = new Date(Date.now() - MAX_AGE_DAYS * 86400_000);
  const deleted = await db
    .delete(items)
    .where(
      and(
        lt(sql`coalesce(${items.publishedAt}, ${items.createdAt})`, cutoff.toISOString()),
        isNull(items.savedBookId),
        sql`not exists (select 1 from ${tasks} where ${tasks.linkedItemId} = ${items.id})`,
      ),
    )
    .returning({ id: items.id });
  return deleted.length;
}

