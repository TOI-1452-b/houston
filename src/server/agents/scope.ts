// What an agent may do through Houston's MCP with its OWN token (dispatch v2 caller identity). The
// owner's token is unscoped; an agent token gets only the tools below, and only inside projects whose
// team includes the agent:
//   team            read the project / its tasks / its agents / runs
//   assignee_or_pm  write a task assigned to the calling agent (or any task of a project it manages)
//   pm              only where the agent is the project's project manager (create tasks, milestones,
//                   assign / dispatch / stop agents — the team gate then limits WHO can be assigned)
//   global          no project (notify_me)
// Team composition and roles (add/remove agent, set_project_manager), deletes, mail, settings and
// every other module's tools are not available to agent tokens. Every write is recorded as the agent.
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { activity, milestones, projectAgents, taskAgentAssignees, taskChecklistItems, tasks } from "@/db/schema";
import { resolveMilestoneId, resolveProjectId, resolveTaskId } from "@/server/projects/service";
import { getRunRow } from "./service";

export type AgentRule = "team" | "assignee_or_pm" | "pm" | "global";

export const AGENT_TOOLS: Record<string, AgentRule> = {
  // read
  get_project: "team",
  get_task: "team",
  list_tasks: "team",
  get_project_agents: "team",
  list_project_agents: "team",
  get_task_agent: "team",
  list_agent_tasks: "team",
  agent_status: "team",
  // work on its own tasks
  update_task: "assignee_or_pm",
  complete_task: "assignee_or_pm",
  move_task: "assignee_or_pm",
  add_checklist_item: "assignee_or_pm",
  toggle_checklist_item: "assignee_or_pm",
  // project manager
  add_task: "pm",
  reopen_task: "pm",
  add_milestone: "pm",
  update_milestone: "pm",
  complete_milestone: "pm",
  assign_agent_to_task: "pm",
  dispatch_agent: "pm",
  stop_agent: "pm",
  // the user
  notify_me: "global",
};

export const agentMayUseTool = (name: string) => name in AGENT_TOOLS;

type Ref = string | number;
type Resolved = { projectIds: Set<number>; taskIds: Set<number>; moves: boolean };

/** Every project (and task) the call's arguments point at. Unknown refs throw (the tool would too). */
async function resolveTargets(tool: string, a: Record<string, unknown>): Promise<Resolved> {
  const out: Resolved = { projectIds: new Set(), taskIds: new Set(), moves: false };
  const ref = (v: unknown): v is Ref => typeof v === "number" || (typeof v === "string" && v.trim() !== "");
  const addTask = async (id: number) => {
    const [t] = await db.select({ projectId: tasks.projectId }).from(tasks).where(eq(tasks.id, id));
    if (!t?.projectId) throw new ScopeError(`Task #${id} is not in a project, so agents can't work on it.`);
    out.taskIds.add(id);
    out.projectIds.add(t.projectId);
  };
  if (ref(a.task_id)) await addTask(await resolveTaskId(a.task_id));
  // `task` is a ref everywhere except dispatch_agent (where it's the brief).
  if (ref(a.task) && tool !== "dispatch_agent") await addTask(await resolveTaskId(a.task));
  if (ref(a.project)) {
    out.projectIds.add(await resolveProjectId(a.project));
    if (out.taskIds.size && (tool === "update_task" || tool === "move_task")) out.moves = true;
  }
  if (ref(a.milestone)) {
    const id = await resolveMilestoneId(a.milestone, ref(a.project) ? await resolveProjectId(a.project) : undefined);
    const [m] = await db.select({ projectId: milestones.projectId }).from(milestones).where(eq(milestones.id, id));
    if (m) out.projectIds.add(m.projectId);
  }
  if (typeof a.item_id === "number") {
    const [i] = await db.select({ taskId: taskChecklistItems.taskId }).from(taskChecklistItems).where(eq(taskChecklistItems.id, a.item_id));
    if (!i) throw new ScopeError(`Checklist item not found: ${a.item_id}`);
    await addTask(i.taskId);
  }
  if (ref(a.run_id)) {
    const run = await getRunRow(a.run_id);
    out.projectIds.add(run.projectId);
    if (run.taskId) out.taskIds.add(run.taskId);
  }
  return out;
}

export class ScopeError extends Error {}

export type ScopeResult = { ok: true; projectIds: number[]; taskIds: number[] } | { ok: false; error: string };

/** Decides whether `agent` may call `tool` with `args`. Owner calls never come here. */
export async function agentScope(agent: string, tool: string, args: Record<string, unknown>): Promise<ScopeResult> {
  const rule = AGENT_TOOLS[tool];
  if (!rule) return { ok: false, error: `Agent "${agent}" can't use ${tool} with its own token.` };
  if (rule === "global") return { ok: true, projectIds: [], taskIds: [] };
  let t: Resolved;
  try {
    t = await resolveTargets(tool, args);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  const memberships = await db.select({ projectId: projectAgents.projectId, role: projectAgents.role }).from(projectAgents).where(eq(projectAgents.profile, agent));
  const team = new Set(memberships.map((m) => m.projectId));
  const managed = new Set(memberships.filter((m) => m.role === "project_manager").map((m) => m.projectId));

  if (!t.projectIds.size) {
    // Unscoped reads: only the agent's own task list.
    if (tool === "list_agent_tasks" && (args.agent === undefined || String(args.agent).trim().toLowerCase() === agent.toLowerCase()))
      return { ok: true, projectIds: [], taskIds: [] };
    return { ok: false, error: `Give the project (agent "${agent}" only works inside projects whose team it is on).` };
  }
  for (const p of t.projectIds)
    if (!team.has(p)) return { ok: false, error: `Agent "${agent}" is not on the team of project #${p}, so it can't use ${tool} there.` };

  const needPm = rule === "pm" || (rule === "assignee_or_pm" && t.moves);
  if (needPm) {
    for (const p of t.projectIds)
      if (!managed.has(p)) return { ok: false, error: `Only the project manager can use ${tool} in project #${p}; agent "${agent}" isn't it.` };
  } else if (rule === "assignee_or_pm") {
    for (const id of t.taskIds) {
      const [tk] = await db.select({ projectId: tasks.projectId }).from(tasks).where(eq(tasks.id, id));
      if (tk?.projectId && managed.has(tk.projectId)) continue;
      const [as] = await db
        .select({ profile: taskAgentAssignees.profile })
        .from(taskAgentAssignees)
        .where(and(eq(taskAgentAssignees.taskId, id), eq(taskAgentAssignees.profile, agent)));
      if (!as) return { ok: false, error: `Task #${id} isn't assigned to agent "${agent}", and it isn't the project manager.` };
    }
  }
  return { ok: true, projectIds: [...t.projectIds], taskIds: [...t.taskIds] };
}

/** Audit trail: one activity entry per write an agent made with its own token. */
export async function recordAgentCall(agent: string, tool: string, scope: { projectIds: number[]; taskIds: number[] }) {
  const projectId = scope.projectIds[0] ?? null;
  const taskId = scope.taskIds[0] ?? null;
  await db
    .insert(activity)
    .values({ projectId, taskId, entity: taskId ? "task" : "project", field: "agent_call", text: `Agent ${agent} called ${tool}`, actor: "claude_mcp" })
    .catch(() => {});
}
