// GET /api/agents/runs/:id/events (dispatch v2, optional): live progress of one run as Server-Sent
// Events, proxied from Hermes' `…/runs/{id}/events` with the agent's own key (the key never reaches
// the browser). Dashboard only: dispatch and the worker never depend on it. Auth: the proxy only lets
// the owner through /api/*.
import { isModuleActive } from "@/server/dashboard";
import { getHermesConfig, targetFor } from "@/server/agents/config";
import { runEvents } from "@/server/agents/hermes";
import { getRunRow, hermesFetch } from "@/server/agents/service";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: RouteContext<"/api/agents/runs/[id]/events">) {
  if (!(await isModuleActive("projects"))) return Response.json({ error: "Projects is not on your dashboard." }, { status: 404 });
  const { id } = await ctx.params;
  let row;
  try {
    row = await getRunRow(id);
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 404 });
  }
  const c = await getHermesConfig();
  const target = targetFor(c, row.profile);
  if (!c.enabled || !row.hermesRunId || target.missingKey)
    return Response.json({ error: "No live events for this run (not started on Hermes, or Hermes is off)." }, { status: 409 });
  const enc = new TextEncoder();
  const hermesRunId = row.hermesRunId;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const e of runEvents({ ...target, fetch: hermesFetch() }, hermesRunId, req.signal))
          controller.enqueue(enc.encode(`event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`));
      } catch (e) {
        if (!req.signal.aborted) controller.enqueue(enc.encode(`event: error\ndata: ${JSON.stringify({ error: e instanceof Error ? e.message : String(e) })}\n\n`));
      }
      controller.close();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" } });
}
