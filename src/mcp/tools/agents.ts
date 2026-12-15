// Owned by "Agents" (VITA-154). Hermes agent runs on Houston projects (decision A: Houston is the
// system of record). Voice rule: dispatch_agent returns at once; don't poll agent_status in a voice
// turn, the agent writes its result into the Houston task itself.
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
  runView,
  scheduleAgent,
  stopAgent,
} from "@/server/agents/service";
import { isTerminal } from "@/server/agents/hermes";
import {
  addAgentToProject,
  assignAgentToTask,
  assignedTaskCount,
  projectTeam,
  removeAgentFromProject,
  teamNames,
} from "@/server/agents/team";
import { resolveTaskId } from "@/server/projects/service";
import { settingsHref } from "@/lib/settings-sections";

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
      "Start a Hermes agent on work (e.g. 'research X for project Y', or 'start the agent on TASK-12'). Returns immediately with the run id: tell the user it's dispatched and that the result will show up in Houston. Do NOT poll agent_status in a voice conversation; the agent writes its result into the Houston task itself. With only task_id it runs the task's assigned agent (assign_agent_to_task) on the task's title and description; `task` adds instructions. Without task_id a task is created in the project for the run. `profile` overrides the agent (see list_agents; 'default' = the default agent); omitted = the task's assignee, else the default agent. `skill` picks the expertise it loads. If Hermes is at its run limit the run is queued and starts automatically.",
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
        dispatchAgent({ projectId: pid, work: a.task, taskId: tid, profile: a.profile, skill: a.skill }, { actor: "claude_mcp" }),
      );
      if (!g.ok) return g.result;
      const r = g.value;
      return {
        data: {
          run_id: r.run.id,
          hermes_run_id: r.run.hermesRunId,
          status: r.run.status,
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
      "Status of an agent run (queued, running, stopping, waiting, completed, failed, cancelled, interrupted, unknown), its output and token usage. Meant for the dashboard or when the user asks; never poll it during a voice turn. Accepts the Houston run id or the Hermes run id.",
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
      const g = await guard(() => stopAgent(run_id, { actor: "claude_mcp" }));
      if (!g.ok) return g.result;
      const r = g.value;
      const v = forMcp(runView(r.run));
      return { data: { run: v, message: r.message }, link: v.link };
    },
  }),
  tool({
    name: "list_agents",
    description:
      "Hermes agents (profiles) you can dispatch to right now: installed AND served by the gateway AND with a key in Houston. Parked, unserved or keyless agents are listed under `unavailable` with the reason; don't dispatch to those.",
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
        scheduleAgent({ projectId: pid, work: a.task, schedule: a.schedule, name: a.name, skill: a.skill }, { actor: "claude_mcp" }),
      );
      if (!g.ok) return g.result;
      const r = g.value;
      return { data: { job_id: r.jobId, project: r.project, schedule: a.schedule }, link: `/projects/${r.project.id}` };
    },
  }),
  tool({
    name: "list_project_agents",
    description:
      "A project's agent team: each agent with its description, availability (served = can take work; no_key, parked, unverified = installed but not dispatchable, with the reason; missing = gone from Hermes), active run count and open tasks assigned to it. Also lists `can_add`: agents not on the team yet that are available, and `unavailable` ones with the reason.",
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
          team: t.members.map((m) => ({
            name: m.name,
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
      "Put an agent (Hermes profile) on a project's team, like adding a person. Only agents that can take work now are accepted (see list_agents); the error says why one isn't. Adding never starts a run.",
    input: { project: projectRef, agent: agentRef },
    handler: async (a) => {
      const pid = await projectId(a.project);
      const g = await guard(() => addAgentToProject(pid, a.agent, { actor: "claude_mcp" }));
      if (!g.ok) return g.result;
      const r = g.value;
      return { data: { project: r.project, agent: r.agent, added: r.added, team: await teamNames(pid), message: r.message }, link: teamLink(pid) };
    },
  }),
  tool({
    name: "remove_agent_from_project",
    description:
      "Take an agent off a project's team. Its task assignments and runs stay (unassign with assign_agent_to_task, stop runs with stop_agent). Needs confirm: true; without it returns what would change.",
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
      const g = await guard(() => removeAgentFromProject(pid, a.agent, { actor: "claude_mcp" }));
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
      "Set the agent assignee of a task (like assigning a person), or clear it with agent: null. The agent must be able to take work now; if it isn't on the project's team yet it joins. Assigning does NOT start a run: call dispatch_agent with task_id afterwards (it uses the assignee) when the user wants it to start.",
    input: {
      task: taskRef,
      agent: agentRef.nullable().describe('Agent (Hermes profile) name, e.g. "researcher"; null unassigns'),
    },
    handler: async (a) => {
      const tid = await resolveTaskId(a.task);
      const g = await guard(() => assignAgentToTask(tid, a.agent, { actor: "claude_mcp" }));
      if (!g.ok) return g.result;
      const r = g.value;
      return {
        data: {
          task: { id: r.task.id, title: r.task.title, project_id: r.task.projectId },
          agent: r.agent,
          previous: r.previous,
          joined_team: r.joinedTeam,
          message: r.message,
        },
        link: taskLink(r.task.projectId!, r.task.id),
      };
    },
  }),
];

