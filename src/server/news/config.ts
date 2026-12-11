// Urgency settings, rules and sources (VITA-109). The one service layer for these tables:
// Settings › News (src/app/(app)/settings/sections/news.tsx) and the MCP tools both call it.
// Functions throw an Error with a readable message on invalid input.
import { asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { activity, itemScores, items, sources, urgencyRules, urgencySettings } from "@/db/schema";
import { NOT_SCORED_REASON, STRENGTHS, finalScore, muteFor, tierFor, type Rule, type Strength } from "./scoring-core";
import { fetchFeed } from "./feeds";

export const DEFAULT_BASE_PROMPT =
  "I'm an IT project manager in M&A and build ventures on the side. Flag news as urgent if it needs action from me within 48 hours, affects software I run, or changes funding, regulation or deadlines for my projects. Ignore opinion pieces.";

export const MODELS = ["haiku", "sonnet"] as const;
export const NOTIFY_MODES = ["push_90", "digest", "off"] as const;
export const RULE_KINDS = ["boost", "mute"] as const;
export const CATEGORIES = ["tech", "yc", "world", "research"] as const;
export const INTERVALS = [15, 30, 60, 180, 1440] as const;
export type Category = (typeof CATEGORIES)[number];
export type RuleKind = (typeof RULE_KINDS)[number];

export type UrgencySettings = {
  basePrompt: string;
  threshold: number;
  model: (typeof MODELS)[number];
  notifyMode: string;
  /** Max items the model scores per day. */
  dailyLimit: number;
};

const envLimit = () => {
  const n = Number(process.env.SCORING_DAILY_LIMIT);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 500;
};

/** Who made a change. MCP calls are logged by the MCP server, so only user changes are written here. */
export type Actor = "user" | "claude_mcp" | "system";

// Same text as logSettingsChange in src/server/assistant/profile.ts (that file is server-only; the worker imports this one).
async function log(labels: string[], actor: Actor) {
  if (actor !== "user" || !labels.length) return;
  try {
    await db.insert(activity).values({ text: `Settings changed: ${labels.join(", ")}`, actor });
  } catch {}
}

export async function getUrgencySettings(): Promise<UrgencySettings> {
  const [row] = await db.select().from(urgencySettings).where(eq(urgencySettings.id, 1));
  if (!row) return { basePrompt: DEFAULT_BASE_PROMPT, threshold: 80, model: "haiku", notifyMode: "push_90", dailyLimit: envLimit() };
  return {
    basePrompt: row.basePrompt,
    threshold: row.threshold,
    model: row.model === "sonnet" ? "sonnet" : "haiku",
    notifyMode: (NOTIFY_MODES as readonly string[]).includes(row.notifyMode) ? row.notifyMode : "push_90",
    dailyLimit: row.dailyLimit ?? envLimit(),
  };
}

export function validateUrgencyPatch(p: Partial<UrgencySettings>): string | null {
  if (p.threshold !== undefined && (!Number.isFinite(p.threshold) || p.threshold < 50 || p.threshold > 100))
    return "Threshold must be between 50 and 100.";
  if (p.model !== undefined && !(MODELS as readonly string[]).includes(p.model)) return "Model must be haiku or sonnet.";
  if (p.notifyMode !== undefined && !(NOTIFY_MODES as readonly string[]).includes(p.notifyMode))
    return `Notify mode must be one of ${NOTIFY_MODES.join(", ")}.`;
  if (p.basePrompt !== undefined && p.basePrompt.trim().length < 10) return "The base prompt is too short.";
  if (p.dailyLimit !== undefined && (!Number.isFinite(p.dailyLimit) || p.dailyLimit < 0 || p.dailyLimit > 10000))
    return "Daily budget must be between 0 and 10,000 items.";
  return null;
}

/** Saves settings. A threshold change re-tiers stored scores (no model call). */
export async function updateUrgencySettings(patch: Partial<UrgencySettings>, actor: Actor = "claude_mcp"): Promise<UrgencySettings> {
  const err = validateUrgencyPatch(patch);
  if (err) throw new Error(err);
  const cur = await getUrgencySettings();
  const next: UrgencySettings = {
    basePrompt: patch.basePrompt?.trim() || cur.basePrompt,
    threshold: patch.threshold != null ? Math.round(patch.threshold) : cur.threshold,
    model: patch.model ?? cur.model,
    notifyMode: patch.notifyMode ?? cur.notifyMode,
    dailyLimit: patch.dailyLimit != null ? Math.round(patch.dailyLimit) : cur.dailyLimit,
  };
  await db.insert(urgencySettings).values({ id: 1, ...next }).onConflictDoUpdate({ target: urgencySettings.id, set: next });
  if (next.threshold !== cur.threshold) await reapplyRules();
  await log(
    [
      next.basePrompt !== cur.basePrompt && "urgency prompt",
      next.threshold !== cur.threshold && "urgency threshold",
      next.model !== cur.model && "urgency model",
      next.notifyMode !== cur.notifyMode && "urgency notify",
      next.dailyLimit !== cur.dailyLimit && "AI daily budget",
    ].filter(Boolean) as string[],
    actor,
  );
  return next;
}

/**
 * Re-applies the saved rules and threshold to every stored score without the model:
 * mutes, boost weights, scopes and tiers. An item that was muted before it got a model
 * score loses its score row so the worker scores it again (if it's still in the 48 h queue).
 */
export async function reapplyRules() {
  const [settings, rules] = await Promise.all([getUrgencySettings(), listRules()]);
  const rows = await db
    .select({
      itemId: itemScores.itemId,
      score: itemScores.score,
      tier: itemScores.tier,
      modelScore: itemScores.modelScore,
      matchedRule: itemScores.matchedRule,
      mutedBy: itemScores.mutedBy,
      reason: itemScores.reason,
      dismissedAt: itemScores.dismissedAt,
      title: items.title,
      summary: items.summary,
      category: items.category,
      sourceId: items.sourceId,
    })
    .from(itemScores)
    .innerJoin(items, eq(items.id, itemScores.itemId));
  const requeue: number[] = [];
  for (const r of rows) {
    const mute = muteFor(r, rules);
    let next: { score: number; tier: (typeof r)["tier"]; mutedBy: string | null; reason?: string } | null = null;
    if (mute) next = { score: 0, tier: "normal", mutedBy: mute };
    else if (r.modelScore != null && r.reason !== NOT_SCORED_REASON) {
      const score = finalScore(r.modelScore, r.matchedRule, rules, r);
      next = { score, tier: tierFor(score, settings.threshold), mutedBy: null };
    } else if (r.mutedBy) {
      if (r.dismissedAt) next = { score: 0, tier: "normal", mutedBy: null, reason: NOT_SCORED_REASON };
      else requeue.push(r.itemId);
    }
    if (!next || (next.score === r.score && next.tier === r.tier && next.mutedBy === r.mutedBy && !next.reason)) continue;
    await db.update(itemScores).set(next).where(eq(itemScores.itemId, r.itemId));
  }
  if (requeue.length) await db.delete(itemScores).where(inArray(itemScores.itemId, requeue));
}

/* ---------- Rules ---------- */

export type RuleInput = {
  name: string;
  matchTerms: string | string[];
  kind?: RuleKind;
  strength?: Strength;
  weight?: number;
  active?: boolean;
  scopeCategory?: Category | null;
  scopeSourceId?: number | null;
};

export const listRules = () => db.select().from(urgencyRules).orderBy(asc(urgencyRules.id));

const cleanTerms = (t: string | string[]) =>
  (Array.isArray(t) ? t : t.split(","))
    .map((x) => x.trim())
    .filter(Boolean)
    .join(", ");

const clampWeight = (w: number) => Math.max(0.1, Math.min(5, Math.round(w * 10) / 10));

export function validateRule(r: Partial<RuleInput>): string | null {
  if (r.name !== undefined && !r.name.trim()) return "Give the rule a name.";
  if (r.matchTerms !== undefined && !cleanTerms(r.matchTerms)) return "Add at least one keyword.";
  if (r.kind !== undefined && !(RULE_KINDS as readonly string[]).includes(r.kind)) return "Kind must be boost or mute.";
  if (r.strength !== undefined && !(r.strength in STRENGTHS)) return "Strength must be low, normal or high.";
  if (r.weight !== undefined && (!Number.isFinite(r.weight) || r.weight < 0.1 || r.weight > 5)) return "Weight must be between 0.1 and 5.";
  if (r.scopeCategory != null && !(CATEGORIES as readonly string[]).includes(r.scopeCategory))
    return `Category must be one of ${CATEGORIES.join(", ")}.`;
  return null;
}

function ruleValues(r: Partial<RuleInput>): Partial<typeof urgencyRules.$inferInsert> {
  const set: Partial<typeof urgencyRules.$inferInsert> = {};
  if (r.name !== undefined) set.name = r.name.trim();
  if (r.matchTerms !== undefined) set.matchTerms = cleanTerms(r.matchTerms);
  if (r.kind !== undefined) set.kind = r.kind;
  if (r.strength !== undefined) set.weight = STRENGTHS[r.strength];
  else if (r.weight !== undefined) set.weight = clampWeight(r.weight);
  if (r.active !== undefined) set.active = r.active;
  if (r.scopeCategory !== undefined) set.scopeCategory = r.scopeCategory;
  if (r.scopeSourceId !== undefined) set.scopeSourceId = r.scopeSourceId;
  return set;
}

async function checkRule(r: Partial<RuleInput>, selfId?: number) {
  const err = validateRule(r);
  if (err) throw new Error(err);
  if (r.name !== undefined) {
    const clash = (await listRules()).find((x) => x.id !== selfId && x.name.toLowerCase() === r.name!.trim().toLowerCase());
    if (clash) throw new Error(`There is already a rule named "${clash.name}".`);
  }
  if (r.scopeSourceId != null) {
    const [s] = await db.select({ id: sources.id }).from(sources).where(eq(sources.id, r.scopeSourceId));
    if (!s) throw new Error(`No source ${r.scopeSourceId}.`);
  }
}

type RuleOpts = { actor?: Actor; reapply?: boolean };

export async function addRule(r: RuleInput, { actor = "claude_mcp", reapply = true }: RuleOpts = {}) {
  await checkRule(r);
  const [row] = await db
    .insert(urgencyRules)
    .values({ weight: STRENGTHS.normal, kind: "boost", active: true, ...ruleValues(r) } as typeof urgencyRules.$inferInsert)
    .returning();
  if (reapply) await reapplyRules();
  await log([`urgency rule "${row.name}" added`], actor);
  return row;
}

export async function updateRule(id: number, p: Partial<RuleInput>, { actor = "claude_mcp", reapply = true }: RuleOpts = {}) {
  await checkRule(p, id);
  const set = ruleValues(p);
  const [row] = Object.keys(set).length
    ? await db.update(urgencyRules).set(set).where(eq(urgencyRules.id, id)).returning()
    : await db.select().from(urgencyRules).where(eq(urgencyRules.id, id));
  if (row && Object.keys(set).length) {
    if (reapply) await reapplyRules();
    await log([`urgency rule "${row.name}"`], actor);
  }
  return row;
}

export async function deleteRule(id: number, { actor = "claude_mcp", reapply = true }: RuleOpts = {}) {
  const [row] = await db.delete(urgencyRules).where(eq(urgencyRules.id, id)).returning();
  if (row) {
    if (reapply) await reapplyRules();
    await log([`urgency rule "${row.name}" deleted`], actor);
  }
  return row;
}

/** Settings › News "Save changes": settings plus the whole edited rule list, then one re-apply. */
export async function saveRuleSet(
  settings: Partial<UrgencySettings>,
  rules: (RuleInput & { id?: number; deleted?: boolean })[],
  actor: Actor = "user",
) {
  for (const r of rules) {
    const label = r.name?.trim() || "New rule";
    try {
      if (!r.deleted) await checkRule(r, r.id);
    } catch (e) {
      throw new Error(`${label}: ${(e as Error).message}`);
    }
  }
  const names = rules.filter((r) => !r.deleted).map((r) => r.name.trim().toLowerCase());
  const dupe = names.find((n, i) => names.indexOf(n) !== i);
  if (dupe) throw new Error(`Two rules are named "${dupe}". Rule names must be unique.`);
  const err = validateUrgencyPatch(settings);
  if (err) throw new Error(err);
  // Deletes and renames first so a new rule can take a freed name.
  for (const r of rules.filter((x) => x.deleted && x.id)) await deleteRule(r.id!, { actor, reapply: false });
  for (const r of rules.filter((x) => !x.deleted && x.id)) await updateRule(r.id!, r, { actor, reapply: false });
  /** Ids of the new rules, in the order they were passed (the form keeps editing them after a save). */
  const addedIds: number[] = [];
  for (const r of rules.filter((x) => !x.deleted && !x.id)) addedIds.push((await addRule(r, { actor, reapply: false })).id);
  await updateUrgencySettings(settings, actor);
  await reapplyRules();
  return { addedIds };
}

/* ---------- Sources ---------- */

export function intervalLabel(min: number) {
  if (min >= 1440) return min === 1440 ? "daily" : `${Math.round(min / 1440)} d`;
  if (min >= 60) return `${Math.round(min / 60)} h`;
  return `${min} min`;
}

export async function listSources() {
  const rows = await db.select().from(sources).orderBy(asc(sources.name));
  return rows.map((s) => ({ ...s, intervalLabel: intervalLabel(s.fetchIntervalMinutes) }));
}

/** Fetches and parses the feed first; throws a readable error if it isn't RSS/Atom. */
export async function validateFeed(url: string) {
  if (!/^https?:\/\//i.test(url)) throw new Error("Enter a full URL starting with http:// or https://.");
  let feed: Awaited<ReturnType<typeof fetchFeed>>;
  try {
    feed = await fetchFeed(url);
  } catch (e) {
    if (e instanceof Error && e.name === "TimeoutError") throw new Error("The feed didn't answer within 20 s.");
    throw new Error(`That URL isn't a readable RSS or Atom feed (${e instanceof Error ? e.message : String(e)}).`);
  }
  if (!feed.entries.length) throw new Error("The feed has no items.");
  return { title: feed.title, items: feed.entries.length, sample: feed.entries.slice(0, 3).map((e) => e.title) };
}

const clampInterval = (m: number) => Math.max(5, Math.min(1440 * 7, Math.round(m)));

export async function addSource(
  s: { url: string; category: Category; fetchIntervalMinutes?: number; name?: string },
  actor: Actor = "claude_mcp",
) {
  if (!(CATEGORIES as readonly string[]).includes(s.category)) throw new Error(`Category must be one of ${CATEGORIES.join(", ")}.`);
  const url = s.url.trim();
  const [dupe] = await db.select({ name: sources.name }).from(sources).where(eq(sources.url, url));
  if (dupe) throw new Error(`That feed is already a source ("${dupe.name}").`);
  const check = await validateFeed(url);
  const [row] = await db
    .insert(sources)
    .values({
      name: s.name?.trim() || check.title?.trim().slice(0, 80) || new URL(url).hostname,
      url,
      category: s.category,
      fetchIntervalMinutes: clampInterval(s.fetchIntervalMinutes ?? 30),
    })
    .returning();
  await log([`source "${row.name}" added`], actor);
  return { source: row, check };
}

export async function updateSource(
  id: number,
  p: { name?: string; url?: string; category?: Category; fetchIntervalMinutes?: number; active?: boolean },
  actor: Actor = "claude_mcp",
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
  if (row) await log([p.active != null && Object.keys(set).length <= 3 ? `source "${row.name}" ${row.active ? "resumed" : "paused"}` : `source "${row.name}"`], actor);
  return row;
}

export async function deleteSource(id: number, actor: Actor = "claude_mcp") {
  const [row] = await db.delete(sources).where(eq(sources.id, id)).returning();
  if (row) await log([`source "${row.name}" deleted`], actor);
  return row;
}

export type { Rule };
