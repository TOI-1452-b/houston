import "server-only";
// OpenAI TTS (optional natural-voice engine, VITA-139). Key is a secret setting (never returned).
// Plain fetch to POST /v1/audio/speech; the MP3 body streams (chunked) straight to the client.
import { getSetting, hasSetting } from "@/lib/settings";
import { DEFAULT_OPENAI_VOICE, OPENAI_VOICES } from "./briefing/settings-core";

/** OPENAI_BASE_URL (same variable as OpenAI's SDKs) points at a proxy or a local mock. */
export const OPENAI_TTS_URL = `${(process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "")}/audio/speech`;
export const OPENAI_TTS_MODEL = "gpt-4o-mini-tts";
export const OPENAI_KEY_SETTING = "openai.apiKey";
/** The speech endpoint accepts up to 4096 characters per request; we send one sentence at a time. */
export const OPENAI_TTS_MAX_INPUT = 4096;

export async function hasOpenAIKey() {
  return hasSetting(OPENAI_KEY_SETTING);
}

export class OpenAITtsError extends Error {}

async function key() {
  if (!(await hasOpenAIKey())) throw new OpenAITtsError("No OpenAI API key. Add it in Settings › Voice briefing or use the browser voice.");
  return getSetting<string>(OPENAI_KEY_SETTING);
}

const INSTRUCTIONS = {
  en: "Speak in natural, clear English like a calm chief of staff giving a short spoken briefing. Friendly, steady pace.",
  de: "Sprich natürliches, klares Deutsch wie eine ruhige Stabschefin bei einem kurzen gesprochenen Briefing. Freundlich, gleichmäßiges Tempo.",
} as const;

/** Request body for /v1/audio/speech (exported for tests). */
export function speechRequest(text: string, voice: string, opts: { speed?: number; language?: "en" | "de" } = {}) {
  return {
    model: OPENAI_TTS_MODEL,
    input: text.slice(0, OPENAI_TTS_MAX_INPUT),
    voice: (OPENAI_VOICES as readonly string[]).includes(voice) ? voice : DEFAULT_OPENAI_VOICE,
    instructions: INSTRUCTIONS[opts.language === "de" ? "de" : "en"],
    response_format: "mp3" as const,
    speed: Math.min(1.5, Math.max(0.7, opts.speed ?? 1)),
  };
}

/** Streams MP3 audio for `text`. */
export async function ttsStream(text: string, voice: string, opts: { speed?: number; language?: "en" | "de"; signal?: AbortSignal } = {}) {
  const apiKey = await key();
  let res: Response;
  try {
    res = await fetch(OPENAI_TTS_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", Accept: "audio/mpeg" },
      body: JSON.stringify(speechRequest(text, voice, opts)),
      signal: opts.signal ? AbortSignal.any([opts.signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000),
    });
  } catch {
    throw new OpenAITtsError("Couldn't reach OpenAI. Check the connection and try again.");
  }
  if (res.status === 401) throw new OpenAITtsError("OpenAI rejected the API key. Check it in Settings › Voice briefing.");
  if (res.status === 429) throw new OpenAITtsError("OpenAI rate limit or quota reached. Check your OpenAI billing or try again in a minute.");
  if (!res.ok || !res.body) {
    // OpenAI errors are { error: { message } }; never echo anything that could contain the key.
    const j = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    const detail = j?.error?.message?.split("\n")[0].replace(/sk-[\w*-]+/g, "sk-…").slice(0, 120);
    throw new OpenAITtsError(`OpenAI TTS error ${res.status}${detail ? `: ${detail}` : "."}`);
  }
  return res.body;
}
