// Urgency scoring with Claude (VITA-95). Disabled gracefully without an Anthropic key.
import Anthropic from "@anthropic-ai/sdk";
import { and, desc, eq, gte, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { itemScores, items, sources } from "@/db/schema";
import { getSetting, setSetting } from "@/lib/settings";
import { getUrgencySettings, listRules, type UrgencySettings } from "./config";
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

export const dailyLimit = () => {
  const n = Number(process.env.SCORING_DAILY_LIMIT);
  return Number.isFinite(n) && n > 0 ? n : 500;
};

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
  const key = await getAnthropicKey();
  const used = await usedToday();
  const [{ queued }] = await db
    .select({ queued: sql<number>`count(*)::int` })
    .from(items)
    .leftJoin(itemScores, eq(itemScores.itemId, items.id))
    .where(and(isNull(itemScores.id), gte(items.createdAt, new Date(Date.now() - QUEUE_WINDOW_HOURS * 3600_000))));
  return { enabled: !!key, usedToday: used, dailyLimit: dailyLimit(), queued };
}

async function usedToday(): Promise<number> {
  const today = new Date().toISOString().slice(0, 10);
  const c = await getSetting<{ date: string; n: number } | null>(DAY_COUNTER_KEY, null);
  return c?.date === today ? c.n : 0;
}

async function addUsed(n: number) {
  const today = new Date().toISOString().slice(0, 10);
  await setSetting(DAY_COUNTER_KEY, { date: today, n: (await usedToday()) + n });
}

type Scored = { itemId: number; modelScore: number; score: number; tier: Tier; matchedRule: string | null; reason: string; oneLineSummary: string | null; model: string | null };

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

/**
 * Scores items in batches of 20. Invalid JSON (or missing items) is retried once;
 * after that the items are "normal" with reason "not scored".
 */
export async function scoreInputs(
  inputs: ScoreInput[],
  settings: UrgencySettings,
  rules: Rule[],
  apiKey: string,
): Promise<Scored[]> {
  const client = new Anthropic({ apiKey, maxRetries: 2 });
  const model = modelId(settings.model);
  const system = buildSystemPrompt(settings.basePrompt, rules);
  const ruleNames = rules.filter((r) => r.active).map((r) => r.name);
  const out: Scored[] = [];
  const toScored = (m: ModelScore): Scored => {
    const score = finalScore(m.score, m.matchedRule, rules);
    return {
      itemId: m.id,
      modelScore: m.score,
      score,
      tier: tierFor(score, settings.threshold),
      matchedRule: m.matchedRule,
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
      out.push({ itemId: p.id, modelScore: 0, score: 0, tier: "normal", matchedRule: null, reason: NOT_SCORED_REASON, oneLineSummary: null, model: null });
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
  category: items.category,
};

/** Worker job: scores queued items (no score row yet), rule matches first, within the daily limit. */
export async function scoreQueued(): Promise<{ status: "disabled" | "limit" | "ok"; scored: number }> {
  const key = await getAnthropicKey();
  if (!key) return { status: "disabled", scored: 0 };
  const room = dailyLimit() - (await usedToday());
  if (room <= 0) {
    console.log(`[news] scoring daily limit reached (${dailyLimit()}), waiting for tomorrow`);
    return { status: "limit", scored: 0 };
  }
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
  // Pre-filter: items matching a rule are scored first.
  const ranked = [...queued].sort((a, b) => prefilter(b, rules).length - prefilter(a, rules).length);
  const take = ranked.slice(0, Math.min(room, 100));
  const scored = await scoreInputs(take, settings, rules, key);
  await persist(scored);
  await addUsed(take.length);
  console.log(`[news] scored ${take.length} items (${(await usedToday())}/${dailyLimit()} today)`);
  return { status: "ok", scored: take.length };
}

async function recentInputs(hours: number) {
  return db
    .select({ ...inputSelect, modelScore: itemScores.modelScore, matchedRule: itemScores.matchedRule, reason: itemScores.reason })
    .from(items)
    .innerJoin(sources, eq(sources.id, items.sourceId))
    .leftJoin(itemScores, eq(itemScores.itemId, items.id))
    .where(gte(sql`coalesce(${items.publishedAt}, ${items.createdAt})`, new Date(Date.now() - hours * 3600_000).toISOString()))
    .orderBy(desc(items.createdAt))
    .limit(5000);
}

type Proposal = Partial<UrgencySettings> & { rules?: Rule[] };

const sameRuleText = (a: Rule[], b: Rule[]) =>
  JSON.stringify(a.filter((r) => r.active).map((r) => [r.name, r.matchTerms])) ===
  JSON.stringify(b.filter((r) => r.active).map((r) => [r.name, r.matchTerms]));

/**
 * "Test on last 24 h": counts per tier with proposed settings, never writes scores.
 * If only threshold/weights change, re-applies them to the stored model scores (free).
 * Otherwise asks the model again (needs a key; costs tokens, counted against the daily limit).
 */
export async function testUrgencySettings(proposal: Proposal, hours = 24) {
  const [saved, savedRules] = await Promise.all([getUrgencySettings(), listRules()]);
  const settings: UrgencySettings = { ...saved, ...stripUndefined(proposal) };
  const rules = proposal.rules ?? (savedRules as Rule[]);
  const recent = await recentInputs(hours);
  const needsModel =
    settings.basePrompt !== saved.basePrompt || settings.model !== saved.model || !sameRuleText(rules, savedRules as Rule[]);
  const counts: Record<Tier, number> = { urgent: 0, important: 0, normal: 0 };
  let method: "reweighted" | "model";
  const examples: { id: number; title: string; score: number; tier: Tier; matchedRule: string | null }[] = [];
  if (!needsModel) {
    method = "reweighted";
    for (const r of recent) {
      if (r.modelScore == null || r.reason === NOT_SCORED_REASON) {
        counts.normal++;
        continue;
      }
      const score = finalScore(r.modelScore, r.matchedRule, rules);
      const tier = tierFor(score, settings.threshold);
      counts[tier]++;
      examples.push({ id: r.id, title: r.title, score, tier, matchedRule: r.matchedRule });
    }
  } else {
    const key = await getAnthropicKey();
    if (!key) throw new Error("Testing a changed prompt, model or rule terms needs an Anthropic API key (Settings).");
    method = "model";
    // Cost guard (VITA-95): the test also counts against SCORING_DAILY_LIMIT.
    const room = dailyLimit() - (await usedToday());
    if (room <= 0) throw new Error(`Daily scoring limit reached (${dailyLimit()} items, SCORING_DAILY_LIMIT). Try again tomorrow.`);
    const take = recent.slice(0, Math.max(0, Math.min(room, 200)));
    if (take.length < recent.length) console.log(`[news] test limited to ${take.length} of ${recent.length} items by SCORING_DAILY_LIMIT`);
    const scored = await scoreInputs(take, settings, rules, key);
    await addUsed(take.length);
    for (const s of scored) {
      counts[s.tier]++;
      examples.push({ id: s.itemId, title: take.find((t) => t.id === s.itemId)?.title ?? "", score: s.score, tier: s.tier, matchedRule: s.matchedRule });
    }
  }
  examples.sort((a, b) => b.score - a.score);
  return { hours, items: recent.length, method, threshold: settings.threshold, counts, top: examples.slice(0, 5) };
}

/** Re-scores the last N hours with the saved settings and stores the result. */
export async function rescoreRecent(hours = 24) {
  const [settings, rules] = await Promise.all([getUrgencySettings(), listRules()]);
  const recent = await recentInputs(hours);
  const key = await getAnthropicKey();
  if (!key) {
    // No key: re-apply weights and threshold to stored model scores only.
    let n = 0;
    for (const r of recent) {
      if (r.modelScore == null || r.reason === NOT_SCORED_REASON) continue;
      const score = finalScore(r.modelScore, r.matchedRule, rules as Rule[]);
      await db.update(itemScores).set({ score, tier: tierFor(score, settings.threshold) }).where(eq(itemScores.itemId, r.id));
      n++;
    }
    return { method: "reweighted" as const, rescored: n, note: "No Anthropic key: re-applied weights and threshold only." };
  }
  const room = dailyLimit() - (await usedToday());
  const take = recent.slice(0, Math.max(0, Math.min(room, 200)));
  const scored = await scoreInputs(take, settings, rules as Rule[], key);
  await persist(scored);
  await addUsed(take.length);
  return { method: "model" as const, rescored: take.length, skipped: recent.length - take.length };
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([k, v]) => v !== undefined && k !== "rules")) as Partial<T>;
}

