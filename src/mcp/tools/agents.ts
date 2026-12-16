// Owned by "Agents" (VITA-154, dispatch v2). Hermes agent runs on Houston projects (Houston is the
// system of record). Voice rule: dispatch_agent returns at once; don't poll agent_status in a voice
// turn, the agent writes its result into the Houston task itself.
// Gate: only agents on a project's team take its tasks. A caller using an agent's own MCP token is
// that agent (ctx.agent): it is scoped by src/server/agents/scope.ts and may assign / dispatch only as
// the project's project manager.
import { z } from "zod";
import { db } from "@/db";
import { projects } from "@/db/schema";
import { resolveRef, RefError } from "../guardrails";
import type { ToolDef } from "../types";
import {
  AgentsError,
  agentStatus,
  dispatchAgent,
  getRunRow,
  listAgents,
  listRuns,
  runView,
  scheduleAgent,
  stopAgent,
} from "@/server/agents/service";
import { isTerminal } from "@/server/agents/hermes";
import {
  addAgentToProject,
  assignAgentToTask,
  assignedTaskCount,
  listAgentTasks,
  projectTeam,
  removeAgentFromProject,
  setProjectManager,
  taskAgentInfo,
  teamNames,
  teamWithRoles,
} from "@/server/agents/team";
import { callingAgent } from "../caller";
import type { AgentCtx } from "@/server/agents/gate";
import { resolveTaskId } from "@/server/projects/service";
import { settingsHref } from "@/lib/settings-sections";

/** The MCP ctx: actor claude_mcp, plus the agent when the caller used an agent's own token. */
const mcpCtx = (): AgentCtx => ({ actor: "claude_mcp", agent: callingAgent() });

const tool = <S extends z.ZodRawShape>(t: ToolDef<S>) => t as unknown as ToolDef;

const taskLink = (projectId: number, taskId: number | null) =>
  taskId ? `/projects/${projectId}?task=${taskId}` : `/projects/${projectId}?agents=1`;
const teamLink = (projectId: number) => `/projects/${projectId}?agents=1`;

const projectRef = z.union([z.string(), z.number()]).describe("Project ID or unique name");
const taskRef = z.union([z.number().int(), z.string().min(1)]).describe('Task id, code or title, e.g. 12, "TASK-12"');
const agentRef = z.string().min(1).describe('Agent (Hermes profile) name, e.g. "researcher"; "default" is the gateway\'s default agent. See list_agents.');

async function projectId(ref: string | number): Promise<number> {
  const rows = await db.select({ id: projects.id, name: projects.name }).from(projects);
  const r = resolveRef(ref, rows, "project");
  if (!r.ok) throw new RefError(r.error, r.candidates);
  return r.item.id;
}

type Guarded<T> = { ok: true; value: T } | { ok: false; result: { error: string; link?: string } };

/** Service errors become short tool errors that say what to change. */
async function guard<T>(fn: () => Promise<T>): Promise<Guarded<T>> {
  try {
    return { ok: true, value: await fn() };
  } catch (e) {
    if (e instanceof AgentsError) {
      const settings = /Settings › Hermes/.test(e.message);
      return { ok: false, result: { error: e.message, ...(settings ? { link: settingsHref("hermes") } : {}) } };
    }
    throw e;
  }
}

const OUTPUT_MAX = 4000;
const forMcp = (v: ReturnType<typeof runView>) => ({
  ...v,
  output: v.output && v.output.length > OUTPUT_MAX ? `${v.output.slice(0, OUTPUT_MAX)}… (truncated, full output on the task page)` : v.output,
  link: taskLink(v.projectId, v.taskId),
});

export const agentsTools: ToolDef[] = [
  tool({
    name: "dispatch_agent",
    description:
      "Start a Hermes agent on work (e.g. 'research X for project Y', or 'run TASK-12 again'). Usually not needed: assigning a task (assign_agent_to_task) already starts its agent. Returns immediately with the run id (under 5 s, never polls): tell the user it's dispatched and that the result will show up on the task. Do NOT poll agent_status in a voice conversation. The agent must be on the project's team (get_project_agents); others are rejected. With only task_id it runs the task's assigned agent on the task's ticket; `task` adds instructions. Without task_id a task is created in the project. `profile` overrides the agent ('default' = the default agent); omitted = the task's assignee, else the default agent. If Hermes is down or at its run limit the run is queued and retried automatically; `replayed: true` means Hermes already had this run (no second one).",
    input: {
      project: projectRef.optional().describe("Project ID or unique name. Optional with task_id (the task's project is used)."),
      task: z.string().optional().describe("What the agent should do, in plain words. Optional with task_id."),
      task_id: taskRef.optional().describe('Existing task to run on: id, code or title, e.g. 12, "TASK-12"'),
      profile: z.string().optional().describe("Agent (Hermes profile) name; omit to use the task's assigned agent, else the default agent"),
      skill: z.string().optional().describe("Hermes skill to load"),
    },
    handler: async (a) => {
      if (a.project == null && a.task_id == null) return { error: "Give project (with task) or task_id." };
      const tid = a.task_id != null ? await resolveTaskId(a.task_id) : undefined;
      const pid = a.project != null ? await projectId(a.project) : undefined;
      if (!tid && !a.task?.trim()) return { error: "Say what the agent should do (task), or give task_id to run on an existing task." };
      const g = await guard(() =>
        dispatchAgent({ projectId: pid, work: a.task, taskId: tid, profile: a.profile, skill: a.skill }, mcpCtx()),
      );
      if (!g.ok) return g.result;
      const r = g.value;
      return {
        data: {
          run_id: r.run.id,
          hermes_run_id: r.run.hermesRunId,
          status: r.run.status,
          replayed: r.replayed,
          error: r.run.error,
          profile: r.run.profile ?? "default",
          agent_source: r.agentSource,
          idempotency_key: r.run.idempotencyKey,
          project: r.project,
          task: r.task,
          message: r.message,
        },
        link: taskLink(r.project.id, r.task.id),
      };
    },
  }),
  tool({
    name: "agent_status",
    description:
      "Status of an agent run (queued, running, stopping, waiting, completed, failed, cancelled, interrupted, unknown), its output and token usage. unknown = Hermes lost the run; Houston resolves it (resolve-unknown) and it ends interrupted. Meant for the dashboard or when the user asks; never poll it during a voice turn. Accepts the Houston run id or the Hermes run id.",
    input: { run_id: z.union([z.string(), z.number()]).describe("Houston run id (number) or Hermes run id") },
    readOnly: true,
    handler: async ({ run_id }) => {
      const g = await guard(() => agentStatus(run_id));
      if (!g.ok) return g.result;
      const r = g.value;
      const v = forMcp(runView(r));
      return { data: { ...v, terminal: isTerminal(r.status) }, link: v.link };
    },
  }),
  tool({
    name: "stop_agent",
    description:
      "Stop a running agent run. Hermes settles it as cancelled. A run that hasn't started yet (queued) is cancelled in Houston. Needs confirm: true; without it returns what would be stopped.",
    input: {
      run_id: z.union([z.string(), z.number()]).describe("Houston run id (number) or Hermes run id"),
    },
    destructive: true,
    preview: async ({ run_id }) => {
      const g = await guard(() => getRunRow(run_id));
      if (!g.ok) return g.result;
      const r = g.value;
      const v = runView(r);
      return {
        data: {
          wouldStop: { run_id: v.id, status: v.status, profile: v.profile, work: v.work.slice(0, 200) },
          note: isTerminal(r.status) ? "This run already ended; nothing to stop." : "Call again with confirm: true to stop it.",
        },
        link: taskLink(v.projectId, v.taskId),
      };
    },
    handler: async ({ run_id }) => {
      const g = await guard(() => stopAgent(run_id, mcpCtx()));
      if (!g.ok) return g.result;
      const r = g.value;
      const v = forMcp(runView(r.run));
      return { data: { run: v, message: r.message }, link: v.link };
    },
  }),
  tool({
    name: "list_agents",
    description:
      "Hermes agents Houston knows (the static registry: 'default' plus every agent with a key in Settings › Hermes agents), each checked live with its own key. `agents` can take work now; `unavailable` lists the others with the reason (key rejected, unknown on the gateway, Hermes not reachable, no key). An agent still has to be on a project's team to work there.",
    input: {},
    readOnly: true,
    handler: async () => {
      const g = await guard(() => listAgents());
      if (!g.ok) return g.result;
      const r = g.value;
      return { data: r, link: settingsHref("hermes") };
    },
  }),
  tool({
    name: "schedule_agent",
    description:
      "Schedule recurring agent work for a project as a Hermes cron job (e.g. a daily project digest). Schedule formats: 'every monday 9am', 'weekdays at 9am', 'every 2h', cron '0 9 * * 1-5', or once 'in 30m'. Runs in the user's time zone on the default agent.",
    input: {
      project: z.union([z.string(), z.number()]).describe("Project ID or unique name"),
      task: z.string().min(1).describe("What the agent should do each time"),
      schedule: z.string().min(1),
      name: z.string().optional(),
      skill: z.string().optional(),
    },
    handler: async (a) => {
      const pid = await projectId(a.project);
      const g = await guard(() =>
        scheduleAgent({ projectId: pid, work: a.task, schedule: a.schedule, name: a.name, skill: a.skill }, mcpCtx()),
      );
      if (!g.ok) return g.result;
      const r = g.value;
      return { data: { job_id: r.jobId, project: r.project, schedule: a.schedule }, link: `/projects/${r.project.id}` };
    },
  }),
  tool({
    name: "list_project_agents",
    description:
      "Same as get_project_agents (older name).",
    input: { project: projectRef },
    readOnly: true,
    handler: async (a) => {
      const pid = await projectId(a.project);
      const g = await guard(() => projectTeam(pid));
      if (!g.ok) return g.result;
      const t = g.value;
      return {
        data: {
          project: t.project,
          project_manager: t.projectManager,
          team: t.members.map((m) => ({
            name: m.name,
            role: m.role,
            description: m.description,
            availability: m.availability,
            reason: m.reason,
            active_runs: m.activeRuns,
            assigned_open_tasks: m.assignedTasks,
            added_at: m.addedAt,
          })),
          can_add: t.candidates.filter((c) => c.availability === "served").map((c) => ({ name: c.name, description: c.description })),
          unavailable: t.candidates.filter((c) => c.availability !== "served").map((c) => ({ name: c.name, availability: c.availability, reason: c.reason })),
          hermes: t.directory.error ? { error: t.directory.error } : t.directory.note ? { note: t.directory.note } : { ok: true },
        },
        link: teamLink(t.project.id),
      };
    },
  }),
  tool({
    name: "add_agent_to_project",
    description:
      "Put an agent (Hermes profile) on a project's team, like adding a person. The team is the gate: only team members can be assigned the project's tasks. Any agent in Houston's registry (list_agents) can be added, even while Hermes is down. Adding never starts a run. Owner only.",
    input: { project: projectRef, agent: agentRef },
    handler: async (a) => {
      const pid = await projectId(a.project);
      const g = await guard(() => addAgentToProject(pid, a.agent, mcpCtx()));
      if (!g.ok) return g.result;
      const r = g.value;
      return { data: { project: r.project, agent: r.agent, added: r.added, team: await teamNames(pid), message: r.message }, link: teamLink(pid) };
    },
  }),
  tool({
    name: "remove_agent_from_project",
    description:
      "Take an agent off a project's team (and its project-manager role). Its task assignments and runs stay, but it can't start new work there (unassign with assign_agent_to_task, stop runs with stop_agent). Owner only. Needs confirm: true; without it returns what would change.",
    input: { project: projectRef, agent: agentRef },
    destructive: true,
    preview: async (a) => {
      const pid = await projectId(a.project);
      const names = await teamNames(pid);
      const name = names.find((n) => n.toLowerCase() === a.agent.trim().toLowerCase());
      if (!name) return { error: `"${a.agent.trim()}" is not on this project's team.${names.length ? ` Team: ${names.join(", ")}.` : " The team is empty."}`, link: teamLink(pid) };
      const assigned = await assignedTaskCount(pid, name);
      return {
        data: {
          wouldRemove: { agent: name, project_id: pid },
          note: `${assigned ? `${assigned} open ${assigned === 1 ? "task stays" : "tasks stay"} assigned to ${name}. ` : ""}Call again with confirm: true to remove it from the team.`,
        },
        link: teamLink(pid),
      };
    },
    handler: async (a) => {
      const pid = await projectId(a.project);
      const g = await guard(() => removeAgentFromProject(pid, a.agent, mcpCtx()));
      if (!g.ok) return g.result;
      const r = g.value;
      return {
        data: { project: r.project, removed: r.agent, still_assigned_open_tasks: r.stillAssigned, team: await teamNames(pid), message: r.message },
        link: teamLink(pid),
      };
    },
  }),
  tool({
    name: "assign_agent_to_task",
    description:
      "Assign a task to an agent (like assigning a person), which STARTS the work: Houston immediately sends the agent the ticket (project, title, description, checklist, due, milestone, links, ids) and returns the run. Only agents on the project's team are accepted (get_project_agents). Assigning the same agent again does nothing; assigning another agent stops the old run first; agent: null unassigns and stops a running run. A project-manager agent can assign only inside its project.",
    input: {
      task: taskRef,
      agent: agentRef.nullable().describe('Agent (Hermes profile) name, e.g. "researcher"; null unassigns'),
    },
    handler: async (a) => {
      const tid = await resolveTaskId(a.task);
      const g = await guard(() => assignAgentToTask(tid, a.agent, mcpCtx()));
      if (!g.ok) return g.result;
      const r = g.value;
      return {
        data: {
          task: { id: r.task.id, title: r.task.title, project_id: r.task.projectId },
          agent: r.agent,
          previous: r.previous,
          run: r.run ? { run_id: r.run.id, hermes_run_id: r.run.hermesRunId, status: r.run.status, error: r.run.error } : null,
          stopped_runs: r.stopped,
          message: r.message,
        },
        link: taskLink(r.task.projectId!, r.task.id),
      };
    },
  }),
  tool({
    name: "get_project_agents",
    description:
      "A project's agent team: each agent with its role (project_manager or none), description, availability (served = can take work; key_rejected, not_served, unreachable, no_key = can't, with the reason; missing = no longer in Houston's registry), active run count and open tasks assigned to it. Also `active_runs` of the project and `can_add`: registry agents not on the team yet. Only team members can be assigned the project's tasks.",
    input: { project: projectRef },
    readOnly: true,
    handler: async (a) => {
      const pid = await projectId(a.project);
      const g = await guard(async () => ({ team: await projectTeam(pid), runs: await listRuns({ projectId: pid, active: true, limit: 50 }) }));
      if (!g.ok) return g.result;
      const { team: t, runs } = g.value;
      return {
        data: {
          project: t.project,
          project_manager: t.projectManager,
          team: t.members.map((m) => ({
            name: m.name,
            role: m.role,
            description: m.description,
            availability: m.availability,
            reason: m.reason,
            active_runs: m.activeRuns,
            assigned_open_tasks: m.assignedTasks,
          })),
          active_runs: runs.map(({ run, taskTitle }) => ({ run_id: run.id, agent: run.profile ?? "default", status: run.status, task_id: run.taskId, task: taskTitle })),
          can_add: t.candidates.map((c) => ({ name: c.name, availability: c.availability, reason: c.reason })),
          hermes: t.directory.error ? { error: t.directory.error } : t.directory.note ? { note: t.directory.note } : { ok: true },
        },
        link: teamLink(t.project.id),
      };
    },
  }),
  tool({
    name: "get_task_agent",
    description:
      "A task's agent assignee and its current run (if one is active) or last run: status, output, error, who triggered it. Use it to read an agent's result. The project's project manager is included.",
    input: { task: taskRef },
    readOnly: true,
    handler: async (a) => {
      const tid = await resolveTaskId(a.task);
      const g = await guard(() => taskAgentInfo(tid));
      if (!g.ok) return g.result;
      const r = g.value;
      return {
        data: {
          task: r.task,
          agent: r.agent,
          project_manager: r.projectManager,
          run_is_active: r.runIsActive,
          run: r.run ? forMcp(r.run) : null,
        },
        link: taskLink(r.task.projectId ?? 0, r.task.id),
      };
    },
  }),
  tool({
    name: "list_agent_tasks",
    description:
      "Open tasks assigned to an agent (optionally only in one project; include_done for finished ones too), each with its latest run status. An agent calling with its own token may omit `agent` for its own tasks.",
    input: {
      agent: agentRef.optional(),
      project: projectRef.optional(),
      include_done: z.boolean().optional(),
    },
    readOnly: true,
    handler: async (a) => {
      const pid = a.project != null ? await projectId(a.project) : undefined;
      const agent = a.agent ?? callingAgent();
      if (!agent) return { error: "Give the agent's name." };
      const g = await guard(() => listAgentTasks(agent, { projectId: pid, includeDone: a.include_done }));
      if (!g.ok) return g.result;
      return {
        data: g.value.map((t) => ({ ...t, link: taskLink(t.projectId ?? 0, t.id) })),
        link: pid ? teamLink(pid) : "/projects",
      };
    },
  }),
  tool({
    name: "set_project_manager",
    description:
      "Make an agent the project manager of a project (there is at most one; it must be on the project's team), or clear the role with agent: null. With its own Houston MCP token the PM agent can then list the project's tasks and agents, create and update tasks, set milestones, assign tasks (which starts them) to agents on this project's team only, read run results and notify the user. Owner only.",
    input: { project: projectRef, agent: agentRef.nullable().describe("Agent on the project's team; null clears the role") },
    handler: async (a) => {
      const pid = await projectId(a.project);
      const g = await guard(() => setProjectManager(pid, a.agent, mcpCtx()));
      if (!g.ok) return g.result;
      const r = g.value;
      return {
        data: { project: r.project, project_manager: r.projectManager, previous: r.previous, team: await teamWithRoles(pid), message: r.message },
        link: teamLink(pid),
      };
    },
  }),
];
