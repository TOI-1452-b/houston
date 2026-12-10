// OpenAI text-to-speech proxy (VITA-139). The key stays on the server.
// GET streams into an <audio> element so playback starts with the first bytes;
// POST returns the same stream (and the error message as JSON when OpenAI fails).
import { OpenAITtsError, ttsStream } from "@/server/assistant/openai-tts";
import { settingsHref } from "@/lib/settings-sections";

export const dynamic = "force-dynamic";

type Body = { text?: string | null; voice?: string | null; speed?: number | string | null; language?: string | null };

async function speak(body: Body, signal?: AbortSignal) {
  const text = (body.text ?? "").slice(0, 1200).trim();
  if (!text) return Response.json({ error: "No text." }, { status: 400 });
  try {
    const audio = await ttsStream(text, body.voice ?? "", {
      speed: body.speed == null ? undefined : Number(body.speed) || undefined,
      language: body.language === "de" ? "de" : "en",
      signal,
    });
    return new Response(audio, { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" } });
  } catch (e) {
    const msg = e instanceof OpenAITtsError ? e.message : "Couldn't reach OpenAI.";
    return Response.json({ error: msg, link: settingsHref("voice") }, { status: 502 });
  }
}

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  return speak({ text: q.get("text"), voice: q.get("voice"), speed: q.get("speed"), language: q.get("language") }, req.signal);
}

export async function POST(req: Request) {
  return speak((await req.json().catch(() => ({}))) as Body, req.signal);
}
