// Owned by milestone "3 · News & urgent". MCP tools for News & urgent (VITA-108) and the
// urgency engine + sources (VITA-109). Tools here are only listed while the module is active.
// Same service calls as the UI (src/server/news/*). The Anthropic key is never readable or writable here.
import { z } from "zod";
import type { ToolDef } from "../types";

/** Keeps per-tool argument types (ToolDef[] alone widens them). */
const tool = <S extends z.ZodRawShape>(t: ToolDef<S>) => t as unknown as ToolDef;
import {
  CATEGORIES,
  NOTIFY_MODES,
  RULE_KINDS,
  addRule,
  addSource,
  deleteRule,
  deleteSource,
  getUrgencySettings,
  listRules,
  listSources,
  updateRule,
  updateSource,
  updateUrgencySettings,
} from "@/server/news/config";
import { ingestDue } from "@/server/news/feeds";
import {
  getNewsItem,
  getNewsStats,
  getTopNews,
  getUrgent,
  listNews,
  makeTaskFromNews,
  newsLink,
  saveNewsToReading,
  setDismissed,
  type NewsRow,
} from "@/server/news/queries";
import { rescoreRecent, scoringStatus, testUrgencySettings } from "@/server/news/scoring";
import { STRENGTHS, modelId, strengthFor } from "@/server/news/scoring-core";
import { db } from "@/db";
import { projects, sources } from "@/db/schema";
import { requireRef } from "../guardrails";
import { settingsHref } from "@/lib/settings-sections";

const category = z.enum(CATEGORIES);
const tier = z.enum(["urgent", "important", "normal"]);
const id = z.number().int().positive();
/** ID or unique name (VITA-107). */
const ref = (what: string) => z.union([z.number().int().positive(), z.string().min(1)]).describe(`${what} id or unique name`);

async function ruleRef(r: number | string) {
  return Number(requireRef(r, await listRules(), "rule").id);
}
async function sourceRef(r: number | string) {
  return Number(requireRef(r, await listSources(), "source").id);
}
async function projectRef(r: number | string) {
  const rows = await db.select({ id: projects.id, name: projects.name }).from(projects);
  return Number(requireRef(r, rows, "project").id);
}

const item = (r: NewsRow) => ({
  id: r.id,
  title: r.title,
  url: r.url,
  publishedAt: r.publishedAt.toISOString(),
  source: r.source,
  category: r.category,
  score: r.score,
  tier: r.tier,
  matchedRule: r.matchedRule,
  reason: r.reason,
  summary: r.oneLineSummary ?? r.summary,
  dismissed: r.dismissed,
  link: newsLink(r.id),
});

const source = (s: typeof sources.$inferSelect) => ({
  id: s.id,
  name: s.name,
  url: s.url,
  category: s.category,
  fetchIntervalMinutes: s.fetchIntervalMinutes,
  active: s.active,
  lastFetchedAt: s.lastFetchedAt,
  nextFetchAt: s.nextFetchAt,
  lastError: s.lastError,
  failureCount: s.failureCount,
});

const ruleOut = (r: Awaited<ReturnType<typeof listRules>>[number]) => ({
  id: r.id,
  name: r.name,
  kind: r.kind,
  matchTerms: r.matchTerms.split(",").map((t) => t.trim()).filter(Boolean),
  strength: r.kind === "mute" ? null : strengthFor(r.weight),
  weight: r.weight,
  active: r.active,
  scopeCategory: r.scopeCategory,
  scopeSourceId: r.scopeSourceId,
});

const kind = z.enum(RULE_KINDS).describe('"boost" raises the AI score of matching items; "mute" keeps them out of urgent and skips the AI');
const strength = z.enum(["low", "normal", "high"]).describe("Boost strength: low ×1.2, normal ×1.5, high ×2");
const scopeCategory = category.nullable().describe("Only apply to this category; null = all");
const scopeSource = ref("Source").nullable().describe("Only apply to this source; null = all");

const ruleShape = z.object({
  name: z.string(),
  matchTerms: z.union([z.string(), z.array(z.string())]),
  kind: kind.optional(),
  strength: strength.optional(),
  weight: z.number().optional(),
  active: z.boolean().optional(),
  scopeCategory: scopeCategory.optional(),
  scopeSourceId: z.number().int().nullable().optional(),
});

export const newsTools: ToolDef[] = [
  /* ---------- VITA-103 core ---------- */
  tool({
    name: "get_urgent",
    description: "What's urgent: items scored at or above the urgency threshold (last 48 h, not dismissed), each with score, tier, matched rule and reason. includeImportant adds the important tier.",
    input: {
      includeImportant: z.boolean().optional().describe("Also return important items (score ≥ 60). Default false."),
      limit: z.number().int().min(1).max(50).optional().describe("Default 10"),
    },
    readOnly: true,
    handler: async ({ includeImportant, limit }) => {
      const n = limit ?? 10;
      const urgent = (await getUrgent(n)).map(item);
      const important = includeImportant
        ? (await listNews({ tier: "important", since: new Date(Date.now() - 48 * 3600_000), limit: n })).items.filter((r) => !r.dismissed).map(item)
        : undefined;
      const { threshold } = await getUrgencySettings();
      return { data: { threshold, urgent, ...(important ? { important } : {}) }, link: "/news" };
    },
  }),
  tool({
    name: "search_news",
    description: "Search news items by text (title and summaries), optionally by category and date (since/until, ISO). For browsing the feed with tabs use list_news.",
    input: {
      query: z.string().min(1),
      category: category.optional(),
      since: z.string().optional().describe("ISO date, e.g. 2026-12-01"),
      until: z.string().optional().describe("ISO date (inclusive day)"),
      limit: z.number().int().min(1).max(50).optional().describe("Default 20"),
    },
    readOnly: true,
    handler: async ({ query, category, since, until, limit }) => {
      const from = since ? new Date(since) : undefined;
      const to = until ? new Date(until.length === 10 ? `${until}T23:59:59` : until) : undefined;
      if ((from && isNaN(from.getTime())) || (to && isNaN(to.getTime()))) return { error: "since/until must be ISO dates like 2026-12-08" };
      const n = limit ?? 20;
      const page = await listNews({ query, category, since: from, limit: to ? 100 : n });
      const rows = (to ? page.items.filter((r) => r.publishedAt <= to) : page.items).slice(0, n);
      return { data: { items: rows.map(item), count: rows.length }, link: "/news" };
    },
  }),

  /* ---------- VITA-108: News & urgent ---------- */
  tool({
    name: "get_news_stats",
    description:
      "News KPI numbers as on the News page: urgent (above threshold, last 48 h, not dismissed), important, new today, active sources; counts by category and by source for today; last/next fetch.",
    input: {},
    readOnly: true,
    handler: async () => {
      const [s, scoring] = await Promise.all([getNewsStats(), scoringStatus()]);
      return { data: { ...s, scoring }, link: "/news" };
    },
  }),
  tool({
    name: "get_top_news",
    description: 'The "Top 3 now" list from the overview: highest scored recent items that are not dismissed.',
    input: { limit: z.number().int().min(1).max(20).optional().describe("Default 3") },
    readOnly: true,
    handler: async ({ limit }) => ({ data: (await getTopNews(limit ?? 3)).map(item), link: "/news" }),
  }),
  tool({
    name: "list_news",
    description:
      "The news feed, newest first, like the Feed card with its tabs. Filters: category (tech, yc, world, research), tier, source id, since (ISO date), free-text query. Paginated with cursor.",
    input: {
      category: category.optional(),
      tier: tier.optional(),
      sourceId: ref("Source").optional(),
      since: z.string().optional().describe("ISO date/time, e.g. 2026-12-08"),
      query: z.string().optional(),
      urgentOnly: z.boolean().optional().describe("Only the Urgent card (above threshold, not dismissed, last 48 h)"),
      cursor: z.string().optional().describe("nextCursor from the previous page"),
      limit: z.number().int().min(1).max(100).optional().describe("Default 20"),
    },
    readOnly: true,
    handler: async (a) => {
      if (a.urgentOnly) return { data: { items: (await getUrgent(a.limit ?? 20)).map(item), nextCursor: null }, link: "/news" };
      const since = a.since ? new Date(a.since) : undefined;
      if (since && isNaN(since.getTime())) return { error: "since is not a valid date" };
      const sourceId = a.sourceId !== undefined ? await sourceRef(a.sourceId) : undefined;
      const page = await listNews({ ...a, sourceId, since, limit: a.limit ?? 20 });
      return { data: { items: page.items.map(item), nextCursor: page.nextCursor }, link: "/news" };
    },
  }),
  tool({
    name: "get_news_item",
    description: "One news item with score, tier, matched rule, reason, AI one-line summary, feed summary, all sources that carried it, linked tasks and the article link.",
    input: { id },
    readOnly: true,
    handler: async ({ id }) => {
      const r = await getNewsItem(id);
      if (!r) return { error: `News item ${id} not found` };
      return {
        data: {
          ...item(r),
          feedSummary: r.summary,
          aiSummary: r.oneLineSummary,
          model: r.model,
          dismissedAt: r.dismissedAt,
          sources: r.sources,
          tasks: r.tasks,
          savedToReadingBookId: r.savedBookId,
        },
        link: newsLink(id),
      };
    },
  }),
  tool({
    name: "dismiss_news_item",
    description: "Dismiss button on an urgent row: hides the item from Urgent and Top 3. Keeps its score. Undo with restore_news_item.",
    input: { id },
    handler: async ({ id }) => ((await setDismissed(id, true)) ? { data: { id, dismissed: true }, link: newsLink(id) } : { error: `News item ${id} not found` }),
  }),
  tool({
    name: "restore_news_item",
    description: "Undo a dismiss: the item shows in Urgent / Top 3 again if its score is high enough.",
    input: { id },
    handler: async ({ id }) => ((await setDismissed(id, false)) ? { data: { id, dismissed: false }, link: newsLink(id) } : { error: `News item ${id} not found` }),
  }),
  tool({
    name: "make_task_from_news",
    description:
      'Make task button: creates a task from a news item, linked back to it, in a project (omit projectId for the inbox). Logs activity "Task created from news by Claude · MCP".',
    input: {
      id: id.describe("News item id"),
      projectId: ref("Project").optional().describe('Project id or unique name, e.g. "TT Combinator"; omit for the inbox'),
      title: z.string().optional().describe("Defaults to the headline"),
    },
    handler: async ({ id, projectId, title }) => {
      const pid = projectId !== undefined ? await projectRef(projectId) : null;
      const task = await makeTaskFromNews(id, { projectId: pid, title, actor: "claude_mcp" });
      return {
        data: { taskId: task.id, title: task.title, projectId: task.projectId, priority: task.priority, linkedItemId: id },
        link: task.projectId ? `/projects/${task.projectId}` : "/projects",
      };
    },
  }),
  tool({
    name: "save_news_to_reading",
    description: "Save to Reading (arXiv / PDF links): adds the item to the Reading library. Idempotent.",
    input: { id },
    handler: async ({ id }) => {
      const r = await saveNewsToReading(id);
      return { data: r, link: r.link };
    },
  }),
  tool({
    name: "refresh_feeds",
    description: "Fetch all active sources now (or one with sourceId), ignoring their interval. New items are scored by the worker within a minute.",
    input: { sourceId: ref("Source").optional() },
    handler: async ({ sourceId: sref }) => {
      const sourceId = sref !== undefined ? await sourceRef(sref) : undefined;
      const results = await ingestDue(sourceId ? { sourceIds: [sourceId] } : { force: true });
      const names = new Map((await listSources()).map((s) => [s.id, s.name]));
      return {
        data: {
          added: results.reduce((n, r) => n + r.added, 0),
          sources: results.map((r) => ({ id: r.sourceId, name: names.get(r.sourceId), added: r.added, error: r.error ?? null })),
        },
        link: "/news",
      };
    },
  }),

  /* ---------- VITA-109: urgency engine & sources ---------- */
  tool({
    name: "get_urgency_settings",
    description:
      "Urgency engine: base prompt, threshold (urgent ≥ threshold, important ≥ 60), model (haiku | sonnet), notify mode, daily AI budget (items per day), and scoring status (enabled, used today, queued).",
    input: {},
    readOnly: true,
    handler: async () => {
      const [s, status] = await Promise.all([getUrgencySettings(), scoringStatus()]);
      return { data: { ...s, modelId: modelId(s.model), scoring: status }, link: settingsHref("news.ai") };
    },
  }),
  tool({
    name: "update_urgency_settings",
    description:
      "Edit the base prompt, threshold (50-100), model (haiku | sonnet), notify mode or daily AI budget. A threshold change re-tiers stored scores at once. API keys cannot be set here.",
    input: {
      basePrompt: z.string().min(10).optional(),
      threshold: z.number().int().min(50).max(100).optional(),
      model: z.enum(["haiku", "sonnet"]).optional(),
      notifyMode: z.enum(NOTIFY_MODES).optional(),
      dailyLimit: z.number().int().min(0).max(10000).optional().describe("Max items the AI scores per day"),
    },
    handler: async (a) => ({
      data: await updateUrgencySettings(a),
      link: settingsHref("news.ai"),
      activity: `Urgency settings changed by Claude · MCP: ${
        Object.keys(a)
          .filter((k) => a[k as keyof typeof a] !== undefined)
          .join(", ") || "nothing"
      }`,
    }),
  }),
  tool({
    name: "list_urgency_rules",
    description: "Rules: name, kind (boost | mute), keywords, boost strength (weight multiplier), scope (category / source) and on/off.",
    input: {},
    readOnly: true,
    handler: async () => ({ data: (await listRules()).map(ruleOut), link: settingsHref("news.rules") }),
  }),
  tool({
    name: "add_urgency_rule",
    description:
      'Add a rule. Examples: "boost anything about Coolify security a lot" → name "Coolify security", matchTerms ["coolify", "security"], strength "high". "Never flag crypto news" → kind "mute", matchTerms ["bitcoin", "crypto"]. Saved rules are re-applied to stored scores at once.',
    input: {
      name: z.string().min(1),
      matchTerms: z.union([z.string(), z.array(z.string())]).describe("Keywords matched against title and summary"),
      kind: kind.optional().describe("Default boost"),
      strength: strength.optional().describe("Default normal"),
      weight: z.number().min(0.1).max(5).optional().describe("Exact multiplier instead of strength"),
      active: z.boolean().optional(),
      scopeCategory: scopeCategory.optional(),
      scopeSource: scopeSource.optional(),
    },
    handler: async ({ scopeSource, ...a }) => {
      const r = await addRule({ ...a, scopeSourceId: scopeSource == null ? scopeSource : await sourceRef(scopeSource) });
      return {
        data: ruleOut(r),
        link: settingsHref("news.rules"),
        activity: `Urgency rule added by Claude · MCP: ${r.name}`,
      };
    },
  }),
  tool({
    name: "update_urgency_rule",
    description: "Edit a rule's name, kind, keywords, strength or scope.",
    input: {
      id: ref("Rule"),
      name: z.string().min(1).optional(),
      matchTerms: z.union([z.string(), z.array(z.string())]).optional(),
      kind: kind.optional(),
      strength: strength.optional(),
      weight: z.number().min(0.1).max(5).optional(),
      scopeCategory: scopeCategory.optional(),
      scopeSource: scopeSource.optional(),
    },
    handler: async ({ id: rref, scopeSource, ...p }) => {
      const id = await ruleRef(rref);
      const r = await updateRule(id, {
        ...p,
        ...(scopeSource !== undefined ? { scopeSourceId: scopeSource == null ? null : await sourceRef(scopeSource) } : {}),
      });
      return r
        ? {
            data: ruleOut(r),
            link: settingsHref("news.rules"),
            activity: `Urgency rule changed by Claude · MCP: ${r.name}`,
          }
        : { error: `Rule ${id} not found` };
    },
  }),
  tool({
    name: "toggle_urgency_rule",
    description: "Turn a rule on or off (omit active to flip it).",
    input: { id: ref("Rule"), active: z.boolean().optional() },
    handler: async ({ id: rref, active }) => {
      const id = await ruleRef(rref);
      const cur = (await listRules()).find((r) => r.id === id);
      if (!cur) return { error: `Rule ${id} not found` };
      const r = await updateRule(id, { active: active ?? !cur.active });
      return {
        data: ruleOut(r!),
        link: settingsHref("news.rules"),
        activity: `Urgency rule turned ${r!.active ? "on" : "off"} by Claude · MCP: ${r!.name}`,
      };
    },
  }),
  tool({
    name: "delete_urgency_rule",
    description: "Delete a rule. Needs confirm: true.",
    input: { id: ref("Rule") },
    destructive: true,
    preview: async ({ id: rref }) => {
      const id = await ruleRef(rref);
      const r = (await listRules()).find((x) => x.id === id)!;
      return { data: { rule: ruleOut(r) }, link: settingsHref("news.rules") };
    },
    handler: async ({ id: rref }) => {
      const id = await ruleRef(rref);
      const r = await deleteRule(id);
      return r
        ? {
            data: { deleted: ruleOut(r) },
            link: settingsHref("news.rules"),
            activity: `Urgency rule deleted by Claude · MCP: ${r.name}`,
          }
        : { error: `Rule ${id} not found` };
    },
  }),
  tool({
    name: "test_urgency_settings",
    description:
      '"Preview on last 24 h": counts per tier with proposed settings next to the current counts, plus the top 5 items, WITHOUT saving anything. Threshold, strengths, mutes and scopes are free; a changed prompt, model or boost keywords asks the model again (counts against the daily budget).',
    input: {
      basePrompt: z.string().optional(),
      threshold: z.number().int().min(50).max(100).optional(),
      model: z.enum(["haiku", "sonnet"]).optional(),
      rules: z.array(ruleShape.extend({ id: z.number().int().optional() })).optional().describe("Full proposed rule list; omit to use the saved rules"),
      hours: z.number().int().min(1).max(72).optional().describe("Default 24"),
    },
    readOnly: true,
    handler: async ({ rules, hours, ...s }) => {
      const proposedRules = rules?.map((r, i) => ({
        id: r.id ?? -(i + 1),
        name: r.name,
        matchTerms: Array.isArray(r.matchTerms) ? r.matchTerms.join(", ") : r.matchTerms,
        kind: r.kind ?? "boost",
        weight: r.strength ? STRENGTHS[r.strength] : (r.weight ?? 1),
        active: r.active ?? true,
        scopeCategory: r.scopeCategory ?? null,
        scopeSourceId: r.scopeSourceId ?? null,
      }));
      return {
        data: await testUrgencySettings({ ...s, rules: proposedRules }, hours ?? 24),
        link: settingsHref("news.rules"),
      };
    },
  }),
  tool({
    name: "rescore_news",
    description: "Re-score the last 24 h with the saved settings and store the result (dismissed items stay dismissed).",
    input: { hours: z.number().int().min(1).max(72).optional() },
    handler: async ({ hours }) => ({
      data: await rescoreRecent(hours ?? 24),
      link: "/news",
      activity: `News re-scored by Claude · MCP (last ${hours ?? 24} h)`,
    }),
  }),
  tool({
    name: "list_sources",
    description: "RSS/Atom sources with category, interval, status, last fetch and last error.",
    input: {},
    readOnly: true,
    handler: async () => ({ data: (await listSources()).map(source), link: settingsHref("news.sources") }),
  }),
  tool({
    name: "add_source",
    description: "+ RSS: add a feed. Fetches and validates it first; fails if it isn't RSS/Atom.",
    input: {
      url: z.string().url(),
      category,
      fetchIntervalMinutes: z.number().int().min(5).max(10080).optional().describe("Default 30"),
      name: z.string().optional().describe("Defaults to the feed title"),
    },
    handler: async (a) => {
      const r = await addSource(a);
      return {
        data: { source: source(r.source), check: r.check },
        link: settingsHref("news.sources"),
        activity: `Source added by Claude · MCP: ${r.source.name}`,
      };
    },
  }),
  tool({
    name: "update_source",
    description: "Edit a source's name, URL (re-validated), category or interval.",
    input: {
      id: ref("Source"),
      name: z.string().optional(),
      url: z.string().url().optional(),
      category: category.optional(),
      fetchIntervalMinutes: z.number().int().min(5).max(10080).optional(),
    },
    handler: async ({ id: sref, ...p }) => {
      const id = await sourceRef(sref);
      const r = await updateSource(id, p);
      return r
        ? { data: source(r), link: settingsHref("news.sources"), activity: `Source changed by Claude · MCP: ${r.name}` }
        : { error: `Source ${id} not found` };
    },
  }),
  tool({
    name: "pause_source",
    description: "Pause or resume a source (paused = not fetched). Defaults to pause.",
    input: { id: ref("Source"), paused: z.boolean().optional() },
    handler: async ({ id: sref, paused }) => {
      const id = await sourceRef(sref);
      const r = await updateSource(id, { active: !(paused ?? true) });
      return r
        ? {
            data: source(r),
            link: settingsHref("news.sources"),
            activity: `Source ${r.active ? "resumed" : "paused"} by Claude · MCP: ${r.name}`,
          }
        : { error: `Source ${id} not found` };
    },
  }),
  tool({
    name: "delete_source",
    description: "Delete a source and its stored items. Needs confirm: true.",
    input: { id: ref("Source") },
    destructive: true,
    preview: async ({ id: sref }) => {
      const id = await sourceRef(sref);
      const s = (await listSources()).find((x) => x.id === id)!;
      return {
        data: { source: source(s), alsoDeletes: "items that only this source carried" },
        link: settingsHref("news.sources"),
      };
    },
    handler: async ({ id: sref }) => {
      const id = await sourceRef(sref);
      const r = await deleteSource(id);
      return r
        ? {
            data: { deleted: source(r) },
            link: settingsHref("news.sources"),
            activity: `Source deleted by Claude · MCP: ${r.name}`,
          }
        : { error: `Source ${id} not found` };
    },
  }),
];
