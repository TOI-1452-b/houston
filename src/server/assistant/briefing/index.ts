import "server-only";
// Voice briefing service (VITA-139): settings, snapshot, Claude text (streamed), cache, log.
import Anthropic from "@anthropic-ai/sdk";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { briefings, settings as settingsTable } from "@/db/schema";
import { sha256 } from "@/lib/crypto";
import { getSetting, hasSetting, setSetting } from "@/lib/settings";
import { getActiveModules } from "@/server/dashboard";
import { getProfile, getTimeZone, logSettingsChange, type Actor } from "../profile";
import { formatDay, formatTime } from "../time";
import { loadSection } from "./providers";
import {
  CATEGORY_INFO,
  effectiveCategories,
  estimateCostUsd,
  estimateDurationSec,
  fillPrompt,
  MODEL_IDS,
  normalizeBriefingSettings,
  type BriefingSettings,
} from "./settings-core";
import { renderSnapshot } from "./snapshot-core";
import { settingsHref } from "@/lib/settings-sections";

export * from "./settings-core";

const KEY = "voice.briefing";
export const CACHE_MS = 2 * 60 * 1000;

/** Secret setting of the engine OpenAI TTS replaced on 2026-12-09; deleted on first read. */
const LEGACY_TTS_KEY = "elevenlabs.apiKey";
let legacyChecked = false;

export async function getBriefingSettings(): Promise<BriefingSettings> {
  const raw = await getSetting<Partial<BriefingSettings> | null>(KEY, null);
  const openaiKey = await hasSetting("openai.apiKey");
  const s = normalizeBriefingSettings(raw, { openaiKey });
  // One-time migration (2026-12-09): the retired third-party engine and its key are dropped.
  if (!legacyChecked) {
    legacyChecked = true;
    if (raw && raw.engine && raw.engine !== s.engine) await setSetting(KEY, s);
    await db.delete(settingsTable).where(eq(settingsTable.key, LEGACY_TTS_KEY));
  }
  return s;
}

export async function updateBriefingSettings(patch: Partial<BriefingSettings>, actor: Actor) {
  const cur = await getBriefingSettings();
  const next = normalizeBriefingSettings({ ...cur, ...patch, categories: { ...cur.categories, ...(patch.categories ?? {}) } });
  await setSetting(KEY, next);
  const changed = (Object.keys(next) as (keyof BriefingSettings)[]).filter((k) => JSON.stringify(next[k]) !== JSON.stringify(cur[k]));
  if (changed.length) await logSettingsChange(changed.map((k) => `voice briefing ${k}`), actor);
  return next;
}

/** Category state for the Settings UI: stored choice + whether the widget is on the dashboard. */
export async function categoryStates(s?: BriefingSettings) {
  const settings = s ?? (await getBriefingSettings());
  const active = await getActiveModules();
  return (Object.keys(CATEGORY_INFO) as (keyof typeof CATEGORY_INFO)[]).map((c) => ({
    id: c,
    ...CATEGORY_INFO[c],
    on: settings.categories[c],
    available: active.has(c),
  }));
}

export async function buildSnapshot(s: BriefingSettings, now = new Date()) {
  const tz = await getTimeZone();
  const cats = effectiveCategories(s, await getActiveModules());
  const ctx = { tz, now, lang: s.language };
  const sections = (await Promise.all(cats.map((c) => loadSection(c, ctx)))).filter((x) => x !== null);
  return { tz, categories: cats, sections, text: renderSnapshot(sections) };
}

export const promptVersion = (prompt: string) => sha256(prompt).slice(0, 10);

export type BriefingEvent =
  | { t: "meta"; settings: Pick<BriefingSettings, "engine" | "voice" | "language" | "speed" | "caption">; cached: boolean; categories: string[] }
  | { t: "text"; v: string }
  | { t: "done"; id: number; durationSec: number; text: string }
  | { t: "error"; message: string; link?: string };

/** Last briefing if it is younger than 2 minutes and was made with the same inputs. */
async function cachedBriefing(categories: string[], pv: string, model: string) {
  const [last] = await db.select().from(briefings).orderBy(desc(briefings.createdAt)).limit(1);
  if (!last || Date.now() - last.createdAt.getTime() > CACHE_MS) return null;
  if (last.promptVersion !== pv || last.model !== model || JSON.stringify(last.categories) !== JSON.stringify(categories)) return null;
  return last;
}

export class BriefingError extends Error {
  constructor(
    message: string,
    public link?: string,
  ) {
    super(message);
  }
}

/**
 * Streams a briefing. Yields meta, text chunks and done. `overrides` lets the Settings
 * Preview use unsaved values. Throws BriefingError for missing key etc.
 */
export async function* streamBriefing(opts: { overrides?: Partial<BriefingSettings>; source?: "ui" | "preview" | "mcp"; useCache?: boolean } = {}): AsyncGenerator<BriefingEvent> {
  const saved = await getBriefingSettings();
  const s = opts.overrides ? normalizeBriefingSettings({ ...saved, ...opts.overrides }) : saved;
  const model = MODEL_IDS[s.model];
  const now = new Date();
  const snap = await buildSnapshot(s, now);
  const pv = promptVersion(s.prompt + s.language + s.lengthSec);
  const meta = { engine: s.engine, voice: s.voice, language: s.language, speed: s.speed, caption: s.caption };

  if (opts.useCache !== false) {
    const hit = await cachedBriefing(snap.categories, pv, model);
    if (hit) {
      yield { t: "meta", settings: meta, cached: true, categories: snap.categories };
      yield { t: "text", v: hit.text };
      yield { t: "done", id: hit.id, durationSec: hit.durationSec ?? estimateDurationSec(hit.text, s.speed), text: hit.text };
      return;
    }
  }

  if (!(await hasSetting("anthropic.apiKey")))
    throw new BriefingError(
      "No Anthropic API key yet. Add it in Settings › Email and API keys.",
      settingsHref("email.anthropic"),
    );
  if (!snap.categories.length)
    throw new BriefingError(
      "No briefing categories are on. Turn some on in Settings › Voice briefing.",
      settingsHref("voice"),
    );

  const apiKey = await getSetting<string>("anthropic.apiKey");
  const client = new Anthropic({ apiKey, maxRetries: 1, timeout: 60_000 });
  const profile = await getProfile();
  const vars = {
    today: formatDay(snap.tz, now, s.language),
    time: formatTime(snap.tz, now, s.language),
    name: profile.name || (s.language === "de" ? "du" : "there"),
    categories: snap.categories.map((c) => CATEGORY_INFO[c].label).join(", "),
  };
  const words = Math.round(s.lengthSec * 2.5);
  const system = [
    fillPrompt(s.prompt, vars),
    "",
    `Write the briefing as plain spoken text for text-to-speech in ${s.language === "de" ? "German" : "English"}.`,
    `Target length: about ${s.lengthSec} seconds, roughly ${words} words. Short sentences. No markdown, no bullet points, no headings, no emoji, no URLs.`,
    "Use only the facts in the snapshot. If a category has nothing notable, skip it.",
  ].join("\n");

  yield { t: "meta", settings: meta, cached: false, categories: snap.categories };

  const params = {
    model,
    max_tokens: 1500,
    system,
    output_config: { effort: "low" as const },
    messages: [{ role: "user" as const, content: `Snapshot of my dashboard right now:\n\n${snap.text}` }],
  };
  let text = "";
  let usage = { input: 0, output: 0 };
  try {
    if (s.model === "sonnet") {
      // Sonnet 5.5: thinking off for fast speech; server-side fallback if a request is declined.
      const stream = client.beta.messages.stream({
        ...params,
        thinking: { type: "between_tools" },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      });
      for await (const ev of stream) {
        if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") {
          text += ev.delta.text;
          yield { t: "text", v: ev.delta.text };
        }
      }
      const final = await stream.finalMessage();
      if (final.stop_reason === "refusal" && !text) throw new BriefingError("Claude declined to write this briefing. Try again.");
      usage = { input: final.usage.input_tokens, output: final.usage.output_tokens };
    } else {
      // Haiku 5.5: thinking off (allowed at effort ≤ high) so speech starts fast.
      const stream = client.messages.stream({ ...params, thinking: { type: "disabled" } });
      for await (const ev of stream) {
        if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") {
          text += ev.delta.text;
          yield { t: "text", v: ev.delta.text };
        }
      }
      const final = await stream.finalMessage();
      if (final.stop_reason === "refusal" && !text) throw new BriefingError("Claude declined to write this briefing. Try again.");
      usage = { input: final.usage.input_tokens, output: final.usage.output_tokens };
    }
  } catch (e) {
    if (e instanceof BriefingError) throw e;
    if (e instanceof Anthropic.AuthenticationError)
      throw new BriefingError(
        "The Anthropic API key was rejected. Check it in Settings › Email and API keys.",
        settingsHref("email.anthropic"),
      );
    if (e instanceof Anthropic.RateLimitError)
      throw new BriefingError("Claude is rate limited right now. Try again in a minute.");
    if (e instanceof Anthropic.APIError)
      throw new BriefingError(`Claude error ${e.status ?? ""}: ${e.message.split("\n")[0].slice(0, 120)}`);
    throw new BriefingError("Couldn't reach Claude. Check the connection and try again.");
  }

  const clean = text.replace(/[*_#`>]/g, "").replace(/\s+\n/g, "\n").trim();
  const durationSec = estimateDurationSec(clean, s.speed);
  const [row] = await db
    .insert(briefings)
    .values({
      categories: snap.categories,
      promptVersion: pv,
      text: clean,
      model,
      engine: s.engine,
      durationSec,
      costUsd: estimateCostUsd(model, usage.input, usage.output, s.engine, durationSec),
      inputTokens: usage.input,
      outputTokens: usage.output,
      source: opts.source ?? "ui",
    })
    .returning({ id: briefings.id });
  yield { t: "done", id: row.id, durationSec, text: clean };
}

/** Whole briefing as text (MCP get_briefing_text). */
export async function briefingText(opts: { useCache?: boolean } = {}) {
  let text = "";
  let cached = false;
  let categories: string[] = [];
  for await (const ev of streamBriefing({ source: "mcp", useCache: opts.useCache })) {
    if (ev.t === "meta") {
      cached = ev.cached;
      categories = ev.categories;
    }
    if (ev.t === "done") text = ev.text;
  }
  return { text, cached, categories };
}

export async function recentBriefings(limit = 20) {
  return db.select().from(briefings).orderBy(desc(briefings.createdAt)).limit(limit);
}

export async function getBriefing(id: number) {
  const [row] = await db.select().from(briefings).where(eq(briefings.id, id));
  return row ?? null;
}
