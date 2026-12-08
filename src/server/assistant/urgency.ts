import "server-only";
// Urgency engine settings + rules edited from the Assistant page (VITA-104).
// The News milestone owns ingestion and scoring; this only edits the rows they read.
import { and, asc, eq, gte, sql } from "drizzle-orm";
import { db } from "@/db";
import { items, itemScores, urgencyRules, urgencySettings } from "@/db/schema";
import { logSettingsChange, type Actor } from "./profile";
import { countMatches, tierCounts, type DraftRule } from "./urgency-core";

export const DEFAULT_BASE_PROMPT =
  "Flag news as urgent if it needs action from me within 48 hours, affects software I run, or changes funding, regulation or deadlines for my projects. Ignore opinion pieces.";
export const MODELS = ["haiku", "sonnet"] as const;
export const NOTIFY_MODES = ["push_90", "digest", "off"] as const;
export const IMPORTANT_MIN = 60; // same as the News scoring core

export type UrgencySettings = { basePrompt: string; threshold: number; model: (typeof MODELS)[number]; notifyMode: string };

export async function getUrgencySettings(): Promise<UrgencySettings> {
  const [row] = await db.select().from(urgencySettings).where(eq(urgencySettings.id, 1));
  if (!row) return { basePrompt: DEFAULT_BASE_PROMPT, threshold: 80, model: "haiku", notifyMode: "push_90" };
  return {
    basePrompt: row.basePrompt,
    threshold: row.threshold,
    model: (MODELS as readonly string[]).includes(row.model) ? (row.model as UrgencySettings["model"]) : "haiku",
    notifyMode: row.notifyMode,
  };
}

export function validateUrgencyPatch(p: Partial<UrgencySettings>): string | null {
  if (p.threshold !== undefined && (!Number.isFinite(p.threshold) || p.threshold < 50 || p.threshold > 100))
    return "threshold must be between 50 and 100.";
  if (p.model !== undefined && !(MODELS as readonly string[]).includes(p.model)) return "model must be haiku or sonnet.";
  if (p.notifyMode !== undefined && !(NOTIFY_MODES as readonly string[]).includes(p.notifyMode))
    return `notifyMode must be one of ${NOTIFY_MODES.join(", ")}.`;
  if (p.basePrompt !== undefined && p.basePrompt.trim().length < 10) return "basePrompt is too short.";
  return null;
}

export async function saveUrgencySettings(patch: Partial<UrgencySettings>, actor: Actor = "user") {
  const err = validateUrgencyPatch(patch);
  if (err) return { error: err };
  const cur = await getUrgencySettings();
  const next = { ...cur, ...patch, threshold: Math.round(patch.threshold ?? cur.threshold) };
  await db
    .insert(urgencySettings)
    .values({ id: 1, ...next })
    .onConflictDoUpdate({ target: urgencySettings.id, set: next });
  if (next.threshold !== cur.threshold) {
    // Re-apply tiers to stored scores (no model call), same rule as the News scoring core.
    await db.update(itemScores).set({
      tier: sql`case when ${itemScores.score} >= ${next.threshold} then 'urgent'::score_tier when ${itemScores.score} >= ${IMPORTANT_MIN} then 'important'::score_tier else 'normal'::score_tier end`,
    });
  }
  const labels = [
    next.basePrompt !== cur.basePrompt && "urgency prompt",
    next.threshold !== cur.threshold && "urgency threshold",
    next.model !== cur.model && "urgency model",
    next.notifyMode !== cur.notifyMode && "urgency notify",
  ].filter(Boolean) as string[];
  if (labels.length) await logSettingsChange(labels, actor);
  return { data: next };
}

/* ---- Rules ---- */

export async function listRules() {
  return db.select().from(urgencyRules).orderBy(asc(urgencyRules.id));
}

function cleanTerms(s: string) {
  return s
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean)
    .join(", ");
}

export function validateRule(r: { name?: string; matchTerms?: string; weight?: number }): string | null {
  if (r.name !== undefined && !r.name.trim()) return "Rule name can't be empty.";
  if (r.matchTerms !== undefined && !cleanTerms(r.matchTerms)) return "Add at least one match term (comma separated).";
  if (r.weight !== undefined && (!Number.isFinite(r.weight) || r.weight < 0.1 || r.weight > 5)) return "weight must be between 0.1 and 5.";
  return null;
}

export async function addRule(r: { name: string; matchTerms: string; weight?: number; active?: boolean }, actor: Actor = "user") {
  const err = validateRule(r);
  if (err) return { error: err };
  const [row] = await db
    .insert(urgencyRules)
    .values({ name: r.name.trim(), matchTerms: cleanTerms(r.matchTerms), weight: r.weight ?? 1, active: r.active ?? true })
    .returning();
  await logSettingsChange([`urgency rule "${row.name}" added`], actor);
  return { data: row };
}

export async function updateRule(
  id: number,
  patch: { name?: string; matchTerms?: string; weight?: number; active?: boolean },
  actor: Actor = "user",
) {
  const err = validateRule(patch);
  if (err) return { error: err };
  const set: Partial<typeof urgencyRules.$inferInsert> = {};
  if (patch.name !== undefined) set.name = patch.name.trim();
  if (patch.matchTerms !== undefined) set.matchTerms = cleanTerms(patch.matchTerms);
  if (patch.weight !== undefined) set.weight = patch.weight;
  if (patch.active !== undefined) set.active = patch.active;
  const [row] = await db.update(urgencyRules).set(set).where(eq(urgencyRules.id, id)).returning();
  if (!row) return { error: `No rule ${id}.` };
  await logSettingsChange([`urgency rule "${row.name}"`], actor);
  return { data: row };
}

export async function deleteRule(id: number, actor: Actor = "user") {
  const [row] = await db.delete(urgencyRules).where(eq(urgencyRules.id, id)).returning();
  if (!row) return { error: `No rule ${id}.` };
  await logSettingsChange([`urgency rule "${row.name}" deleted`], actor);
  return { data: row };
}

/**
 * "Test on last 24 h": counts per tier for the items of the last 24 h with the draft
 * threshold, and how many items each draft rule matches. No model call, nothing saved.
 */
export async function testOnLast24h(draft: { threshold: number; rules: DraftRule[] }) {
  const since = new Date(Date.now() - 24 * 3600 * 1000);
  const rows = await db
    .select({ title: items.title, summary: items.summary, score: itemScores.score })
    .from(items)
    .leftJoin(itemScores, eq(itemScores.itemId, items.id))
    .where(and(gte(items.createdAt, since)));
  const cur = await getUrgencySettings();
  const scores = rows.map((r) => r.score);
  return {
    total: rows.length,
    unscored: scores.filter((s) => s == null).length,
    draft: tierCounts(scores, draft.threshold),
    current: tierCounts(scores, cur.threshold),
    rules: draft.rules.map((r) => ({ name: r.name, matches: countMatches(r, rows) })),
  };
}
