// Agent teams and assignees (VITA-154 follow-up): Hermes agents are assigned to projects and tasks
// the way people are. A project has a team (project_agents); a task has at most one agent assignee
// (task_agent_assignees). Assigning never starts work: a run starts only on an explicit Start / dispatch.
// UI actions, the /api/agents/team route and the MCP tools all call this file.
import { and, asc, eq, inArray, notInArray } from "drizzle-orm";
import { db } from "@/db";
import { activity, agentRuns, projectAgents, projects, taskAgentAssignees, tasks } from "@/db/schema";
import type { Ctx } from "@/server/projects/service";
import { getHermesConfig } from "./config";
import { HermesError, isValidProfileName } from "./hermes";
import { AgentsError, listAgents, type UnavailableKind } from "./service";

/**
 * served: can take work now · no_key / parked / unverified (roster) and key_rejected / not_served /
 * unreachable (direct check without a roster): Houston can't dispatch to it, see `reason` ·
 * missing: Hermes no longer lists it · unknown: Hermes couldn't be asked.
 */
export type Availability = "served" | UnavailableKind | "missing" | "unknown";

export type AgentOption = {
  name: string;
  description: string | null;
  isDefault: boolean;
  availability: Availability;
  /** Why it can't take work; null when served. */
  reason: string | null;
};

export type AgentDirectory = {
  /** Every agent Hermes knows about, available ones first. Empty when Hermes couldn't be asked. */
  options: AgentOption[];
  /** Hermes is on and has a key. */
  enabled: boolean;
  /** Why the directory is empty or incomplete (Hermes off, unreachable, ...). */
  error: string | null;
  note: string | null;
};

const ACTIVE: string[] = ["queued", "running", "stopping", "waiting", "unknown"];

/** Normalizes an agent name: trimmed, "default" stays "default". */
export function agentName(raw: string): string {
  const n = raw.trim();
  if (!n) throw new AgentsError("Give the agent's name (see list_agents).");
  if (n.toLowerCase() === "default") return "default";
  if (!isValidProfileName(n)) throw new AgentsError(`Invalid agent name "${n}".`);
  return n;
}

/** All agents with their availability. Never throws for Hermes being off or unreachable. */
export async function agentDirectory(): Promise<AgentDirectory> {
  const c = await getHermesConfig();
  const enabled = c.enabled && !!c.apiKey;
  try {
    const r = await listAgents();
    const options: AgentOption[] = [
      ...r.agents.map((a) => ({ name: a.name, description: a.description, isDefault: a.isDefault, availability: "served" as const, reason: null })),
      ...r.unavailable.map((u) => ({
        name: u.name,
        description: u.description,
        isDefault: u.name === "default",
        availability: u.kind,
        reason: u.reason,
      })),
    ];
    return { options, enabled, error: null, note: r.note };
  } catch (e) {
    if (e instanceof AgentsError || e instanceof HermesError) return { options: [], enabled, error: e.message, note: null };
    throw e;
  }
}

/**
 * Resolves what the user typed ("Researcher", "research") to one agent in the directory: exact
 * (case-insensitive) first, then a unique prefix / substring. Ambiguous input lists the candidates.
 */
export function matchAgent(input: string, options: AgentOption[]): AgentOption {
  const q = input.trim().toLowerCase();
  const exact = options.filter((o) => o.name.toLowerCase() === q);
  if (exact.length === 1) return exact[0];
  const loose = options.filter((o) => o.name.toLowerCase().includes(q));
  if (loose.length === 1) return loose[0];
  if (!loose.length) {
    const known = options.map((o) => o.name).join(", ");
    throw new AgentsError(`No agent "${input.trim()}" on Hermes.${known ? ` Known agents: ${known}.` : ""}`);
  }
  throw new AgentsError(`"${input.trim()}" matches ${loose.map((o) => o.name).join(", ")}. Use the full name.`);
}

/** Looks the agent up and insists it can take work now; the error says why not. */
async function requireServed(input: string): Promise<AgentOption> {
  agentName(input);
  const dir = await agentDirectory();
  if (dir.error) throw new AgentsError(dir.error);
  const a = matchAgent(input, dir.options);
  if (a.availability !== "served") throw new AgentsError(`Agent "${a.name}" is not available: ${a.reason}`);
  return a;
}

async function projectRow(projectId: number) {
  const [p] = await db.select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.id, projectId));
  if (!p) throw new AgentsError(`Project not found: ${projectId}`);
  return p;
}

async function log(projectId: number, taskId: number | null, text: string, actor: Ctx["actor"], oldValue?: string | null, newValue?: string | null) {
  await db.insert(activity).values({
    projectId,
    taskId,
    entity: taskId ? "task" : "project",
    field: taskId ? "agent_assignee" : "agent_team",
    oldValue: oldValue ?? null,
    newValue: newValue ?? null,
    text,
    actor,
  });
}

/* ---------------- Project team ---------------- */

export type TeamMember = AgentOption & {
  addedAt: string;
  addedBy: Ctx["actor"];
  /** Runs of this agent in this project that haven't ended. */
  activeRuns: number;
  /** Open tasks in this project assigned to this agent. */
  assignedTasks: number;
};

/** The team with live availability, plus every agent that could still be added. */
export async function projectTeam(projectId: number): Promise<{
  project: { id: number; name: string };
  members: TeamMember[];
  /** Agents not on the team yet (available first; unavailable ones carry the reason). */
  candidates: AgentOption[];
  directory: Omit<AgentDirectory, "options">;
}> {
  const project = await projectRow(projectId);
  const [rows, dir, runs, assigned] = await Promise.all([
    db.select().from(projectAgents).where(eq(projectAgents.projectId, projectId)).orderBy(asc(projectAgents.addedAt), asc(projectAgents.profile)),
    agentDirectory(),
    db
      .select({ profile: agentRuns.profile })
      .from(agentRuns)
      .where(and(eq(agentRuns.projectId, projectId), inArray(agentRuns.status, ACTIVE as never[]))),
    db
      .select({ profile: taskAgentAssignees.profile })
      .from(taskAgentAssignees)
      .innerJoin(tasks, eq(tasks.id, taskAgentAssignees.taskId))
      .where(and(eq(tasks.projectId, projectId), notInArray(tasks.status, ["done"]))),
  ]);
  const count = (list: { profile: string | null }[], name: string) => list.filter((r) => (r.profile ?? "default") === name).length;
  const byName = new Map(dir.options.map((o) => [o.name, o]));
  const members: TeamMember[] = rows.map((r) => {
    const o = byName.get(r.profile);
    const base: AgentOption = o ?? {
      name: r.profile,
      description: null,
      isDefault: r.profile === "default",
      availability: dir.error ? "unknown" : "missing",
      reason: dir.error ? dir.error : "Hermes no longer lists this agent. Remove it or reinstall the profile.",
    };
    return {
      ...base,
      addedAt: r.addedAt.toISOString(),
      addedBy: r.addedBy,
      activeRuns: count(runs, r.profile),
      assignedTasks: count(assigned, r.profile),
    };
  });
  const onTeam = new Set(rows.map((r) => r.profile));
  const rank = (a: AgentOption) => (a.availability === "served" ? 0 : 1);
  const candidates = dir.options.filter((o) => !onTeam.has(o.name)).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  return { project, members, candidates, directory: { enabled: dir.enabled, error: dir.error, note: dir.note } };
}

/** Team names only (no Hermes call): for the board and the page loader. */
export async function teamNames(projectId: number): Promise<string[]> {
  const rows = await db
    .select({ profile: projectAgents.profile })
    .from(projectAgents)
    .where(eq(projectAgents.projectId, projectId))
    .orderBy(asc(projectAgents.addedAt), asc(projectAgents.profile));
  return rows.map((r) => r.profile);
}

export async function addAgentToProject(projectId: number, agent: string, ctx: Ctx) {
  const project = await projectRow(projectId);
  const a = await requireServed(agent);
  const inserted = await db.insert(projectAgents).values({ projectId, profile: a.name, addedBy: ctx.actor }).onConflictDoNothing().returning();
  const added = inserted.length > 0;
  if (added) await log(projectId, null, `Agent ${a.name} added to the team`, ctx.actor, null, a.name);
  return {
    project,
    agent: a.name,
    added,
    message: added ? `${a.name} is now on the ${project.name} team.` : `${a.name} was already on the ${project.name} team.`,
  };
}

/** Takes the agent off the team. Task assignees stay (like a person leaving a team keeps their tasks). */
export async function removeAgentFromProject(projectId: number, agent: string, ctx: Ctx) {
  const project = await projectRow(projectId);
  const names = await teamNames(projectId);
  const q = agent.trim().toLowerCase();
  const name = names.find((n) => n.toLowerCase() === q);
  if (!name) throw new AgentsError(`"${agent.trim()}" is not on the ${project.name} team.${names.length ? ` Team: ${names.join(", ")}.` : " The team is empty."}`);
  await db.delete(projectAgents).where(and(eq(projectAgents.projectId, projectId), eq(projectAgents.profile, name)));
  const stillAssigned = await assignedTaskCount(projectId, name);
  await log(projectId, null, `Agent ${name} removed from the team`, ctx.actor, name, null);
  return {
    project,
    agent: name,
    stillAssigned,
    message: stillAssigned
      ? `${name} left the ${project.name} team. ${stillAssigned} open ${stillAssigned === 1 ? "task stays" : "tasks stay"} assigned to it.`
      : `${name} left the ${project.name} team.`,
  };
}

export async function assignedTaskCount(projectId: number, name: string): Promise<number> {
  const rows = await db
    .select({ id: tasks.id })
    .from(taskAgentAssignees)
    .innerJoin(tasks, eq(tasks.id, taskAgentAssignees.taskId))
    .where(and(eq(tasks.projectId, projectId), eq(taskAgentAssignees.profile, name), notInArray(tasks.status, ["done"])));
  return rows.length;
}

/* ---------------- Task assignee ---------------- */

export type TaskAgent = { name: string; assignedAt: string; assignedBy: Ctx["actor"] };

export async function getTaskAgent(taskId: number): Promise<TaskAgent | null> {
  const [r] = await db.select().from(taskAgentAssignees).where(eq(taskAgentAssignees.taskId, taskId));
  return r ? { name: r.profile, assignedAt: r.assignedAt.toISOString(), assignedBy: r.assignedBy } : null;
}

/** taskId → agent name for every assigned task of a project (no Hermes call). */
export async function projectAssignees(projectId: number): Promise<Record<number, string>> {
  const rows = await db
    .select({ taskId: taskAgentAssignees.taskId, profile: taskAgentAssignees.profile })
    .from(taskAgentAssignees)
    .innerJoin(tasks, eq(tasks.id, taskAgentAssignees.taskId))
    .where(eq(tasks.projectId, projectId));
  return Object.fromEntries(rows.map((r) => [r.taskId, r.profile]));
}

/**
 * Sets (or with `agent: null` clears) the task's agent. The agent must be able to take work now;
 * one that isn't on the project team yet joins it. Never dispatches.
 */
export async function assignAgentToTask(taskId: number, agent: string | null, ctx: Ctx) {
  const [task] = await db.select({ id: tasks.id, title: tasks.title, projectId: tasks.projectId }).from(tasks).where(eq(tasks.id, taskId));
  if (!task) throw new AgentsError(`Task not found: ${taskId}`);
  if (!task.projectId) throw new AgentsError(`Task #${task.id} has no project. Agents work on project tasks; move it into a project first.`);
  const before = await getTaskAgent(taskId);
  if (agent === null || !agent.trim()) {
    if (!before) return { task, agent: null, previous: null, joinedTeam: false, message: `"${task.title}" has no agent assigned.` };
    await db.delete(taskAgentAssignees).where(eq(taskAgentAssignees.taskId, taskId));
    await log(task.projectId, task.id, `Agent ${before.name} unassigned from "${task.title}"`, ctx.actor, before.name, null);
    return { task, agent: null, previous: before.name, joinedTeam: false, message: `${before.name} is no longer assigned to "${task.title}".` };
  }
  const a = await requireServed(agent);
  if (before?.name === a.name)
    return { task, agent: a.name, previous: a.name, joinedTeam: false, message: `${a.name} was already assigned to "${task.title}".` };
  await db
    .insert(taskAgentAssignees)
    .values({ taskId, profile: a.name, assignedBy: ctx.actor })
    .onConflictDoUpdate({ target: taskAgentAssignees.taskId, set: { profile: a.name, assignedBy: ctx.actor, assignedAt: new Date() } });
  const joined = await db.insert(projectAgents).values({ projectId: task.projectId, profile: a.name, addedBy: ctx.actor }).onConflictDoNothing().returning();
  if (joined.length) await log(task.projectId, null, `Agent ${a.name} added to the team`, ctx.actor, null, a.name);
  await log(task.projectId, task.id, `Agent ${a.name} assigned to "${task.title}"`, ctx.actor, before?.name ?? null, a.name);
  return {
    task,
    agent: a.name,
    previous: before?.name ?? null,
    joinedTeam: joined.length > 0,
    message: `${a.name} is assigned to "${task.title}"${joined.length ? " and joined the project team" : ""}. Nothing runs yet: start it with dispatch_agent or the Start button.`,
  };
}

/* ---------------- Page data ---------------- */

/**
 * For the project page (DB only, no Hermes call): Hermes state, run counts, the team and the
 * task → agent map for board badges. null = nothing agent-related to show.
 */
export async function projectAgentsPageData(projectId: number) {
  const c = await getHermesConfig();
  const enabled = c.enabled && !!c.apiKey;
  const [runs, team, assignees] = await Promise.all([
    db.select({ status: agentRuns.status }).from(agentRuns).where(eq(agentRuns.projectId, projectId)),
    teamNames(projectId),
    projectAssignees(projectId),
  ]);
  if (!enabled && runs.length === 0 && team.length === 0 && Object.keys(assignees).length === 0) return null;
  return {
    enabled,
    active: runs.filter((r) => ACTIVE.includes(r.status)).length,
    total: runs.length,
    team,
    assignees,
  };
}
export type ProjectAgentsPageData = NonNullable<Awaited<ReturnType<typeof projectAgentsPageData>>>;
