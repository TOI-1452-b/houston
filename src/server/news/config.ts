// Urgency settings, rules and sources (VITA-109). UI (Assistant section) and MCP both call these.
import { asc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { itemScores, sources, urgencyRules, urgencySettings } from "@/db/schema";
import { IMPORTANT_MIN } from "./scoring-core";
import { fetchFeed } from "./feeds";

export const DEFAULT_BASE_PROMPT =
  "I'm an IT project manager in M&A and build ventures on the side. Flag news as urgent if it needs action from me within 48 hours, affects software I run, or changes funding, regulation or deadlines for my projects. Ignore opinion pieces.";

export const NOTIFY_MODES = ["off", "push_90", "push_threshold", "digest"] as const;
export const CATEGORIES = ["tech", "yc", "world", "research"] as const;
export type Category = (typeof CATEGORIES)[number];

export type UrgencySettings = { basePrompt: string; threshold: number; model: "haiku" | "sonnet"; notifyMode: string };

export async function getUrgencySettings(): Promise<UrgencySettings> {
  const [row] = await db.select().from(urgencySettings).where(eq(urgencySettings.id, 1));
  if (!row) return { basePrompt: DEFAULT_BASE_PROMPT, threshold: 80, model: "haiku", notifyMode: "push_90" };
  return {
    basePrompt: row.basePrompt,
    threshold: row.threshold,
    model: row.model === "sonnet" ? "sonnet" : "haiku",
    notifyMode: row.notifyMode,
  };
}

export async function updateUrgencySettings(patch: Partial<UrgencySettings>): Promise<UrgencySettings> {
  const cur = await getUrgencySettings();
  const next: UrgencySettings = {
    basePrompt: patch.basePrompt?.trim() || cur.basePrompt,
    threshold: patch.threshold != null ? Math.max(50, Math.min(100, Math.round(patch.threshold))) : cur.threshold,
    model: patch.model ?? cur.model,
    notifyMode: patch.notifyMode ?? cur.notifyMode,
  };
  await db
    .insert(urgencySettings)
    .values({ id: 1, ...next })
    .onConflictDoUpdate({ target: urgencySettings.id, set: next });
  if (next.threshold !== cur.threshold) await retier(next.threshold);
  return next;
}

/** Re-applies tiers to all stored scores after a threshold change (no model call). */
export async function retier(threshold: number) {
  await db.update(itemScores).set({
    tier: sql`case when ${itemScores.score} >= ${threshold} then 'urgent'::score_tier when ${itemScores.score} >= ${IMPORTANT_MIN} then 'important'::score_tier else 'normal'::score_tier end`,
  });
}

/* ---------- Rules ---------- */

export const listRules = () => db.select().from(urgencyRules).orderBy(asc(urgencyRules.id));

const cleanTerms = (t: string | string[]) =>
  (Array.isArray(t) ? t : t.split(","))
    .map((x) => x.trim())
    .filter(Boolean)
    .join(", ");

export async function addRule(r: { name: string; matchTerms: string | string[]; weight?: number; active?: boolean }) {
  const [row] = await db
    .insert(urgencyRules)
    .values({ name: r.name.trim(), matchTerms: cleanTerms(r.matchTerms), weight: clampWeight(r.weight ?? 1), active: r.active ?? true })
    .returning();
  return row;
}

export async function updateRule(id: number, p: { name?: string; matchTerms?: string | string[]; weight?: number; active?: boolean }) {
  const set: Partial<typeof urgencyRules.$inferInsert> = {};
  if (p.name != null) set.name = p.name.trim();
  if (p.matchTerms != null) set.matchTerms = cleanTerms(p.matchTerms);
  if (p.weight != null) set.weight = clampWeight(p.weight);
  if (p.active != null) set.active = p.active;
  if (!Object.keys(set).length) return (await db.select().from(urgencyRules).where(eq(urgencyRules.id, id)))[0];
  const [row] = await db.update(urgencyRules).set(set).where(eq(urgencyRules.id, id)).returning();
  return row;
}

export async function deleteRule(id: number) {
  const [row] = await db.delete(urgencyRules).where(eq(urgencyRules.id, id)).returning();
  return row;
}

const clampWeight = (w: number) => Math.max(0.1, Math.min(5, Math.round(w * 10) / 10));

/* ---------- Sources ---------- */

export const listSources = () => db.select().from(sources).orderBy(asc(sources.id));

/** Fetches and parses the feed first; throws a readable error if it isn't RSS/Atom. */
export async function validateFeed(url: string) {
  if (!/^https?:\/\//i.test(url)) throw new Error("URL must start with http:// or https://");
  const feed = await fetchFeed(url);
  if (!feed.entries.length) throw new Error("Feed parsed but has no items");
  return { title: feed.title, items: feed.entries.length, sample: feed.entries.slice(0, 3).map((e) => e.title) };
}

export async function addSource(s: { url: string; category: Category; fetchIntervalMinutes?: number; name?: string }) {
  const check = await validateFeed(s.url);
  const [row] = await db
    .insert(sources)
    .values({
      name: s.name?.trim() || check.title?.trim() || new URL(s.url).hostname,
      url: s.url.trim(),
      category: s.category,
      fetchIntervalMinutes: clampInterval(s.fetchIntervalMinutes ?? 30),
    })
    .returning();
  return { source: row, check };
}

export async function updateSource(
  id: number,
  p: { name?: string; url?: string; category?: Category; fetchIntervalMinutes?: number; active?: boolean },
) {
  if (p.url) await validateFeed(p.url);
  const set: Partial<typeof sources.$inferInsert> = {};
  if (p.name != null) set.name = p.name.trim();
  if (p.url != null) set.url = p.url.trim();
  if (p.category != null) set.category = p.category;
  if (p.fetchIntervalMinutes != null) set.fetchIntervalMinutes = clampInterval(p.fetchIntervalMinutes);
  if (p.active != null) {
    set.active = p.active;
    if (p.active) {
      set.nextFetchAt = null;
      set.failureCount = 0;
    }
  }
  if (!Object.keys(set).length) return (await db.select().from(sources).where(eq(sources.id, id)))[0];
  const [row] = await db.update(sources).set(set).where(eq(sources.id, id)).returning();
  return row;
}

export async function deleteSource(id: number) {
  const [row] = await db.delete(sources).where(eq(sources.id, id)).returning();
  return row;
}

const clampInterval = (m: number) => Math.max(5, Math.min(1440 * 7, Math.round(m)));
