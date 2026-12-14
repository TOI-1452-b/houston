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
import { settingsHref } from "@/lib/settings-sections";

const tool = <S extends z.ZodRawShape>(t: ToolDef<S>) => t as unknown as ToolDef;

const taskLink = (projectId: number, taskId: number | null) =>
  taskId ? `/projects/${projectId}?task=${taskId}` : `/projects/${projectId}?agents=1`;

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
      "Start a Hermes agent on work for a project (e.g. 'research X for project Y'). Returns immediately with the run id: tell the user it's dispatched and that the result will show up in Houston. Do NOT poll agent_status in a voice conversation; the agent writes its result into the Houston task itself. Without task_id a task is created in the project for the run. `profile` picks which agent (see list_agents; omit for the default agent), `skill` which expertise it loads. If Hermes is at its run limit the run is queued and starts automatically.",
    input: {
      project: z.union([z.string(), z.number()]).describe("Project ID or unique name"),
      task: z.string().min(1).describe("What the agent should do, in plain words"),
      task_id: z.number().int().optional().describe("Existing task in the project to attach the run to"),
      profile: z.string().optional().describe("Hermes profile (agent) name; omit for the default agent"),
      skill: z.string().optional().describe("Hermes skill to load"),
    },
    handler: async (a) => {
      const pid = await projectId(a.project);
      const g = await guard(() =>
        dispatchAgent({ projectId: pid, work: a.task, taskId: a.task_id, profile: a.profile, skill: a.skill }, { actor: "claude_mcp" }),
      );
      if (!g.ok) return g.result;
      const r = g.value;
      return {
        data: {
          run_id: r.run.id,
          hermes_run_id: r.run.hermesRunId,
          status: r.run.status,
          profile: r.run.profile ?? "default",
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
];
