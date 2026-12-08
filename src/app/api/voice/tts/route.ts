// ElevenLabs text-to-speech proxy (VITA-139). The key stays on the server.
import { ElevenLabsError, ttsStream } from "@/server/assistant/elevenlabs";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { text?: string; voice?: string; speed?: number; language?: "en" | "de" };
  const text = (body.text ?? "").slice(0, 1200).trim();
  if (!text) return Response.json({ error: "No text." }, { status: 400 });
  try {
    const audio = await ttsStream(text, body.voice ?? "", { speed: body.speed, language: body.language === "de" ? "de" : "en" });
    return new Response(audio, { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" } });
  } catch (e) {
    const msg = e instanceof ElevenLabsError ? e.message : "Couldn't reach ElevenLabs.";
    return Response.json({ error: msg, link: "/settings#voice" }, { status: 502 });
  }
}
