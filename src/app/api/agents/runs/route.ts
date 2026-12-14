// GET /api/agents/runs?projectId=1&taskId=2&refresh=1 (VITA-154): agent runs of a project or task
// for the inline run lists (a plain GET so a page refresh never cancels it, unlike a server action).
// Auth: the proxy only lets the owner through /api/*. `refresh=1` pulls active runs from Hermes first.
import { isModuleActive } from "@/server/dashboard";
import { agentStatus, hermesEnabled, listRuns, runView } from "@/server/agents/service";

const id = (v: string | null) => (v && /^\d+$/.test(v) ? Number(v) : undefined);

export async function GET(req: Request) {
  if (!(await isModuleActive("projects")))
    return Response.json({ error: "Projects is not on your dashboard." }, { status: 404 });
  const q = new URL(req.url).searchParams;
  const filter = { projectId: id(q.get("projectId")), taskId: id(q.get("taskId")) };
  if (!filter.projectId && !filter.taskId) return Response.json({ error: "Give projectId or taskId." }, { status: 400 });
  if (q.get("refresh") === "1") {
    const active = await listRuns({ ...filter, active: true, limit: 20 });
    for (const r of active) if (r.run.hermesRunId) await agentStatus(r.run.id).catch(() => null);
  }
  const rows = await listRuns({ ...filter, limit: 50 });
  return Response.json(
    { enabled: await hermesEnabled(), runs: rows.map((r) => runView(r.run, r.taskTitle)) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
