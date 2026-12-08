import "server-only";
// RSS sources edited from the Assistant page (VITA-104). Ingestion is the News milestone's job.
import { asc, count, eq } from "drizzle-orm";
import Parser from "rss-parser";
import { db } from "@/db";
import { items, sources } from "@/db/schema";
import { logSettingsChange, type Actor } from "./profile";

export const CATEGORIES = ["tech", "yc", "world", "research"] as const;
export type Category = (typeof CATEGORIES)[number];
export const INTERVALS = [15, 30, 60, 180, 1440] as const;

export function intervalLabel(min: number) {
  if (min >= 1440) return min === 1440 ? "daily" : `${Math.round(min / 1440)} d`;
  if (min >= 60) return `${Math.round(min / 60)} h`;
  return `${min} min`;
}

export async function listSources() {
  const rows = await db.select().from(sources).orderBy(asc(sources.name));
  return rows.map((s) => ({ ...s, intervalLabel: intervalLabel(s.fetchIntervalMinutes) }));
}

/** Fetches and parses the feed. Returns its title and item count, or a short error. */
export async function validateFeed(url: string): Promise<{ ok: true; title: string; items: number } | { ok: false; error: string }> {
  let u: URL;
  try {
    u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) throw new Error();
  } catch {
    return { ok: false, error: "Enter a full http(s) URL." };
  }
  try {
    const res = await fetch(u, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; CommandCenter/1.0; +rss)",
        Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
      },
      signal: AbortSignal.timeout(10_000),
      redirect: "follow",
    });
    if (!res.ok) return { ok: false, error: `The feed answered with HTTP ${res.status}.` };
    const feed = await new Parser().parseString(await res.text());
    if (!feed.items?.length && !feed.title) return { ok: false, error: "That URL has no RSS/Atom items." };
    return { ok: true, title: (feed.title ?? u.hostname).trim().slice(0, 80), items: feed.items?.length ?? 0 };
  } catch (e) {
    if (e instanceof Error && e.name === "TimeoutError") return { ok: false, error: "The feed didn't answer within 10 s." };
    return { ok: false, error: "That URL isn't a readable RSS/Atom feed." };
  }
}

export async function addSource(
  input: { url: string; category: string; intervalMinutes: number; name?: string },
  actor: Actor = "user",
) {
  if (!(CATEGORIES as readonly string[]).includes(input.category)) return { error: `category must be one of ${CATEGORIES.join(", ")}.` };
  if (!Number.isFinite(input.intervalMinutes) || input.intervalMinutes < 5 || input.intervalMinutes > 10080)
    return { error: "interval must be between 5 minutes and 7 days." };
  const [dupe] = await db.select({ id: sources.id }).from(sources).where(eq(sources.url, input.url.trim()));
  if (dupe) return { error: "That feed is already a source." };
  const v = await validateFeed(input.url.trim());
  if (!v.ok) return { error: v.error };
  const [row] = await db
    .insert(sources)
    .values({
      name: input.name?.trim() || v.title,
      url: input.url.trim(),
      category: input.category as Category,
      fetchIntervalMinutes: Math.round(input.intervalMinutes),
    })
    .returning();
  await logSettingsChange([`source "${row.name}" added`], actor);
  return { data: { ...row, feedItems: v.items } };
}

export async function setSourceActive(id: number, active: boolean, actor: Actor = "user") {
  const [row] = await db.update(sources).set({ active }).where(eq(sources.id, id)).returning();
  if (!row) return { error: `No source ${id}.` };
  await logSettingsChange([`source "${row.name}" ${active ? "resumed" : "paused"}`], actor);
  return { data: row };
}

export async function sourceDeletePreview(id: number) {
  const [row] = await db.select().from(sources).where(eq(sources.id, id));
  if (!row) return { error: `No source ${id}.` };
  const [n] = await db.select({ n: count() }).from(items).where(eq(items.sourceId, id));
  return { data: { source: row.name, url: row.url, itemsDeletedWithIt: n.n } };
}

export async function deleteSource(id: number, actor: Actor = "user") {
  const [row] = await db.delete(sources).where(eq(sources.id, id)).returning();
  if (!row) return { error: `No source ${id}.` };
  await logSettingsChange([`source "${row.name}" deleted`], actor);
  return { data: row };
}
