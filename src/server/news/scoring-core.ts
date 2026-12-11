// Urgency scoring logic without I/O (VITA-95): rule pre-filter, prompt, response
// parsing, weighting and tiers. Unit tested in scoring-core.test.ts.
import { z } from "zod";

export type Tier = "urgent" | "important" | "normal";
export type RuleKind = "boost" | "mute";
export type Rule = {
  id: number;
  name: string;
  matchTerms: string;
  weight: number;
  active: boolean;
  kind?: string;
  scopeCategory?: string | null;
  scopeSourceId?: number | null;
};
export type ScoreInput = { id: number; title: string; summary: string | null; source: string; category: string; sourceId?: number };
export type ModelScore = { id: number; score: number; matchedRule: string | null; reason: string; oneLineSummary: string };

export const IMPORTANT_MIN = 60;
export const BATCH_SIZE = 20;
export const NOT_SCORED_REASON = "not scored";

/** Boost strengths shown in the UI; stored as the rule weight. */
export const STRENGTHS = { low: 1.2, normal: 1.5, high: 2 } as const;
export type Strength = keyof typeof STRENGTHS;
/** Nearest strength for a stored weight (older rules may have any weight from 0.1 to 5). */
export function strengthFor(weight: number): Strength {
  return (Object.entries(STRENGTHS) as [Strength, number][]).reduce((best, [k, w]) =>
    Math.abs(w - weight) < Math.abs(STRENGTHS[best[0]] - weight) ? [k, w] : best,
  )[0];
}

export const MODEL_IDS = { haiku: "claude-haiku-5-5", sonnet: "claude-sonnet-5-5" } as const;
export type ModelChoice = keyof typeof MODEL_IDS;
export const modelId = (m: string) => MODEL_IDS[(m as ModelChoice) in MODEL_IDS ? (m as ModelChoice) : "haiku"];

export const ruleTerms = (r: Pick<Rule, "matchTerms">) =>
  r.matchTerms
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);

const isMute = (r: Pick<Rule, "kind">) => r.kind === "mute";

function termMatches(haystack: string, term: string) {
  // Word-ish boundary so "EU" doesn't match "neural"; terms with symbols (next.js) match as substrings.
  if (/^[\p{L}\p{N} ]+$/u.test(term)) {
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^\\p{L}\\p{N}]|$)`, "iu");
    return re.test(haystack);
  }
  return haystack.includes(term);
}

/** What a rule looks at: text, plus category and source for scoped rules. */
export type ItemRef = Pick<ScoreInput, "title" | "summary"> & Partial<Pick<ScoreInput, "category" | "sourceId">>;

/** True if the rule applies to this item (no scope = every item). */
export function inScope(r: Pick<Rule, "scopeCategory" | "scopeSourceId">, item: Partial<Pick<ScoreInput, "category" | "sourceId">>) {
  if (r.scopeCategory && r.scopeCategory !== item.category) return false;
  if (r.scopeSourceId != null && r.scopeSourceId !== item.sourceId) return false;
  return true;
}

function termsHit(item: Pick<ScoreInput, "title" | "summary">, r: Rule) {
  const hay = `${item.title} ${item.summary ?? ""}`.toLowerCase();
  return ruleTerms(r).some((t) => termMatches(hay, t));
}

/** Cheap pre-filter: names of active boost rules in scope whose terms appear in title or summary. */
export function prefilter(item: ItemRef, rules: Rule[]): string[] {
  return rules.filter((r) => r.active && !isMute(r) && inScope(r, item) && termsHit(item, r)).map((r) => r.name);
}

/** Name of the first active mute rule in scope that matches, or null. Muted items skip the model. */
export function muteFor(item: ItemRef, rules: Rule[]): string | null {
  return rules.find((r) => r.active && isMute(r) && inScope(r, item) && termsHit(item, r))?.name ?? null;
}

/**
 * Final score = model score × weight of the matched boost rule, capped at 100.
 * The weight only counts if the rule is active and (when an item is given) in scope.
 */
export function finalScore(
  modelScore: number,
  matchedRule: string | null,
  rules: Pick<Rule, "name" | "weight" | "active" | "kind" | "scopeCategory" | "scopeSourceId">[],
  item?: Partial<Pick<ScoreInput, "category" | "sourceId">>,
): number {
  const rule = matchedRule
    ? rules.find((r) => r.active && !isMute(r) && r.name.toLowerCase() === matchedRule.toLowerCase() && (!item || inScope(r, item)))
    : undefined;
  return Math.max(0, Math.min(100, Math.round(modelScore * (rule?.weight ?? 1))));
}

export function tierFor(score: number, threshold: number): Tier {
  if (score >= threshold) return "urgent";
  if (score >= IMPORTANT_MIN) return "important";
  return "normal";
}

const scopeText = (r: Rule, sourceNames: Map<number, string>) => {
  const parts = [r.scopeCategory ? `category ${r.scopeCategory}` : null, r.scopeSourceId != null ? `source ${sourceNames.get(r.scopeSourceId) ?? r.scopeSourceId}` : null].filter(Boolean);
  return parts.length ? ` [only for ${parts.join(", ")}]` : "";
};

export function buildSystemPrompt(basePrompt: string, rules: Rule[], sourceNames = new Map<number, string>()): string {
  const active = rules.filter((r) => r.active && !isMute(r));
  const ruleLines = active.length
    ? active.map((r) => `- "${r.name}" (weight ×${r.weight}): ${ruleTerms(r).join(", ")}${scopeText(r, sourceNames)}`).join("\n")
    : "- (no rules)";
  return [
    "You rate news items for one person's dashboard.",
    "",
    "About the person and what counts as urgent:",
    basePrompt.trim(),
    "",
    "Rules (the app multiplies your score by the weight of the rule you name; a rule only counts for items in its scope):",
    ruleLines,
    "",
    "For every item return:",
    "- score: 0-100, how much this needs the person's attention now (90+ = act today, 60+ = worth reading today, below 30 = noise).",
    "- matched_rule: the exact name of the one rule that fits best, or null if none fits. A pre-filter hint is given per item; you may disagree.",
    "- reason: why, at most 12 words.",
    "- one_line_summary: what happened, one plain English sentence of at most 20 words, no hype.",
    "Return one entry per item id, nothing else.",
  ].join("\n");
}

export function buildUserPrompt(items: (ScoreInput & { hints: string[] })[]): string {
  return JSON.stringify(
    items.map((i) => ({
      id: i.id,
      title: i.title,
      summary: (i.summary ?? "").slice(0, 500),
      source: i.source,
      category: i.category,
      prefilter_rules: i.hints,
    })),
  );
}

/** JSON schema for structured output (output_config.format). */
export const RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "integer" },
          score: { type: "integer" },
          matched_rule: { anyOf: [{ type: "string" }, { type: "null" }] },
          reason: { type: "string" },
          one_line_summary: { type: "string" },
        },
        required: ["id", "score", "matched_rule", "reason", "one_line_summary"],
        additionalProperties: false,
      },
    },
  },
  required: ["items"],
  additionalProperties: false,
} as const;

const entrySchema = z.object({
  id: z.coerce.number().int(),
  score: z.coerce.number(),
  matched_rule: z.string().nullish(),
  reason: z.string().nullish(),
  one_line_summary: z.string().nullish(),
});

export class ScoreParseError extends Error {}

/** Pulls the JSON out of a model reply (plain, fenced, or with text around it). */
function extractJson(text: string): unknown {
  const t = text.trim();
  const fenced = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = [t, fenced?.[1]];
  const firstObj = t.indexOf("{");
  const firstArr = t.indexOf("[");
  const start = firstArr >= 0 && (firstObj < 0 || firstArr < firstObj) ? firstArr : firstObj;
  if (start >= 0) candidates.push(t.slice(start, Math.max(t.lastIndexOf("}"), t.lastIndexOf("]")) + 1));
  for (const c of candidates) {
    if (!c) continue;
    try {
      return JSON.parse(c);
    } catch {}
  }
  throw new ScoreParseError("Model reply is not valid JSON");
}

/**
 * Parses and validates a model reply. Accepts `{items:[...]}` or a bare array.
 * Drops unknown ids, clamps scores to 0-100, maps matched_rule to a known rule name
 * (case-insensitive) or null. Throws ScoreParseError if nothing usable is in it.
 */
export function parseScoreResponse(text: string, expectedIds: number[], ruleNames: string[]): ModelScore[] {
  const raw = extractJson(text);
  const list = Array.isArray(raw) ? raw : (raw as { items?: unknown })?.items;
  if (!Array.isArray(list)) throw new ScoreParseError("Model reply has no items array");
  const want = new Set(expectedIds);
  const seen = new Set<number>();
  const out: ModelScore[] = [];
  for (const e of list) {
    const p = entrySchema.safeParse(e);
    if (!p.success || !want.has(p.data.id) || seen.has(p.data.id) || !Number.isFinite(p.data.score)) continue;
    seen.add(p.data.id);
    const rule = p.data.matched_rule ? ruleNames.find((n) => n.toLowerCase() === p.data.matched_rule!.trim().toLowerCase()) : undefined;
    out.push({
      id: p.data.id,
      score: Math.max(0, Math.min(100, Math.round(p.data.score))),
      matchedRule: rule ?? null,
      reason: (p.data.reason ?? "").trim().slice(0, 300),
      oneLineSummary: (p.data.one_line_summary ?? "").trim().slice(0, 300),
    });
  }
  if (!out.length && expectedIds.length) throw new ScoreParseError("Model reply contains no valid scores");
  return out;
}

export function chunk<T>(arr: T[], size = BATCH_SIZE): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/** Start of the current day in a time zone, as a Date (UTC instant). */
export function startOfDay(now: Date, timeZone: string): Date {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  const offset = asUtc - Math.floor(now.getTime() / 1000) * 1000;
  return new Date(Date.UTC(+parts.year, +parts.month - 1, +parts.day) - offset);
}
