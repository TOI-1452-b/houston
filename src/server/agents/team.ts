// Agent teams, assignees and the project manager (VITA-154, dispatch v2). Hermes agents are assigned
// to projects and tasks the way people are:
//   - The project's team (project_agents) is the gate: only team members take its tasks.
//   - A task has at most one agent assignee (task_agent_assignees). Assigning STARTS the work: Houston
//     dispatches the ticket at once. Re-saving the same assignee does nothing; reassigning stops the
//     old agent's run first; unassigning stops it.
//   - At most one team member per project has the role "project_manager". Through its own Houston MCP
//     token it can run the project: create/update tasks, set milestones, assign (only to the team).
// UI actions, the /api/agents/team route and the MCP tools all call this file.
import { and, asc, desc, eq, inArray, notInArray } from "drizzle-orm";
import { db } from "@/db";
import { activity, agentRuns, projectAgents, projects, taskAgentAssignees, tasks } from "@/db/schema";
import { getHermesConfig } from "./config";
import { agentRegistry } from "./config";
import { AgentsError } from "./errors";
import { PM_ROLE, assertMayManage, projectManagerOf, requireOnTeam, teamRows, type AgentCtx } from "./gate";
import { HermesError, isValidProfileName } from "./hermes";
import { dispatchAssignment, hermesUsable, latestTaskRun, listAgents, runView, stopTaskRuns, type RunView, type UnavailableKind } from "./service";

/**
 * served: can take work now · no_key / key_rejected / not_served / unreachable: Houston can't dispatch
 * to it, see `reason` · missing: no longer in the registry (key removed) · unknown: Hermes is off or
 * couldn't be asked.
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
  /** Every registry agent, available ones first. */
  options: AgentOption[];
  /** Hermes is on and has at least one key. */
  enabled: boolean;
  /** Why availability is missing (Hermes off, ...). */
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

/**
 * All registry agents with their live availability. Never throws for Hermes being off or down: the
 * names still come from the registry (static), availability is then "unknown".
 */
export async function agentDirectory(): Promise<AgentDirectory> {
  const c = await getHermesConfig();
  const enabled = hermesUsable(c);
  const reg = agentRegistry(c);
  const offline = (reason: string): AgentOption[] =>
    reg.map((r) => ({ name: r.name, description: r.description, isDefault: r.isDefault, availability: "unknown" as const, reason }));
  if (!c.enabled) return { options: offline("Hermes is switched off."), enabled, error: "Hermes is switched off. Turn it on in Settings › Hermes agents.", note: null };
  try {
    const r = await listAgents();
    const options: AgentOption[] = [
      ...r.agents.map((a) => ({ name: a.name, description: a.description, isDefault: a.isDefault, availability: "served" as const, reason: null })),
      ...r.unavailable.map((u) => ({ name: u.name, description: u.description, isDefault: u.name === "default", availability: u.kind, reason: u.reason })),
    ];
    return { options, enabled, error: null, note: r.note };
  } catch (e) {
    if (e instanceof AgentsError || e instanceof HermesError) return { options: offline(e.message), enabled, error: e.message, note: null };
    throw e;
  }
}

/**
 * Resolves what the user typed ("Researcher", "research") to one agent: exact (case-insensitive)
 * first, then a unique substring. Ambiguous input lists the candidates.
 */
export function matchAgent(input: string, options: AgentOption[]): AgentOption {
  const q = input.trim().toLowerCase();
  const exact = options.filter((o) => o.name.toLowerCase() === q);
  if (exact.length === 1) return exact[0];
  const loose = options.filter((o) => o.name.toLowerCase().includes(q));
  if (loose.length === 1) return loose[0];
  if (!loose.length) {
    const known = options.map((o) => o.name).join(", ");
    throw new AgentsError(`No agent "${input.trim()}" in Houston's Hermes registry.${known ? ` Known agents: ${known}.` : ""} Add agents and their keys in Settings › Hermes agents.`);
  }
  throw new AgentsError(`"${input.trim()}" matches ${loose.map((o) => o.name).join(", ")}. Use the full name.`);
}

/** The registry entry for a name (no Hermes call). */
async function requireRegistered(input: string): Promise<string> {
  agentName(input);
  const reg = agentRegistry(await getHermesConfig());
  const hit = matchAgent(
    input,
    reg.map((r) => ({ name: r.name, description: r.description, isDefault: r.isDefault, availability: "unknown" as const, reason: null })),
  );
  return hit.name;
}

async function projectRow(projectId: number) {
  const [p] = await db.select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.id, projectId));
  if (!p) throw new AgentsError(`Project not found: ${projectId}`);
  return p;
}

async function log(projectId: number, taskId: number | null, text: string, actor: AgentCtx["actor"], oldValue?: string | null, newValue?: string | null, field?: string) {
  await db.insert(activity).values({
    projectId,
    taskId,
    entity: taskId ? "task" : "project",
    field: field ?? (taskId ? "agent_assignee" : "agent_team"),
    oldValue: oldValue ?? null,
    newValue: newValue ?? null,
    text,
    actor,
  });
}

const byWho = (ctx: AgentCtx) => (ctx.agent ? ` by agent ${ctx.agent}` : "");

/** Agent callers may not change the team or roles: that's the owner's call. */
function ownerOnly(ctx: AgentCtx, what: string) {
  if (ctx.agent) throw new AgentsError(`Agent "${ctx.agent}" can't ${what}: only the owner can.`);
}

/* ---------------- Project team ---------------- */

export type AgentRole = "project_manager" | null;

export type TeamMember = AgentOption & {
  role: AgentRole;
  addedAt: string;
  addedBy: AgentCtx["actor"];
  /** Runs of this agent in this project that haven't ended. */
  activeRuns: number;
  /** Open tasks in this project assigned to this agent. */
  assignedTasks: number;
};

/** The team with live availability and roles, plus every agent that could still be added. */
export async function projectTeam(projectId: number): Promise<{
  project: { id: number; name: string };
  members: TeamMember[];
  projectManager: string | null;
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
      availability: "missing",
      reason: "Not in Houston's agent registry any more: add its key again in Settings › Hermes agents, or remove it from the team.",
    };
    return {
      ...base,
      role: (r.role as AgentRole) ?? null,
      addedAt: r.addedAt.toISOString(),
      addedBy: r.addedBy,
      activeRuns: count(runs, r.profile),
      assignedTasks: count(assigned, r.profile),
    };
  });
  const onTeam = new Set(rows.map((r) => r.profile));
  const rank = (a: AgentOption) => (a.availability === "served" ? 0 : 1);
  const candidates = dir.options.filter((o) => !onTeam.has(o.name)).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  return {
    project,
    members,
    projectManager: rows.find((r) => r.role === PM_ROLE)?.profile ?? null,
    candidates,
    directory: { enabled: dir.enabled, error: dir.error, note: dir.note },
  };
}

/** Team names only (no Hermes call): for the board and the page loader. */
export async function teamNames(projectId: number): Promise<string[]> {
  return (await teamRows(projectId)).map((r) => r.profile);
}

/** Team with roles (no Hermes call). */
export async function teamWithRoles(projectId: number): Promise<{ name: string; role: AgentRole }[]> {
  return (await teamRows(projectId)).map((r) => ({ name: r.profile, role: (r.role as AgentRole) ?? null }));
}

/** Adds a registry agent to the team. Works while Hermes is down (the registry is static). */
export async function addAgentToProject(projectId: number, agent: string, ctx: AgentCtx) {
  ownerOnly(ctx, "change a project's team");
  const project = await projectRow(projectId);
  const name = await requireRegistered(agent);
  const inserted = await db.insert(projectAgents).values({ projectId, profile: name, addedBy: ctx.actor }).onConflictDoNothing().returning();
  const added = inserted.length > 0;
  if (added) await log(projectId, null, `Agent ${name} added to the team`, ctx.actor, null, name);
  return {
    project,
    agent: name,
    added,
    message: added ? `${name} is now on the ${project.name} team.` : `${name} was already on the ${project.name} team.`,
  };
}

/** Takes the agent off the team (and its PM role). Task assignees stay; new work can't start for them. */
export async function removeAgentFromProject(projectId: number, agent: string, ctx: AgentCtx) {
  ownerOnly(ctx, "change a project's team");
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
      ? `${name} left the ${project.name} team. ${stillAssigned} open ${stillAssigned === 1 ? "task stays" : "tasks stay"} assigned to it, but it can't start new work here.`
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

/* ---------------- Project manager ---------------- */

/**
 * Makes `agent` the project's one project manager (it must be on the team), or clears the role with
 * null. Owner only.
 */
export async function setProjectManager(projectId: number, agent: string | null, ctx: AgentCtx) {
  ownerOnly(ctx, "set a project manager");
  const project = await projectRow(projectId);
  const before = await projectManagerOf(projectId);
  if (agent === null || !agent.trim()) {
    if (!before) return { project, projectManager: null, previous: null, message: `${project.name} has no project manager.` };
    await db.update(projectAgents).set({ role: null }).where(and(eq(projectAgents.projectId, projectId), eq(projectAgents.role, PM_ROLE)));
    await log(projectId, null, `Agent ${before} is no longer project manager`, ctx.actor, before, null, "agent_role");
    return { project, projectManager: null, previous: before, message: `${before} is no longer the project manager of ${project.name}.` };
  }
  const name = await requireOnTeam(project, agentName(agent));
  if (before === name) return { project, projectManager: name, previous: name, message: `${name} already is the project manager of ${project.name}.` };
  await db.transaction(async (tx) => {
    await tx.update(projectAgents).set({ role: null }).where(and(eq(projectAgents.projectId, projectId), eq(projectAgents.role, PM_ROLE)));
    await tx.update(projectAgents).set({ role: PM_ROLE }).where(and(eq(projectAgents.projectId, projectId), eq(projectAgents.profile, name)));
  });
  await log(projectId, null, `Agent ${name} is now project manager`, ctx.actor, before, name, "agent_role");
  return {
    project,
    projectManager: name,
    previous: before,
    message: `${name} is now the project manager of ${project.name}${before ? ` (was ${before})` : ""}. It can assign tasks to this project's team through its own MCP token.`,
  };
}

/* ---------------- Task assignee ---------------- */

export type TaskAgent = { name: string; assignedAt: string; assignedBy: AgentCtx["actor"] };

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

/** The task's assignee with its current (active) or last run: for get_task_agent and the task panel. */
export async function taskAgentInfo(taskId: number): Promise<{
  task: { id: number; title: string; projectId: number | null };
  agent: TaskAgent | null;
  projectManager: string | null;
  run: RunView | null;
  runIsActive: boolean;
}> {
  const [task] = await db.select({ id: tasks.id, title: tasks.title, projectId: tasks.projectId }).from(tasks).where(eq(tasks.id, taskId));
  if (!task) throw new AgentsError(`Task not found: ${taskId}`);
  const [agent, last, pm] = await Promise.all([getTaskAgent(taskId), latestTaskRun(taskId), task.projectId ? projectManagerOf(task.projectId) : null]);
  return { task, agent, projectManager: pm, run: last ? runView(last, task.title) : null, runIsActive: !!last && ACTIVE.includes(last.status) };
}

/** Tasks assigned to an agent (optionally in one project), newest first, with their latest run state. */
export async function listAgentTasks(agent: string, f: { projectId?: number; includeDone?: boolean } = {}) {
  const name = agentName(agent);
  const conds = [eq(taskAgentAssignees.profile, name)];
  if (f.projectId) conds.push(eq(tasks.projectId, f.projectId));
  if (!f.includeDone) conds.push(notInArray(tasks.status, ["done"]));
  const rows = await db
    .select({ id: tasks.id, title: tasks.title, status: tasks.status, projectId: tasks.projectId, projectName: projects.name, dueAt: tasks.dueAt, assignedAt: taskAgentAssignees.assignedAt })
    .from(taskAgentAssignees)
    .innerJoin(tasks, eq(tasks.id, taskAgentAssignees.taskId))
    .leftJoin(projects, eq(projects.id, tasks.projectId))
    .where(and(...conds))
    .orderBy(desc(taskAgentAssignees.assignedAt))
    .limit(200);
  const ids = rows.map((r) => r.id);
  const runs = ids.length ? await db.select().from(agentRuns).where(inArray(agentRuns.taskId, ids)).orderBy(desc(agentRuns.id)) : [];
  const lastRun = new Map<number, (typeof runs)[number]>();
  for (const r of runs) if (r.taskId && !lastRun.has(r.taskId)) lastRun.set(r.taskId, r);
  return rows.map((r) => {
    const run = lastRun.get(r.id);
    return {
      ...r,
      dueAt: r.dueAt?.toISOString() ?? null,
      assignedAt: r.assignedAt.toISOString(),
      run: run ? { id: run.id, status: run.status, hermesRunId: run.hermesRunId, finishedAt: run.finishedAt?.toISOString() ?? null } : null,
    };
  });
}

/**
 * Sets (or with `agent: null` clears) the task's agent. Gate: the agent must be on the project's
 * team. Assigning starts the work (ticket dispatched at once); the same assignee again is a no-op;
 * reassigning stops the old agent's active run first; unassigning stops it. An agent caller may do
 * this only as the project's PM.
 */
export async function assignAgentToTask(taskId: number, agent: string | null, ctx: AgentCtx) {
  const [task] = await db.select({ id: tasks.id, title: tasks.title, projectId: tasks.projectId }).from(tasks).where(eq(tasks.id, taskId));
  if (!task) throw new AgentsError(`Task not found: ${taskId}`);
  if (!task.projectId) throw new AgentsError(`Task #${task.id} has no project. Agents work on project tasks; move it into a project first.`);
  const project = await projectRow(task.projectId);
  await assertMayManage(ctx, project);
  const before = await getTaskAgent(taskId);
  const base = { task, previous: before?.name ?? null, joinedTeam: false as const };

  if (agent === null || !agent.trim()) {
    if (!before) return { ...base, agent: null, run: null, stopped: 0, message: `"${task.title}" has no agent assigned.` };
    const s = await stopTaskRuns(taskId, ctx);
    await db.delete(taskAgentAssignees).where(eq(taskAgentAssignees.taskId, taskId));
    await log(project.id, task.id, `Agent ${before.name} unassigned from "${task.title}"${byWho(ctx)}`, ctx.actor, before.name, null);
    return {
      ...base,
      agent: null,
      run: null,
      stopped: s.stopped,
      message: `${before.name} is no longer assigned to "${task.title}".${s.stopped ? ` Its run was stopped.` : ""}${s.errors.length ? ` Couldn't stop: ${s.errors.join("; ")}` : ""}`,
    };
  }

  const name = await requireOnTeam(project, agentName(agent));
  if (before?.name === name) {
    const last = await latestTaskRun(taskId);
    return {
      ...base,
      agent: name,
      run: last ? runView(last, task.title) : null,
      stopped: 0,
      message: `${name} was already assigned to "${task.title}". Nothing new started.`,
    };
  }
  const s = before ? await stopTaskRuns(taskId, ctx) : { stopped: 0, errors: [] };
  const [row] = await db
    .insert(taskAgentAssignees)
    .values({ taskId, profile: name, assignedBy: ctx.actor })
    .onConflictDoUpdate({ target: taskAgentAssignees.taskId, set: { profile: name, assignedBy: ctx.actor, assignedAt: new Date() } })
    .returning();
  await log(project.id, task.id, `Agent ${name} assigned to "${task.title}"${byWho(ctx)}`, ctx.actor, before?.name ?? null, name);
  const d = await dispatchAssignment({ project, taskId, agent: name, assignedAt: row.assignedAt }, ctx);
  const stopNote = s.stopped ? ` ${before!.name}'s run was stopped first.` : "";
  return {
    ...base,
    agent: name,
    run: d.run ? runView(d.run, task.title) : null,
    stopped: s.stopped,
    message: `${name} is assigned to "${task.title}". ${d.message}${stopNote}${s.errors.length ? ` Couldn't stop: ${s.errors.join("; ")}` : ""}`,
  };
}

/* ---------------- Page data ---------------- */

/**
 * For the project page (DB only, no Hermes call): Hermes state, run counts, the team and the
 * task → agent map for board badges. null = nothing agent-related to show.
 */
export async function projectAgentsPageData(projectId: number) {
  const enabled = hermesUsable(await getHermesConfig());
  const [runs, team, assignees, pm] = await Promise.all([
    db.select({ status: agentRuns.status }).from(agentRuns).where(eq(agentRuns.projectId, projectId)),
    teamNames(projectId),
    projectAssignees(projectId),
    projectManagerOf(projectId),
  ]);
  if (!enabled && runs.length === 0 && team.length === 0 && Object.keys(assignees).length === 0) return null;
  return {
    enabled,
    active: runs.filter((r) => ACTIVE.includes(r.status)).length,
    total: runs.length,
    team,
    projectManager: pm,
    assignees,
  };
}
export type ProjectAgentsPageData = NonNullable<Awaited<ReturnType<typeof projectAgentsPageData>>>;
