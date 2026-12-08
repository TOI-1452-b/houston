// Voice briefing (VITA-139): streams NDJSON events {t: meta|text|done|error} while Claude writes,
// so the browser can start speaking after the first sentence.
import { BriefingError, normalizeBriefingSettings, streamBriefing } from "@/server/assistant/briefing";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let body: { preview?: boolean; settings?: unknown; fresh?: boolean } = {};
  try {
    body = await req.json();
  } catch {}
  const overrides = body.settings ? normalizeBriefingSettings(body.settings) : undefined;
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (o: unknown) => controller.enqueue(enc.encode(JSON.stringify(o) + "\n"));
      try {
        for await (const ev of streamBriefing({
          overrides,
          source: body.preview ? "preview" : "ui",
          useCache: !(body.preview || body.fresh),
        }))
          send(ev);
      } catch (e) {
        send(
          e instanceof BriefingError
            ? { t: "error", message: e.message, link: e.link }
            : { t: "error", message: "Something went wrong while preparing the briefing." },
        );
        if (!(e instanceof BriefingError)) console.error("[voice] briefing failed", e);
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" },
  });
}
