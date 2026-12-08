// Voice briefing settings (VITA-139): types, defaults, normalisation. Pure (unit tested).
export const BRIEFING_CATEGORIES = ["news", "projects", "calendar", "mail", "reminders", "reading", "notes", "assistant"] as const;
export type BriefingCategory = (typeof BRIEFING_CATEGORIES)[number];

export const CATEGORY_INFO: Record<BriefingCategory, { label: string; desc: string }> = {
  news: { label: "News", desc: "Urgent and top stories" },
  projects: { label: "Projects", desc: "Overdue, due today, at risk" },
  calendar: { label: "Calendar", desc: "Next events, free time" },
  mail: { label: "Mail", desc: "Waiting on you, focus inbox" },
  reminders: { label: "Reminders", desc: "Overdue and due today" },
  reading: { label: "Reading", desc: "Progress vs. goal" },
  notes: { label: "Notes", desc: "Quick note checklist" },
  assistant: { label: "Assistant", desc: "What Claude did via MCP" },
};

export const LENGTHS = [30, 60, 120] as const;
export const ENGINES = ["browser", "openai"] as const;
/** Built-in OpenAI TTS voices (gpt-4o-mini-tts). */
export const OPENAI_VOICES = ["marin", "cedar", "alloy", "ash", "ballad", "coral", "echo", "fable", "nova", "onyx", "sage", "shimmer", "verse"] as const;
export const DEFAULT_OPENAI_VOICE = "marin";
export const BRIEFING_MODELS = ["haiku", "sonnet"] as const;
export type Engine = (typeof ENGINES)[number];

export const MODEL_IDS: Record<(typeof BRIEFING_MODELS)[number], string> = {
  haiku: "claude-haiku-5-5",
  sonnet: "claude-sonnet-5-5",
};

export const DEFAULT_PROMPT = `You are my chief of staff. Brief me out loud; keep to the length and language set below.
Start with what is overdue or needs a decision today, then what's next on my calendar, then anything urgent from news or mail.
Name people and times. No lists, no markdown, no filler. End with the one thing I should do next.
Today is {today}, it is {time}. My name is {name}. Categories: {categories}.`;

export const PROMPT_VARIABLES = ["{today}", "{time}", "{name}", "{categories}"] as const;

export type BriefingSettings = {
  prompt: string;
  /** Stored on/off choice per category; kept even while the widget is not on the dashboard. */
  categories: Record<BriefingCategory, boolean>;
  engine: Engine;
  /** Browser: voice name (empty = default for the language). OpenAI: one of OPENAI_VOICES. */
  voice: string;
  language: "en" | "de";
  lengthSec: (typeof LENGTHS)[number];
  speed: number;
  model: (typeof BRIEFING_MODELS)[number];
  caption: boolean;
};

export const DEFAULT_BRIEFING_SETTINGS: BriefingSettings = {
  prompt: DEFAULT_PROMPT,
  categories: { news: true, projects: true, calendar: true, mail: true, reminders: true, reading: true, notes: false, assistant: false },
  engine: "browser",
  voice: "",
  language: "en",
  lengthSec: 60,
  speed: 1,
  model: "haiku",
  caption: true,
};

/**
 * Merges a stored/partial value onto the defaults and clamps every field.
 * A retired engine value (e.g. the old third-party engine) falls back to "browser",
 * or to "openai" when `opts.openaiKey` says an OpenAI key is set; its voice is reset.
 */
export function normalizeBriefingSettings(raw: unknown, opts: { openaiKey?: boolean } = {}): BriefingSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<BriefingSettings>;
  const d = DEFAULT_BRIEFING_SETTINGS;
  const known = (ENGINES as readonly string[]).includes(r.engine as string);
  const engine: Engine = known ? (r.engine as Engine) : r.engine != null && opts.openaiKey ? "openai" : d.engine;
  let voice = known && typeof r.voice === "string" ? r.voice.slice(0, 120) : d.voice;
  if (engine === "openai" && voice && !(OPENAI_VOICES as readonly string[]).includes(voice)) voice = "";
  const cats = { ...d.categories };
  if (r.categories && typeof r.categories === "object")
    for (const c of BRIEFING_CATEGORIES) if (typeof r.categories[c] === "boolean") cats[c] = r.categories[c];
  return {
    prompt: typeof r.prompt === "string" && r.prompt.trim() ? r.prompt.slice(0, 4000) : d.prompt,
    categories: cats,
    engine,
    voice,
    language: r.language === "de" ? "de" : "en",
    lengthSec: (LENGTHS as readonly number[]).includes(Number(r.lengthSec)) ? (Number(r.lengthSec) as BriefingSettings["lengthSec"]) : d.lengthSec,
    speed: Number.isFinite(Number(r.speed)) ? Math.min(1.5, Math.max(0.7, Math.round(Number(r.speed) * 10) / 10)) : d.speed,
    model: r.model === "sonnet" ? "sonnet" : "haiku",
    caption: typeof r.caption === "boolean" ? r.caption : d.caption,
  };
}

/** Categories that go into the briefing: switched on AND the module is on the dashboard. */
export function effectiveCategories(s: BriefingSettings, active: Set<string>): BriefingCategory[] {
  return BRIEFING_CATEGORIES.filter((c) => s.categories[c] && active.has(c));
}

export function fillPrompt(prompt: string, vars: { today: string; time: string; name: string; categories: string }) {
  return prompt
    .replaceAll("{today}", vars.today)
    .replaceAll("{time}", vars.time)
    .replaceAll("{name}", vars.name)
    .replaceAll("{categories}", vars.categories);
}

/** Spoken words per second at speed 1.0. */
export const WORDS_PER_SEC = 2.5;
export function estimateDurationSec(text: string, speed = 1) {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / WORDS_PER_SEC / speed));
}

/** USD per million tokens (input, output). */
const PRICES: Record<string, [number, number]> = { "claude-haiku-5-5": [0.1, 0.5], "claude-sonnet-5-5": [2, 10] };
/** OpenAI TTS (gpt-4o-mini-tts) is billed by OpenAI; about $0.015 per minute of speech. */
export const OPENAI_TTS_USD_PER_MIN = 0.015;

/** Claude tokens + (OpenAI only) spoken seconds. */
export function estimateCostUsd(model: string, inTok: number, outTok: number, engine: Engine, spokenSec: number) {
  const [i, o] = PRICES[model] ?? [0, 0];
  const claude = (inTok * i + outTok * o) / 1e6;
  return Math.round((claude + (engine === "openai" ? (spokenSec / 60) * OPENAI_TTS_USD_PER_MIN : 0)) * 1e5) / 1e5;
}
