// Agents service (VITA-154): Houston → Hermes dispatch. UI actions, MCP tools and the worker all
// call this file. Decision A: Houston is the system of record, runs go through `POST /v1/runs`.
//
// Voice rule: `dispatchAgent` returns within ~2 s. A 429 (concurrent-run cap), 503 or a timeout
// never fails the dispatch: the run stays `queued` and the worker retries it with backoff, reusing
// the same Idempotency-Key so a retry can never start a second run.
import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNotNull, isNull, lte, or } from "drizzle-orm";
import { db } from "@/db";
import { activity, agentRuns, projects, taskAgentAssignees, tasks, type AgentRunStatus } from "@/db/schema";
import { createTask, getPrefs, type Ctx } from "@/server/projects/service";
import { getHermesConfig, saveLastTest, targetFor, type HermesConfig } from "./config";
import { probeProfiles, rosterFor, runConnectionTest, type ConnectionTest, type ProfileCheck } from "./connection";
import {
  HermesError,
  createJob,
  createRun,
  getCapabilities,
  getRun,
  isTerminal,
  isValidProfileName,
  mapStatus,
  resolveUnknown,
  stopRun,
  type FetchLike,
  type HermesTarget,
} from "./hermes";

export type AgentRunRow = typeof agentRuns.$inferSelect;

export class AgentsError extends Error {}

/** Injected in tests; production uses the global fetch. */
let fetchImpl: FetchLike | undefined;
export function setHermesFetch(f: FetchLike | undefined) {
  fetchImpl = f;
}
/** Injected in tests so backoff doesn't actually wait. */
let sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export function setSleep(f: (ms: number) => Promise<unknown>) {
  sleep = f as typeof sleep;
}

const withFetch = <T extends HermesTarget>(t: T, timeoutMs?: number): T => ({ ...t, fetch: fetchImpl, timeoutMs: timeoutMs ?? t.timeoutMs });

async function requireConfig(): Promise<HermesConfig> {
  const c = await getHermesConfig();
  if (!c.enabled) throw new AgentsError("Hermes is switched off. Turn it on in Settings › Hermes agents.");
  if (!c.apiKey) throw new AgentsError("No Hermes API key yet. Add API_SERVER_KEY in Settings › Hermes agents.");
  return c;
}

/** Tests the given (or stored) values and remembers the result for the settings page. */
export async function testConnection(input?: { baseUrl?: string; apiKey?: string }): Promise<ConnectionTest> {
  const c = await getHermesConfig();
  const res = await runConnectionTest(
    { baseUrl: input?.baseUrl || c.baseUrl, apiKey: input?.apiKey || c.apiKey, profileKeys: c.profileKeys },
    fetchImpl,
  );
  // The user's labels fill in where Hermes gives no description.
  for (const p of res.profileChecks ?? []) p.description ??= c.profileDescriptions[p.name] ?? null;
  await saveLastTest(res);
  return res;
}

/* ---------------- list_agents ---------------- */

export type AgentTarget = { name: string; description: string | null; isDefault: boolean };

/**
 * Why an agent can't take work right now. Roster path: parked / unverified / no_key. No-roster path
 * (each keyed profile checked directly): key_rejected / not_served / unreachable.
 */
export type UnavailableKind = "parked" | "unverified" | "no_key" | Exclude<ProfileCheck["status"], "ok">;
export type UnavailableAgent = { name: string; description: string | null; reason: string; kind: UnavailableKind };

/**
 * Dispatch targets. With a profile roster (`features.profile_roster`): roster ∩ served ∩ (default
 * or key held by Houston). Without one (every Hermes release so far): the default agent plus each
 * profile Houston holds a key for that answers `/p/<name>/` with that key, checked live in
 * parallel. Agents that can't take work are listed separately with the reason, never as targets.
 * Descriptions come from Hermes, else from the user's label in Settings › Hermes agents.
 */
export async function listAgents(): Promise<{
  agents: AgentTarget[];
  unavailable: UnavailableAgent[];
  note: string | null;
}> {
  const c = await requireConfig();
  const t = withFetch(targetFor(c, null), 5000);
  const label = (name: string, fromHermes: string | null | undefined) => fromHermes?.trim() || c.profileDescriptions[name] || null;
  let features: Record<string, unknown> = {};
  try {
    features = (await getCapabilities(t)).features;
  } catch (e) {
    if (!(e instanceof HermesError && e.kind === "not_found")) throw e;
  }
  const r = await rosterFor(t, features, c.profileKeys);
  if (!r.roster) {
    const checks = await probeProfiles(c.baseUrl, c.profileKeys, fetchImpl);
    return {
      agents: [
        { name: "default", description: label("default", null) ?? "The gateway's default agent", isDefault: true },
        ...checks.filter((x) => x.status === "ok").map((x) => ({ name: x.name, description: label(x.name, x.description), isDefault: false })),
      ],
      unavailable: checks
        .filter((x) => x.status !== "ok")
        .map((x) => ({ name: x.name, description: label(x.name, null), kind: x.status as UnavailableKind, reason: x.reason ?? "Unavailable" })),
      note: checks.length
        ? "This gateway has no profile roster: agents are the profiles you added a key for, checked directly."
        : "This gateway has no profile roster: add a key per profile in Settings › Hermes agents to see more agents than the default.",
    };
  }
  const agents: AgentTarget[] = [];
  const unavailable: UnavailableAgent[] = [];
  for (const p of r.roster) {
    const isDefault = p.name === "default";
    const base = { name: p.name, description: label(p.name, p.description) };
    if (p.served === false) unavailable.push({ ...base, kind: "parked", reason: "Installed but not served (parked or not shared with this gateway)." });
    else if (p.served === null) unavailable.push({ ...base, kind: "unverified", reason: "Could not verify that the gateway serves it." });
    else if (!p.hasKey) unavailable.push({ ...base, kind: "no_key", reason: "Houston has no API key for this profile (Settings › Hermes agents)." });
    else agents.push({ ...base, isDefault });
  }
  return { agents, unavailable, note: r.note };
}

/* ---------------- Dispatch ---------------- */

/** The run's input text: the work, plus how to read context and write the result back (Link 2). */
export function buildRunInput(p: {
  projectId: number;
  projectName: string;
  taskId: number;
  taskTitle: string;
  work: string;
  runId: number;
}): string {
  return [
    p.work.trim(),
    "",
    "---",
    `Houston project #${p.projectId} "${p.projectName}", task #${p.taskId} "${p.taskTitle}" (Houston run #${p.runId}).`,
    `Read context with the Houston MCP tools: get_project(${p.projectId}) and get_task(${p.taskId}).`,
    `When you are done, write the result into Houston yourself: update_task(${p.taskId}) with the outcome in the description, or add_task in project ${p.projectId} for follow-ups. Houston trusts its records, not this transcript.`,
  ].join("\n");
}

const DISPATCH_BUDGET_MS = 2000;
const MAX_ATTEMPTS = 30;

/** Backoff for queued dispatches: Retry-After when given, else 5 s · 2^n, capped at 5 min. */
export function backoffSeconds(attempts: number, retryAfter?: number) {
  if (retryAfter != null && retryAfter > 0) return Math.min(retryAfter, 600);
  return Math.min(300, 5 * 2 ** Math.max(0, attempts - 1));
}

const TRANSIENT = new Set(["rate_limited", "unavailable", "timeout", "unreachable"]);

type AttemptResult = { row: AgentRunRow; message: string };

/** One dispatch attempt (or a few, within `budgetMs`, on 429/503). Never throws for Hermes errors. */
async function attemptDispatch(row: AgentRunRow, c: HermesConfig, budgetMs: number): Promise<AttemptResult> {
  const start = Date.now();
  const target = targetFor(c, row.profile);
  if (target.missingKey) {
    const error = `No API key for profile "${row.profile}". Add it in Settings › Hermes agents.`;
    return { row: await patchRun(row.id, { status: "failed", error, finishedAt: new Date(), nextAttemptAt: null }), message: error };
  }
  const instructions = row.skill ? `Load and follow the "${row.skill}" skill for this task.` : undefined;
  let attempts = row.attempts;
  let last: HermesError | null = null;
  for (let i = 0; ; i++) {
    const left = budgetMs - (Date.now() - start);
    attempts++;
    try {
      const r = await createRun(
        withFetch(target, Math.max(500, Math.min(left, 8000))),
        { input: row.input, session_id: row.sessionId, ...(instructions ? { instructions } : {}) },
        row.idempotencyKey,
      );
      const status = mapStatus(r.status);
      const updated = await patchRun(row.id, {
        hermesRunId: r.runId,
        status: status === "queued" ? "running" : status,
        attempts,
        nextAttemptAt: null,
        error: null,
        startedAt: row.startedAt ?? new Date(),
      });
      return { row: updated, message: `Dispatched to ${row.profile ?? "the default agent"}. The result will show up in Houston.` };
    } catch (e) {
      if (!(e instanceof HermesError)) throw e;
      last = e;
      const quickRetry = (e.kind === "rate_limited" || e.kind === "unavailable") && i < 2;
      const wait = i === 0 ? 300 : 800;
      if (quickRetry && budgetMs - (Date.now() - start) > wait + 500) {
        await sleep(wait);
        continue;
      }
      break;
    }
  }
  const e = last!;
  if (TRANSIENT.has(e.kind) && attempts < MAX_ATTEMPTS) {
    const secs = backoffSeconds(attempts, e.retryAfter);
    const updated = await patchRun(row.id, {
      status: "queued",
      attempts,
      error: e.kind === "rate_limited" ? "Waiting for a free run slot on Hermes." : e.message,
      nextAttemptAt: new Date(Date.now() + secs * 1000),
    });
    const why =
      e.kind === "rate_limited"
        ? "Hermes is at its concurrent-run limit"
        : e.kind === "unavailable"
          ? "Hermes is busy (draining or restarting)"
          : "Hermes didn't answer in time";
    return { row: updated, message: `Queued: ${why}. Houston retries automatically and starts it when Hermes is ready.` };
  }
  const updated = await patchRun(row.id, {
    status: "failed",
    attempts,
    error: TRANSIENT.has(e.kind) ? `Gave up after ${attempts} attempts: ${e.message}` : e.message,
    nextAttemptAt: null,
    finishedAt: new Date(),
  });
  return { row: updated, message: updated.error ?? "Dispatch failed." };
}

async function patchRun(id: number, set: Partial<typeof agentRuns.$inferInsert>): Promise<AgentRunRow> {
  const [row] = await db
    .update(agentRuns)
    .set({ ...set, updatedAt: new Date() })
    .where(eq(agentRuns.id, id))
    .returning();
  return row;
}

async function logActivity(projectId: number, taskId: number | null, text: string, actor: Ctx["actor"]) {
  await db.insert(activity).values({ projectId, taskId, entity: "task", field: "agent", text, actor });
}

export type DispatchInput = {
  /** Optional when `taskId` is given (the task's project is used). */
  projectId?: number | null;
  /** What the agent should do. Optional with `taskId`: then the task's title and description are the brief. */
  work?: string | null;
  /** Existing task to attach the run to; without it Houston creates one in the project. */
  taskId?: number | null;
  /**
   * Which agent. `undefined` = the task's assigned agent (or the default agent when the task has
   * none); `null` / "default" = the default agent explicitly.
   */
  profile?: string | null;
  skill?: string | null;
};

/** The task's agent assignee (task_agent_assignees), or null. */
export async function taskAssignee(taskId: number): Promise<string | null> {
  const [row] = await db.select({ profile: taskAgentAssignees.profile }).from(taskAgentAssignees).where(eq(taskAgentAssignees.taskId, taskId));
  return row?.profile ?? null;
}

export async function dispatchAgent(input: DispatchInput, ctx: Ctx) {
  let existing: { id: number; title: string; description: string | null; projectId: number | null } | null = null;
  if (input.taskId) {
    const [t] = await db
      .select({ id: tasks.id, title: tasks.title, description: tasks.description, projectId: tasks.projectId })
      .from(tasks)
      .where(eq(tasks.id, input.taskId));
    if (!t) throw new AgentsError(`Task not found: ${input.taskId}`);
    existing = t;
  }
  const work =
    input.work?.trim() ||
    (existing ? [`Work on this task: ${existing.title}`, existing.description?.trim()].filter(Boolean).join("\n\n") : "");
  if (!work) throw new AgentsError("Say what the agent should do.");
  const assigned = input.profile === undefined && existing ? await taskAssignee(existing.id) : null;
  const wanted = input.profile === undefined ? assigned : input.profile;
  const profile = wanted?.trim() && wanted.trim() !== "default" ? wanted.trim() : null;
  if (profile && !isValidProfileName(profile)) throw new AgentsError(`Invalid profile name "${profile}".`);
  const skill = input.skill?.trim() || null;
  const c = await requireConfig();
  // Fail closed before creating anything: a named profile needs its own key.
  if (targetFor(c, profile).missingKey)
    throw new AgentsError(`Houston has no API key for profile "${profile}". Add it in Settings › Hermes agents.`);

  const projectId = input.projectId ?? existing?.projectId;
  if (!projectId) throw new AgentsError(existing ? `Task #${existing.id} has no project. Move it into a project first.` : "Give a project.");
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
  if (!project) throw new AgentsError(`Project not found: ${projectId}`);

  let task: { id: number; title: string };
  if (existing) {
    if (existing.projectId !== project.id) throw new AgentsError(`Task #${existing.id} is not in project "${project.name}".`);
    task = { id: existing.id, title: existing.title };
  } else {
    const firstLine = work.split("\n")[0].trim();
    const title = firstLine.length > 80 ? `${firstLine.slice(0, 77)}…` : firstLine;
    const created = await createTask({ title, description: work, projectId: project.id, status: "in_progress" }, ctx);
    task = { id: created.id, title: created.title };
    // The task exists for this run: the agent running it is its assignee (board badge, later Starts).
    await db.insert(taskAgentAssignees).values({ taskId: task.id, profile: profile ?? "default", assignedBy: ctx.actor });
  }

  const uid = randomUUID();
  const [inserted] = await db
    .insert(agentRuns)
    .values({
      projectId: project.id,
      taskId: task.id,
      profile,
      skill,
      input: work,
      status: "queued",
      sessionId: `houston-p${project.id}-${uid.slice(0, 8)}`,
      idempotencyKey: `houston-${uid}`,
      createdBy: ctx.actor,
    })
    .returning();
  // The full input (with the Houston writeback instructions) needs the run id.
  const full = buildRunInput({
    projectId: project.id,
    projectName: project.name,
    taskId: task.id,
    taskTitle: task.title,
    work,
    runId: inserted.id,
  });
  const row = await patchRun(inserted.id, { input: full });
  await logActivity(project.id, task.id, `Agent ${profile ?? "default"} dispatched on "${task.title}"`, ctx.actor);
  const res = await attemptDispatch(row, c, DISPATCH_BUDGET_MS);
  return {
    run: res.row,
    message: res.message,
    project: { id: project.id, name: project.name },
    task,
    /** "assignee" when the agent came from the task's assignee, else "explicit" or "default". */
    agentSource: (assigned && input.profile === undefined ? "assignee" : profile ? "explicit" : "default") as "assignee" | "explicit" | "default",
  };
}

/* ---------------- Status, refresh, stop ---------------- */

export async function getRunRow(ref: number | string): Promise<AgentRunRow> {
  const raw = String(ref).trim().replace(/^#/, "");
  const byId = /^\d+$/.test(raw);
  const [row] = await db
    .select()
    .from(agentRuns)
    .where(byId ? or(eq(agentRuns.id, Number(raw)), eq(agentRuns.hermesRunId, raw)) : eq(agentRuns.hermesRunId, raw))
    .orderBy(desc(agentRuns.id))
    .limit(1);
  if (!row) throw new AgentsError(`Run not found: ${raw}`);
  return row;
}

/** Pulls the latest state from Hermes (non-terminal runs only). Handles `unknown` and draining. */
export async function refreshRun(row: AgentRunRow, c?: HermesConfig): Promise<AgentRunRow> {
  if (!row.hermesRunId || isTerminal(row.status)) return row;
  const cfg = c ?? (await getHermesConfig());
  if (!cfg.enabled) return row;
  const target = targetFor(cfg, row.profile);
  if (target.missingKey) return row;
  const t = withFetch(target, 5000);
  let info;
  try {
    info = await getRun(t, row.hermesRunId);
  } catch (e) {
    if (e instanceof HermesError && e.kind === "not_found")
      return patchRun(row.id, { status: "failed", error: "Hermes no longer knows this run (gateway reset or wrong profile).", finishedAt: new Date() });
    return row; // transient: try again next time
  }
  let status = mapStatus(info.status);
  let error = info.error;
  if (status === "unknown") {
    // Not terminal: later turns in this session block until acknowledged. Acknowledge when Hermes
    // gives us what resolve-unknown needs; otherwise leave it visible as "needs attention".
    if (info.admission) {
      try {
        await resolveUnknown(t, row.hermesRunId, info.admission);
        status = "interrupted";
        error = "Hermes restarted mid-turn; Houston acknowledged the run as interrupted.";
      } catch (e) {
        error = `Hermes restarted mid-turn and the run couldn't be resolved: ${e instanceof Error ? e.message : String(e)}`;
      }
    } else {
      error = "Hermes restarted mid-turn. The run's state is unknown; it needs to be resolved on the Hermes side.";
    }
  }
  const terminal = isTerminal(status);
  const updated = await patchRun(row.id, {
    status,
    output: info.output ?? row.output,
    error: error ?? (info.shutdownRequestedAt && !terminal ? "Hermes is shutting down; this run will likely end interrupted." : null),
    usage: info.usage ?? row.usage,
    shutdownRequestedAt: info.shutdownRequestedAt,
    finishedAt: terminal ? (row.finishedAt ?? new Date()) : null,
  });
  if (terminal && !isTerminal(row.status))
    await logActivity(row.projectId, row.taskId, `Agent ${row.profile ?? "default"} run #${row.id} ${status}`, "system");
  return updated;
}

export async function agentStatus(ref: number | string): Promise<AgentRunRow> {
  return refreshRun(await getRunRow(ref));
}

export async function stopAgent(ref: number | string, ctx: Ctx): Promise<{ run: AgentRunRow; message: string }> {
  const row = await getRunRow(ref);
  if (isTerminal(row.status)) return { run: row, message: `Run #${row.id} already ended (${row.status}).` };
  if (!row.hermesRunId) {
    const run = await patchRun(row.id, { status: "cancelled", nextAttemptAt: null, finishedAt: new Date(), error: null });
    await logActivity(row.projectId, row.taskId, `Agent run #${row.id} cancelled before it started`, ctx.actor);
    return { run, message: "Cancelled before Hermes started it." };
  }
  const c = await requireConfig();
  const target = targetFor(c, row.profile);
  if (target.missingKey) throw new AgentsError(`No API key for profile "${row.profile}".`);
  try {
    await stopRun(withFetch(target, 5000), row.hermesRunId);
  } catch (e) {
    if (e instanceof HermesError) throw new AgentsError(e.message);
    throw e;
  }
  const run = await patchRun(row.id, { status: "stopping" });
  await logActivity(row.projectId, row.taskId, `Agent run #${row.id} stop requested`, ctx.actor);
  return { run, message: "Stop requested. Hermes settles the run as cancelled." };
}

/* ---------------- Lists for the UI and MCP ---------------- */

export async function listRuns(f: { projectId?: number; taskId?: number; active?: boolean; limit?: number }) {
  const conds = [];
  if (f.projectId) conds.push(eq(agentRuns.projectId, f.projectId));
  if (f.taskId) conds.push(eq(agentRuns.taskId, f.taskId));
  if (f.active) conds.push(inArray(agentRuns.status, ["queued", "running", "stopping", "waiting", "unknown"]));
  return db
    .select({ run: agentRuns, taskTitle: tasks.title })
    .from(agentRuns)
    .leftJoin(tasks, eq(agentRuns.taskId, tasks.id))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(agentRuns.createdAt), desc(agentRuns.id))
    .limit(Math.min(f.limit ?? 50, 200));
}

/** Plain JSON for the client and MCP. `input` is the user's text only (not the writeback footer). */
export function runView(r: AgentRunRow, taskTitle?: string | null) {
  return {
    id: r.id,
    hermesRunId: r.hermesRunId,
    projectId: r.projectId,
    taskId: r.taskId,
    taskTitle: taskTitle ?? null,
    profile: r.profile ?? "default",
    skill: r.skill,
    status: r.status as AgentRunStatus,
    work: r.input.split("\n---\n")[0],
    output: r.output,
    error: r.error,
    usage: r.usage,
    draining: !!r.shutdownRequestedAt && !isTerminal(r.status),
    createdBy: r.createdBy,
    createdAt: r.createdAt.toISOString(),
    startedAt: r.startedAt?.toISOString() ?? null,
    finishedAt: r.finishedAt?.toISOString() ?? null,
    nextAttemptAt: r.nextAttemptAt?.toISOString() ?? null,
  };
}
export type RunView = ReturnType<typeof runView>;

/* ---------------- Worker ---------------- */

/** Retries queued dispatches whose backoff elapsed and refreshes running runs. */
export async function processRuns(now = new Date()): Promise<{ dispatched: number; refreshed: number }> {
  const c = await getHermesConfig();
  if (!c.enabled || !c.apiKey) return { dispatched: 0, refreshed: 0 };
  const due = await db
    .select()
    .from(agentRuns)
    .where(and(eq(agentRuns.status, "queued"), isNull(agentRuns.hermesRunId), lte(agentRuns.nextAttemptAt, now)))
    .orderBy(agentRuns.nextAttemptAt)
    .limit(10);
  let dispatched = 0;
  for (const row of due) {
    const r = await attemptDispatch(row, c, 8000);
    if (r.row.hermesRunId) dispatched++;
    else if (r.row.status === "queued") break; // still capped: don't hammer the gateway
  }
  const live = await db
    .select()
    .from(agentRuns)
    .where(and(isNotNull(agentRuns.hermesRunId), inArray(agentRuns.status, ["queued", "running", "stopping", "waiting", "unknown"])))
    .limit(50);
  for (const row of live) await refreshRun(row, c);
  return { dispatched, refreshed: live.length };
}

/* ---------------- schedule_agent ---------------- */

export async function scheduleAgent(
  input: { projectId: number; work: string; schedule: string; name?: string; skill?: string | null; deliver?: string },
  ctx: Ctx,
) {
  const c = await requireConfig();
  const [project] = await db.select().from(projects).where(eq(projects.id, input.projectId));
  if (!project) throw new AgentsError(`Project not found: ${input.projectId}`);
  if (!input.schedule.trim()) throw new AgentsError('Give a schedule, e.g. "every monday 9am" or "0 9 * * 1-5".');
  const { tz } = await getPrefs();
  const prompt = [
    input.work.trim(),
    "",
    "---",
    `Houston project #${project.id} "${project.name}". Read context with get_project(${project.id}).`,
    `Write results into Houston yourself (add_task / update_task in project ${project.id}); Houston trusts its records, not this transcript.`,
  ].join("\n");
  try {
    const r = await createJob(withFetch(targetFor(c, null), 5000), {
      prompt,
      schedule: input.schedule.trim(),
      name: input.name?.trim() || `houston-p${project.id}-${input.work.trim().slice(0, 30)}`,
      ...(input.skill ? { skills: [input.skill] } : {}),
      ...(input.deliver ? { deliver: input.deliver } : {}),
      timezone: tz,
    });
    await logActivity(project.id, null, `Agent scheduled (${input.schedule.trim()}): ${input.work.trim().slice(0, 60)}`, ctx.actor);
    return { jobId: r.jobId, project: { id: project.id, name: project.name } };
  } catch (e) {
    if (e instanceof HermesError) throw new AgentsError(e.message);
    throw e;
  }
}

/* ---------------- Page summaries ---------------- */

/** For the project page: whether Hermes is usable and how many runs are active. null = nothing to show. */
export async function projectAgentsSummary(projectId: number): Promise<{ enabled: boolean; active: number; total: number } | null> {
  const c = await getHermesConfig();
  const enabled = c.enabled && !!c.apiKey;
  const rows = await db.select({ status: agentRuns.status }).from(agentRuns).where(eq(agentRuns.projectId, projectId));
  if (!enabled && rows.length === 0) return null;
  return { enabled, active: rows.filter((r) => !isTerminal(r.status)).length, total: rows.length };
}

export async function hermesEnabled(): Promise<boolean> {
  const c = await getHermesConfig();
  return c.enabled && !!c.apiKey;
}
