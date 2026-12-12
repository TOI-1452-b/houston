// Urgency scoring with Claude (VITA-95). Disabled gracefully without an Anthropic key.
import Anthropic from "@anthropic-ai/sdk";
import { and, desc, eq, gte, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { itemScores, items, sources } from "@/db/schema";
import { getSetting, setSetting } from "@/lib/settings";
import { getUrgencySettings, listRules, reapplyRules, type UrgencySettings } from "./config";
import {
  BATCH_SIZE,
  NOT_SCORED_REASON,
  RESPONSE_SCHEMA,
  ScoreParseError,
  buildSystemPrompt,
  buildUserPrompt,
  chunk,
  finalScore,
  modelId,
  muteFor,
  parseScoreResponse,
  prefilter,
  tierFor,
  type ModelScore,
  type Rule,
  type ScoreInput,
  type Tier,
} from "./scoring-core";

const DAY_COUNTER_KEY = "news.scoring.daily";
/** Only items this recent are picked up from the queue. */
const QUEUE_WINDOW_HOURS = 48;

/** Max items the model scores per day (Settings › News › AI). */
export const dailyLimit = async () => (await getUrgencySettings()).dailyLimit;

export async function getAnthropicKey(): Promise<string | null> {
  try {
    const k = await getSetting<string | null>("anthropic.apiKey", null);
    if (k && k.trim()) return k.trim();
  } catch (e) {
    console.warn("[news] cannot read anthropic.apiKey", e instanceof Error ? e.message : e);
  }
  return process.env.ANTHROPIC_API_KEY?.trim() || null;
}

export async function scoringStatus() {
  const [key, used, limit] = await Promise.all([getAnthropicKey(), usedToday(), dailyLimit()]);
  const [{ queued }] = await db
    .select({ queued: sql<number>`count(*)::int` })
    .from(items)
    .leftJoin(itemScores, eq(itemScores.itemId, items.id))
    .where(and(isNull(itemScores.id), gte(items.createdAt, new Date(Date.now() - QUEUE_WINDOW_HOURS * 3600_000))));
  return { enabled: !!key, usedToday: used, dailyLimit: limit, queued };
}

async function usedToday(): Promise<number> {
  const today = new Date().toISOString().slice(0, 10);
  const c = await getSetting<{ date: string; n: number } | null>(DAY_COUNTER_KEY, null);
  return c?.date === today ? c.n : 0;
}

async function addUsed(n: number) {
  if (!n) return;
  const today = new Date().toISOString().slice(0, 10);
  await setSetting(DAY_COUNTER_KEY, { date: today, n: (await usedToday()) + n });
}

type Scored = {
  itemId: number;
  modelScore: number | null;
  score: number;
  tier: Tier;
  matchedRule: string | null;
  mutedBy: string | null;
  reason: string;
  oneLineSummary: string | null;
  model: string | null;
};

async function sourceNames() {
  const rows = await db.select({ id: sources.id, name: sources.name }).from(sources);
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** One model call for up to 20 items. Throws ScoreParseError on unusable output. */
async function callModel(client: Anthropic, model: string, system: string, batch: (ScoreInput & { hints: string[] })[], ruleNames: string[]) {
  const res = await client.messages.create({
    model,
    max_tokens: 8000,
    system,
    output_config: { effort: "low", format: { type: "json_schema", schema: RESPONSE_SCHEMA as unknown as Record<string, unknown> } },
    messages: [{ role: "user", content: `Rate these ${batch.length} news items:\n${buildUserPrompt(batch)}` }],
  });
  if (res.stop_reason === "refusal") throw new ScoreParseError("Model declined the request");
  const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  return parseScoreResponse(text, batch.map((b) => b.id), ruleNames);
}

const mutedScore = (itemId: number, rule: string): Scored => ({
  itemId,
  modelScore: null,
  score: 0,
  tier: "normal",
  matchedRule: null,
  mutedBy: rule,
  reason: `Muted by rule "${rule}"`,
  oneLineSummary: null,
  model: null,
});

/** Items a mute rule catches get a muted score without a model call; the rest go to the model. */
export function splitMuted<T extends ScoreInput>(inputs: T[], rules: Rule[]) {
  const muted: Scored[] = [];
  const rest: T[] = [];
  for (const i of inputs) {
    const m = muteFor(i, rules);
    if (m) muted.push(mutedScore(i.id, m));
    else rest.push(i);
  }
  return { muted, rest };
}

/**
 * Scores items in batches of 20. Invalid JSON (or missing items) is retried once;
 * after that the items are "normal" with reason "not scored". Muted items must be split off first.
 */
export async function scoreInputs(
  inputs: ScoreInput[],
  settings: UrgencySettings,
  rules: Rule[],
  apiKey: string,
): Promise<Scored[]> {
  if (!inputs.length) return [];
  const client = new Anthropic({ apiKey, maxRetries: 2 });
  const model = modelId(settings.model);
  const system = buildSystemPrompt(settings.basePrompt, rules, await sourceNames());
  const ruleNames = rules.filter((r) => r.active && r.kind !== "mute").map((r) => r.name);
  const byId = new Map(inputs.map((i) => [i.id, i]));
  const out: Scored[] = [];
  const toScored = (m: ModelScore): Scored => {
    const score = finalScore(m.score, m.matchedRule, rules, byId.get(m.id));
    return {
      itemId: m.id,
      modelScore: m.score,
      score,
      tier: tierFor(score, settings.threshold),
      matchedRule: m.matchedRule,
      mutedBy: null,
      reason: m.reason,
      oneLineSummary: m.oneLineSummary || null,
      model,
    };
  };
  for (const batch of chunk(inputs.map((i) => ({ ...i, hints: prefilter(i, rules) })), BATCH_SIZE)) {
    let pending = batch;
    for (let attempt = 0; attempt < 2 && pending.length; attempt++) {
      try {
        const got = await callModel(client, model, system, pending, ruleNames);
        const ids = new Set(got.map((g) => g.id));
        out.push(...got.map(toScored));
        pending = pending.filter((p) => !ids.has(p.id));
      } catch (e) {
        if (!(e instanceof ScoreParseError)) throw e; // API errors: leave queued, try next run
        console.warn(`[news] scoring attempt ${attempt + 1} failed: ${e.message}`);
      }
    }
    for (const p of pending)
      out.push({ itemId: p.id, modelScore: 0, score: 0, tier: "normal", matchedRule: null, mutedBy: null, reason: NOT_SCORED_REASON, oneLineSummary: null, model: null });
  }
  return out;
}

async function persist(scored: Scored[]) {
  for (const s of scored) {
    const values = {
      score: s.score,
      modelScore: s.modelScore,
      tier: s.tier,
      matchedRule: s.matchedRule,
      mutedBy: s.mutedBy,
      reason: s.reason,
      oneLineSummary: s.oneLineSummary,
      model: s.model,
    };
    // Keeps dismissedAt on re-score.
    await db
      .insert(itemScores)
      .values({ itemId: s.itemId, ...values })
      .onConflictDoUpdate({ target: itemScores.itemId, set: { ...values, createdAt: new Date() } });
  }
}

const inputSelect = {
  id: items.id,
  title: items.title,
  summary: items.summary,
  source: sources.name,
  sourceId: items.sourceId,
  category: items.category,
};

/** Worker job: scores queued items (no score row yet), rule matches first, within the daily budget. */
export async function scoreQueued(): Promise<{ status: "disabled" | "limit" | "ok"; scored: number }> {
  const key = await getAnthropicKey();
  if (!key) return { status: "disabled", scored: 0 };
  const [settings, rules] = await Promise.all([getUrgencySettings(), listRules()]);
  const queued = await db
    .select(inputSelect)
    .from(items)
    .innerJoin(sources, eq(sources.id, items.sourceId))
    .leftJoin(itemScores, eq(itemScores.itemId, items.id))
    .where(and(isNull(itemScores.id), gte(items.createdAt, new Date(Date.now() - QUEUE_WINDOW_HOURS * 3600_000))))
    .orderBy(desc(items.createdAt))
    .limit(200);
  if (!queued.length) return { status: "ok", scored: 0 };
  // Muted items need no model call and don't count against the budget.
  const { muted, rest } = splitMuted(queued, rules);
  await persist(muted);
  const room = settings.dailyLimit - (await usedToday());
  if (room <= 0) {
    if (rest.length) console.log(`[news] scoring daily budget reached (${settings.dailyLimit}), waiting for tomorrow`);
    return { status: rest.length ? "limit" : "ok", scored: muted.length };
  }
  // Pre-filter: items matching a boost rule are scored first.
  const ranked = [...rest].sort((a, b) => prefilter(b, rules).length - prefilter(a, rules).length);
  const take = ranked.slice(0, Math.min(room, 100));
  const scored = await scoreInputs(take, settings, rules, key);
  await persist(scored);
  await addUsed(take.length);
  if (take.length) console.log(`[news] scored ${take.length} items (${await usedToday()}/${settings.dailyLimit} today)`);
  return { status: "ok", scored: take.length + muted.length };
}

async function recentInputs(hours: number) {
  return db
    .select({
      ...inputSelect,
      modelScore: itemScores.modelScore,
      matchedRule: itemScores.matchedRule,
      reason: itemScores.reason,
      tier: itemScores.tier,
      mutedBy: itemScores.mutedBy,
    })
    .from(items)
    .innerJoin(sources, eq(sources.id, items.sourceId))
    .leftJoin(itemScores, eq(itemScores.itemId, items.id))
    .where(gte(sql`coalesce(${items.publishedAt}, ${items.createdAt})`, new Date(Date.now() - hours * 3600_000).toISOString()))
    .orderBy(desc(items.createdAt))
    .limit(5000);
}

export type Proposal = Partial<UrgencySettings> & { rules?: Rule[] };

/** Text the model sees: base prompt, model and the active boost rules (names, terms, scopes). */
const modelInputsKey = (s: UrgencySettings, rules: Rule[]) =>
  JSON.stringify([
    s.basePrompt.trim(),
    s.model,
    rules
      .filter((r) => r.active && r.kind !== "mute")
      .map((r) => [r.name, r.matchTerms, r.scopeCategory ?? null, r.scopeSourceId ?? null])
      .sort(),
  ]);

export type TestResult = Awaited<ReturnType<typeof testUrgencySettings>>;

/**
 * "Preview on last 24 h": tier counts with proposed settings next to today's counts, never writes scores.
 * Threshold, strengths and mutes are applied to the stored model scores (free).
 * A changed prompt, model or boost keywords asks the model again (needs a key; counts against the budget).
 */
export async function testUrgencySettings(proposal: Proposal, hours = 24, opts: { allowModel?: boolean } = {}) {
  const [saved, savedRules] = await Promise.all([getUrgencySettings(), listRules()]);
  const settings: UrgencySettings = { ...saved, ...stripUndefined(proposal) };
  const rules = proposal.rules ?? (savedRules as Rule[]);
  const recent = await recentInputs(hours);
  const needsModel = modelInputsKey(settings, rules) !== modelInputsKey(saved, savedRules as Rule[]);
  const counts: Record<Tier, number> = { urgent: 0, important: 0, normal: 0 };
  const current: Record<Tier, number> = { urgent: 0, important: 0, normal: 0 };
  for (const r of recent) if (r.tier && r.reason !== NOT_SCORED_REASON) current[r.tier]++;
  const examples: { id: number; title: string; source: string; score: number; tier: Tier; matchedRule: string | null }[] = [];
  let unscored = 0;
  let method: "reweighted" | "model" = "reweighted";

  const { muted: mutedRows, rest } = splitMuted(recent, rules);
  const muted = mutedRows.length;
  counts.normal += muted;

  if (!needsModel || opts.allowModel === false) {
    for (const r of rest) {
      if (r.modelScore == null || r.reason === NOT_SCORED_REASON) {
        unscored++;
        continue;
      }
      const score = finalScore(r.modelScore, r.matchedRule, rules, r);
      const tier = tierFor(score, settings.threshold);
      counts[tier]++;
      examples.push({ id: r.id, title: r.title, source: r.source, score, tier, matchedRule: r.matchedRule });
    }
  } else {
    const key = await getAnthropicKey();
    if (!key) throw new Error("Previewing a changed prompt, model or keywords needs an Anthropic API key (Settings › Email and API keys).");
    method = "model";
    const room = settings.dailyLimit - (await usedToday());
    if (room <= 0) throw new Error(`Today's AI budget is used up (${settings.dailyLimit} items). Try again tomorrow or raise the budget.`);
    const take = rest.slice(0, Math.max(0, Math.min(room, 200)));
    unscored += rest.length - take.length;
    const scored = await scoreInputs(take, settings, rules, key);
    await addUsed(take.length);
    for (const s of scored) {
      const it = take.find((t) => t.id === s.itemId);
      if (s.reason === NOT_SCORED_REASON) {
        unscored++;
        continue;
      }
      counts[s.tier]++;
      examples.push({ id: s.itemId, title: it?.title ?? "", source: it?.source ?? "", score: s.score, tier: s.tier, matchedRule: s.matchedRule });
    }
  }
  examples.sort((a, b) => b.score - a.score);
  return {
    hours,
    items: recent.length,
    method,
    needsModel,
    threshold: settings.threshold,
    counts,
    current,
    muted,
    unscored,
    top: examples.slice(0, 5),
  };
}

/** Re-scores the last N hours with the saved settings and stores the result. */
export async function rescoreRecent(hours = 24) {
  const [settings, rules] = await Promise.all([getUrgencySettings(), listRules()]);
  const key = await getAnthropicKey();
  if (!key) {
    await reapplyRules();
    return {
      method: "reweighted" as const,
      rescored: 0,
      note: "No Anthropic key: re-applied rules and threshold to stored scores only.",
    };
  }
  const recent = await recentInputs(hours);
  const { muted, rest } = splitMuted(recent, rules as Rule[]);
  await persist(muted);
  const room = settings.dailyLimit - (await usedToday());
  const take = rest.slice(0, Math.max(0, Math.min(room, 200)));
  const scored = await scoreInputs(take, settings, rules as Rule[], key);
  await persist(scored);
  await addUsed(take.length);
  return { method: "model" as const, rescored: take.length, muted: muted.length, skipped: rest.length - take.length };
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([k, v]) => v !== undefined && k !== "rules")) as Partial<T>;
}
