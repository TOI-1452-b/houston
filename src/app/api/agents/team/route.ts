// GET /api/agents/team?projectId=1: the project's agent team with live availability, plus the agents
// that could still be added (for the roster and the agent pickers). A plain GET, like /api/agents/runs,
// so a page refresh never cancels it. Auth: the proxy only lets the owner through /api/*.
import { isModuleActive } from "@/server/dashboard";
import { AgentsError } from "@/server/agents/service";
import { projectTeam } from "@/server/agents/team";

export async function GET(req: Request) {
  if (!(await isModuleActive("projects")))
    return Response.json({ error: "Projects is not on your dashboard." }, { status: 404 });
  const raw = new URL(req.url).searchParams.get("projectId");
  if (!raw || !/^\d+$/.test(raw)) return Response.json({ error: "Give projectId." }, { status: 400 });
  try {
    return Response.json(await projectTeam(Number(raw)), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof AgentsError) return Response.json({ error: e.message }, { status: 404 });
    throw e;
  }
}
