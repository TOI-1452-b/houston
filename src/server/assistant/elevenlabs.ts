import "server-only";
// ElevenLabs (optional voice engine, VITA-139). Key is a secret setting (never returned).
import { getSetting, hasSetting } from "@/lib/settings";

const BASE = "https://api.elevenlabs.io/v1";
export const DEFAULT_ELEVEN_VOICE = "21m00Tcm4TlvDq8ikWAM"; // "Rachel"
export const ELEVEN_MODEL = "eleven_flash_v2_5"; // lowest latency, multilingual

export async function hasElevenLabsKey() {
  return hasSetting("elevenlabs.apiKey");
}

export class ElevenLabsError extends Error {}

async function key() {
  if (!(await hasElevenLabsKey())) throw new ElevenLabsError("No ElevenLabs API key. Add it in Settings › Voice briefing or use the browser voice.");
  return getSetting<string>("elevenlabs.apiKey");
}

/** Streams MP3 audio for `text`. */
export async function ttsStream(text: string, voiceId: string, opts: { speed?: number; language?: "en" | "de" } = {}) {
  const res = await fetch(`${BASE}/text-to-speech/${encodeURIComponent(voiceId || DEFAULT_ELEVEN_VOICE)}/stream?output_format=mp3_44100_64`, {
    method: "POST",
    headers: { "xi-api-key": await key(), "Content-Type": "application/json", Accept: "audio/mpeg" },
    body: JSON.stringify({
      text,
      model_id: ELEVEN_MODEL,
      language_code: opts.language,
      voice_settings: { speed: Math.min(1.2, Math.max(0.7, opts.speed ?? 1)) },
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 401) throw new ElevenLabsError("ElevenLabs rejected the API key. Check it in Settings › Voice briefing.");
  if (!res.ok || !res.body) throw new ElevenLabsError(`ElevenLabs error ${res.status}.`);
  return res.body;
}

export async function listVoices(): Promise<{ id: string; name: string }[]> {
  const res = await fetch(`${BASE}/voices`, { headers: { "xi-api-key": await key() }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new ElevenLabsError(`ElevenLabs error ${res.status}.`);
  const j = (await res.json()) as { voices?: { voice_id: string; name: string }[] };
  return (j.voices ?? []).map((v) => ({ id: v.voice_id, name: v.name }));
}
