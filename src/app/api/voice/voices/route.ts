// ElevenLabs voice list for the Voice picker (VITA-139).
import { ElevenLabsError, listVoices } from "@/server/assistant/elevenlabs";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json({ voices: await listVoices() });
  } catch (e) {
    return Response.json({ voices: [], error: e instanceof ElevenLabsError ? e.message : "Couldn't reach ElevenLabs." }, { status: 200 });
  }
}
