// Agents service (VITA-154, dispatch v2): Houston → Hermes dispatch. UI actions, MCP tools and the
// worker all call this file. Houston is the system of record: runs go through `POST …/v1/runs`.
//
// Routing: "default" → `/v1/runs` with the default key; every other agent → `/p/<name>/v1/runs` with
// its own key (status, stop, events and resolve-unknown too). Agents come from the static registry
// (config.ts); there is no roster.
//
// Voice rule: `dispatchAgent` returns within ~2 s and never polls. A 429, 503, timeout or connection
// refused never fails the dispatch: the run stays `queued` and the worker retries with backoff, reusing
// the same Idempotency-Key so a retry can never start a second run. After the last retry it fails
// visibly (status, task activity, notification).
//
// Gate: only agents on the project's team take its tasks (gate.ts), for every caller.
import { randomUUID } from "node:crypto";
import { and, desc, eq, gte, inArray, isNotNull, isNull, lte, notInArray, or } from "drizzle-orm";
import { db } from "@/db";
import { activity, agentRuns, projects, taskAgentAssignees, tasks, type AgentRunStatus, type AgentRunTrigger } from "@/db/schema";
import { createTask, getPrefs, getTask } from "@/server/projects/service";
import { notify } from "@/server/notify";
import { agentRegistry, getHermesConfig, saveLastTest, targetFor, type HermesConfig } from "./config";
import { REGISTRY_NOTE, probeAgents, runConnectionTest, type ConnectionTest, type ProfileCheck } from "./connection";
import { AgentsError } from "./errors";
import { assertMayManage, requireOnTeam, triggeredBy, type AgentCtx } from "./gate";
import {
  HermesError,
  MSG,
  createJob,
  createRun,
  getRun,
  isTerminal,
  isValidProfileName,
  mapStatus,
  resolveUnknown,
  stopRun,
  type FetchLike,
  type HermesTarget,
} from "./hermes";

export { AgentsError };
export type AgentRunRow = typeof agentRuns.$inferSelect;

/** Injected in tests; production uses the global fetch. */
let fetchImpl: FetchLike | undefined;
export function setHermesFetch(f: FetchLike | undefined) {
  fetchImpl = f;
}
export const hermesFetch = () => fetchImpl;
/** Injected in tests so backoff doesn't actually wait. */
let sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export function setSleep(f: (ms: number) => Promise<unknown>) {
  sleep = f as typeof sleep;
}

const withFetch = <T extends HermesTarget>(t: T, timeoutMs?: number): T => ({ ...t, fetch: fetchImpl, timeoutMs: timeoutMs ?? t.timeoutMs });

const ACTIVE: AgentRunStatus[] = ["queued", "running", "stopping", "waiting", "unknown"];

async function requireConfig(): Promise<HermesConfig> {
  const c = await getHermesConfig();
  if (!c.enabled) throw new AgentsError("Hermes is switched off. Turn it on in Settings › Hermes agents.");
  return c;
}

const keyHint = (agent: string) =>
  agent === "default"
    ? "Add the default API_SERVER_KEY in Settings › Hermes agents (or HERMES_KEY_DEFAULT)."
    : `Add its key in Settings › Hermes agents (or HERMES_KEY_${agent.toUpperCase().replace(/[-.]/g, "_")}).`;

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
 * Why an agent can't take work right now: no_key (Houston holds no key), key_rejected (401),
 * not_served (404), unreachable (gateway down). parked / unverified are roster-era values that are
 * no longer produced.
 */
export type UnavailableKind = "parked" | "unverified" | "no_key" | Exclude<ProfileCheck["status"], "ok">;
export type UnavailableAgent = { name: string; description: string | null; reason: string; kind: UnavailableKind };

/**
 * The static registry ("default" + every keyed agent), each checked live with its own key:
 * `GET /health` once, then `GET …/v1/capabilities` per agent. Agents that can't take work are listed
 * separately with the reason, never as targets.
 */
export async function listAgents(): Promise<{ agents: AgentTarget[]; unavailable: UnavailableAgent[]; note: string | null }> {
  const c = await requireConfig();
  const reg = agentRegistry(c);
  const { gateway, checks } = await probeAgents({ baseUrl: c.baseUrl, apiKey: c.apiKey, profileKeys: c.profileKeys }, fetchImpl);
  const byName = new Map(checks.map((x) => [x.name, x]));
  const agents: AgentTarget[] = [];
  const unavailable: UnavailableAgent[] = [];
  for (const r of reg) {
    const label = r.description ?? (r.isDefault ? "The gateway's default agent" : null);
    if (!r.hasKey) {
      unavailable.push({ name: r.name, description: label, kind: "no_key", reason: `Houston has no key for this agent. ${keyHint(r.name)}` });
      continue;
    }
    const chk = byName.get(r.name);
    if (chk?.status === "ok") agents.push({ name: r.name, description: chk.description?.trim() || label, isDefault: r.isDefault });
    else unavailable.push({ name: r.name, description: label, kind: chk?.status ?? "unreachable", reason: chk?.reason ?? MSG.unreachable });
  }
  return { agents, unavailable, note: gateway === "down" ? `${MSG.unreachable} at ${c.baseUrl}.` : REGISTRY_NOTE };
}

/* ---------------- Run input ---------------- */

const idsLine = (p: { projectId: number; projectName: string; taskId: number; runId: number }) =>
  `Houston ids: project #${p.projectId} "${p.projectName}", task #${p.taskId}, run #${p.runId}.`;

/** Manual dispatch: the work, plus the project and the Houston ids (and how to write the result back). */
export function buildRunInput(p: {
  projectId: number;
  projectName: string;
  taskId: number;
  taskTitle: string;
  work: string;
  runId: number;
  skill?: string | null;
}): string {
  return [
    `Project: ${p.projectName}`,
    `Task: ${p.taskTitle}`,
    "",
    p.work.trim(),
    ...(p.skill ? ["", `Use the "${p.skill}" skill.`] : []),
    "",
    "---",
    idsLine(p),
    `Read context with get_project(${p.projectId}) and get_task(${p.taskId}); write the result into the task with update_task(${p.taskId}).`,
  ].join("\n");
}

type TicketTask = Awaited<ReturnType<typeof getTask>>;

/**
 * Assignment dispatch: ONLY the ticket content (project name, title, description, checklist, due,
 * milestone, links) and the Houston ids. The agent's own skills in Hermes decide what to do with it.
 */
export function buildTicketInput(
  t: Pick<TicketTask, "id" | "title" | "description" | "checklist" | "dueAt" | "dueHasTime" | "milestoneName" | "links" | "code"> & { projectId: number; projectName: string },
  runId: number,
  tz = "UTC",
): string {
  const due = t.dueAt ? formatDue(t.dueAt, t.dueHasTime, tz) : null;
  const lines = [`Project: ${t.projectName}`, `Task: ${t.title} (${t.code})`];
  if (t.milestoneName) lines.push(`Milestone: ${t.milestoneName}`);
  if (due) lines.push(`Due: ${due}`);
  if (t.description?.trim()) lines.push("", t.description.trim());
  if (t.checklist.length) lines.push("", "Checklist:", ...t.checklist.map((c) => `- [${c.done ? "x" : " "}] ${c.text}`));
  if (t.links.length) lines.push("", "Links:", ...t.links.map((l) => `- ${l.label}${l.href ? ` (${l.href})` : ""}`));
  lines.push("", "---", idsLine({ projectId: t.projectId, projectName: t.projectName, taskId: t.id, runId }));
  return lines.join("\n");
}

/** Due date in the user's time zone: "2027-01-15", or "2027-01-15 17:00 (Europe/Berlin)" with a time. */
function formatDue(at: Date, hasTime: boolean, tz: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  const day = `${parts.year}-${parts.month}-${parts.day}`;
  return hasTime ? `${day} ${parts.hour}:${parts.minute} (${tz})` : day;
}

/* ---------------- Dispatch ---------------- */

const DISPATCH_BUDGET_MS = 2000;
/** 5 s, 10 s, 20 s … capped at 5 min: about 30 minutes of retries before the run fails visibly. */
export const MAX_ATTEMPTS = 12;

/** Backoff for queued dispatches: Retry-After when given, else 5 s · 2^n, capped at 5 min. */
export function backoffSeconds(attempts: number, retryAfter?: number) {
  if (retryAfter != null && retryAfter > 0) return Math.min(retryAfter, 600);
  return Math.min(300, 5 * 2 ** Math.max(0, attempts - 1));
}

const TRANSIENT = new Set(["rate_limited", "unavailable", "timeout", "unreachable"]);

type AttemptResult = { row: AgentRunRow; message: string; replayed: boolean };

/** One dispatch attempt (or a few, within `budgetMs`, on 429/503). Never throws for Hermes errors. */
async function attemptDispatch(row: AgentRunRow, c: HermesConfig, budgetMs: number): Promise<AttemptResult> {
  const start = Date.now();
  const agent = row.profile ?? "default";
  const target = targetFor(c, row.profile);
  if (target.missingKey) {
    const error = `No key for agent "${agent}" in Houston. ${keyHint(agent)}`;
    const failed = await patchRun(row.id, { status: "failed", error, finishedAt: new Date(), nextAttemptAt: null });
    await finalizeRun(failed);
    return { row: failed, message: error, replayed: false };
  }
  let attempts = row.attempts;
  let last: HermesError | null = null;
  for (let i = 0; ; i++) {
    const left = budgetMs - (Date.now() - start);
    attempts++;
    try {
      const r = await createRun(withFetch(target, Math.max(500, Math.min(left, 8000))), { input: row.input }, row.idempotencyKey);
      const status = mapStatus(r.status);
      const updated = await patchRun(row.id, {
        hermesRunId: r.runId,
        status: status === "queued" ? "running" : status,
        attempts,
        nextAttemptAt: null,
        error: null,
        startedAt: row.startedAt ?? new Date(),
      });
      return {
        row: updated,
        replayed: r.replayed,
        message: r.replayed
          ? `Already dispatched to ${agent} (Hermes replayed run ${r.runId}; no second run).`
          : `Dispatched to ${agent} (run ${r.runId}). The result will show up on the task.`,
      };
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
    const why = e.kind === "rate_limited" ? "Waiting for a free run slot on Hermes." : e.message;
    const updated = await patchRun(row.id, { status: "queued", attempts, error: why, nextAttemptAt: new Date(Date.now() + secs * 1000) });
    const head = e.kind === "rate_limited" ? "Hermes is at its concurrent-run limit" : MSG.unreachable;
    return { row: updated, replayed: false, message: `Queued: ${head}. Houston retries automatically (next try in ${secs} s).` };
  }
  const updated = await patchRun(row.id, {
    status: "failed",
    attempts,
    error: TRANSIENT.has(e.kind) ? `Gave up after ${attempts} attempts. ${e.message}` : e.message,
    nextAttemptAt: null,
    finishedAt: new Date(),
  });
  await finalizeRun(updated);
  return { row: updated, replayed: false, message: updated.error ?? "Dispatch failed." };
}

async function patchRun(id: number, set: Partial<typeof agentRuns.$inferInsert>): Promise<AgentRunRow> {
  const [row] = await db
    .update(agentRuns)
    .set({ ...set, updatedAt: new Date() })
    .where(eq(agentRuns.id, id))
    .returning();
  return row;
}

async function logActivity(projectId: number, taskId: number | null, text: string, actor: AgentCtx["actor"], field = "agent") {
  await db.insert(activity).values({ projectId, taskId, entity: "task", field, text, actor });
}

const byWho = (ctx: AgentCtx) => (ctx.agent ? ` by agent ${ctx.agent}` : "");

export type DispatchInput = {
  /** Optional when `taskId` is given (the task's project is used). */
  projectId?: number | null;
  /** What the agent should do. Optional with `taskId`: then the task's ticket content is the brief. */
  work?: string | null;
  /** Existing task to attach the run to; without it Houston creates one in the project. */
  taskId?: number | null;
  /**
   * Which agent. `undefined` = the task's assigned agent (or the default agent when the task has
   * none); `null` / "default" = the default agent explicitly. Must be on the project's team.
   */
  profile?: string | null;
  skill?: string | null;
};

/** The task's agent assignee (task_agent_assignees), or null. */
export async function taskAssignee(taskId: number): Promise<string | null> {
  const [row] = await db.select({ profile: taskAgentAssignees.profile }).from(taskAgentAssignees).where(eq(taskAgentAssignees.taskId, taskId));
  return row?.profile ?? null;
}

async function projectRow(id: number) {
  const [p] = await db.select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.id, id));
  if (!p) throw new AgentsError(`Project not found: ${id}`);
  return p;
}

/** Creates the run row, then makes one dispatch attempt. Shared by manual and assignment dispatch. */
async function startRun(p: {
  project: { id: number; name: string };
  task: { id: number; title: string };
  agent: string;
  skill: string | null;
  trigger: AgentRunTrigger;
  idempotencyKey: string;
  input: (runId: number) => string | Promise<string>;
  ctx: AgentCtx;
  c: HermesConfig;
}): Promise<AttemptResult & { created: boolean }> {
  const uid = randomUUID();
  const inserted = await db
    .insert(agentRuns)
    .values({
      projectId: p.project.id,
      taskId: p.task.id,
      profile: p.agent === "default" ? null : p.agent,
      skill: p.skill,
      input: "",
      status: "queued",
      sessionId: `houston-p${p.project.id}-${uid.slice(0, 8)}`,
      idempotencyKey: p.idempotencyKey,
      trigger: p.trigger,
      triggeredBy: triggeredBy(p.ctx),
      createdBy: p.ctx.actor,
    })
    .onConflictDoNothing({ target: agentRuns.idempotencyKey })
    .returning();
  if (!inserted.length) {
    // Same Idempotency-Key = same dispatch (double click, retried request): never a second run.
    const [existing] = await db.select().from(agentRuns).where(eq(agentRuns.idempotencyKey, p.idempotencyKey));
    return { row: existing, created: false, replayed: true, message: `Already dispatched to ${p.agent} (run #${existing.id}).` };
  }
  const row = await patchRun(inserted[0].id, { input: await p.input(inserted[0].id) });
  const how = p.trigger === "assignment" ? "assigned and dispatched" : "dispatched";
  await logActivity(p.project.id, p.task.id, `Agent ${p.agent} ${how} on "${p.task.title}"${byWho(p.ctx)}`, p.ctx.actor);
  const res = await attemptDispatch(row, p.c, DISPATCH_BUDGET_MS);
  return { ...res, created: true };
}

export async function dispatchAgent(input: DispatchInput, ctx: AgentCtx) {
  let existing: { id: number; title: string; description: string | null; projectId: number | null } | null = null;
  if (input.taskId) {
    const [t] = await db
      .select({ id: tasks.id, title: tasks.title, description: tasks.description, projectId: tasks.projectId })
      .from(tasks)
      .where(eq(tasks.id, input.taskId));
    if (!t) throw new AgentsError(`Task not found: ${input.taskId}`);
    existing = t;
  }
  const work = input.work?.trim() || "";
  if (!work && !existing) throw new AgentsError("Say what the agent should do.");
  const assigned = input.profile === undefined && existing ? await taskAssignee(existing.id) : null;
  const wanted = (input.profile === undefined ? assigned : input.profile)?.trim() || "default";
  if (wanted !== "default" && !isValidProfileName(wanted)) throw new AgentsError(`Invalid agent name "${wanted}".`);
  const skill = input.skill?.trim() || null;

  const projectId = input.projectId ?? existing?.projectId;
  if (!projectId) throw new AgentsError(existing ? `Task #${existing.id} has no project. Move it into a project first.` : "Give a project.");
  const project = await projectRow(projectId);
  if (existing && existing.projectId !== project.id) throw new AgentsError(`Task #${existing.id} is not in project "${project.name}".`);
  // The gate, before anything is created or Hermes is asked.
  await assertMayManage(ctx, project);
  const agent = await requireOnTeam(project, wanted);
  const c = await requireConfig();
  if (targetFor(c, agent).missingKey) throw new AgentsError(`No key for agent "${agent}" in Houston. ${keyHint(agent)}`);

  let task: { id: number; title: string };
  if (existing) task = { id: existing.id, title: existing.title };
  else {
    const firstLine = work.split("\n")[0].trim();
    const title = firstLine.length > 80 ? `${firstLine.slice(0, 77)}…` : firstLine;
    const created = await createTask({ title, description: work, projectId: project.id, status: "in_progress" }, ctx);
    task = { id: created.id, title: created.title };
    // The task exists for this run: the agent running it is its assignee (no second dispatch).
    await db.insert(taskAgentAssignees).values({ taskId: task.id, profile: agent, assignedBy: ctx.actor }).onConflictDoNothing();
  }

  const res = await startRun({
    project,
    task,
    agent,
    skill,
    trigger: "manual",
    idempotencyKey: `houston-${randomUUID()}`,
    ctx,
    c,
    input: async (runId) =>
      work
        ? buildRunInput({ projectId: project.id, projectName: project.name, taskId: task.id, taskTitle: task.title, work, runId, skill })
        : buildTicketInput({ ...(await getTask(task.id)), projectId: project.id, projectName: project.name }, runId, (await getPrefs()).tz),
  });
  return {
    run: res.row,
    message: res.message,
    replayed: res.replayed,
    project,
    task,
    /** "assignee" when the agent came from the task's assignee, else "explicit" or "default". */
    agentSource: (assigned && input.profile === undefined ? "assignee" : input.profile ? "explicit" : "default") as "assignee" | "explicit" | "default",
  };
}

/**
 * Assigning starts the work: dispatches the ticket to the agent. Idempotent per assignment (the key
 * includes the assignment time, so re-saving the same assignee — which keeps that time — never
 * starts a second run). The caller has already applied the gate.
 */
export async function dispatchAssignment(
  p: { project: { id: number; name: string }; taskId: number; agent: string; assignedAt: Date },
  ctx: AgentCtx,
): Promise<{ run: AgentRunRow | null; message: string; replayed: boolean }> {
  const c = await getHermesConfig();
  if (!c.enabled) return { run: null, replayed: false, message: "Hermes is switched off, so nothing started. Turn it on in Settings › Hermes agents, then start it from the task." };
  if (targetFor(c, p.agent).missingKey) return { run: null, replayed: false, message: `Nothing started: no key for agent "${p.agent}" in Houston. ${keyHint(p.agent)}` };
  const [t, { tz }] = await Promise.all([getTask(p.taskId), getPrefs()]);
  const r = await startRun({
    project: p.project,
    task: { id: t.id, title: t.title },
    agent: p.agent,
    skill: null,
    trigger: "assignment",
    idempotencyKey: `houston-assign-${p.taskId}-${p.agent}-${p.assignedAt.getTime()}`,
    ctx,
    c,
    input: (runId) => buildTicketInput({ ...t, projectId: p.project.id, projectName: p.project.name }, runId, tz),
  });
  return { run: r.row, message: r.message, replayed: r.replayed };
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

/** How long an `unknown` run may stay unresolved (resolve-unknown keeps failing) before Houston settles it. */
export const UNKNOWN_GRACE_MS = 15 * 60_000;

/**
 * Pulls the latest state from Hermes (non-terminal runs only). `unknown` (Hermes lost the run) is
 * not terminal: Houston calls resolve-unknown at once, and settles the run as interrupted itself if
 * Hermes can't resolve it within UNKNOWN_GRACE_MS. A run is never shown as running forever.
 */
export async function refreshRun(row: AgentRunRow, c?: HermesConfig, now = new Date()): Promise<AgentRunRow> {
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
    if (e instanceof HermesError && e.kind === "not_found") {
      const lost = await patchRun(row.id, {
        status: "failed",
        error: "Hermes no longer knows this run (gateway reset, or the agent's HERMES_HOME changed).",
        finishedAt: now,
      });
      await finalizeRun(lost);
      return lost;
    }
    return row; // transient: try again next time
  }
  let status = mapStatus(info.status);
  let error = info.error;
  let unknownSince: Date | null = null;
  if (status === "unknown") {
    unknownSince = row.unknownSince ?? now;
    try {
      await resolveUnknown(t, row.hermesRunId, info.admission);
      status = "interrupted";
      error = "Hermes lost this run (the gateway restarted mid-turn). Houston resolved it as interrupted.";
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      if (now.getTime() - unknownSince.getTime() >= UNKNOWN_GRACE_MS) {
        status = "interrupted";
        error = `Hermes lost this run and resolve-unknown kept failing (${why}). Houston marked it interrupted.`;
      } else error = `Hermes lost this run; resolving it (${why}).`;
    }
  } else if (row.status === "stopping" && !isTerminal(status)) {
    // A stop that hasn't landed yet (e.g. Hermes was restarting): ask again, stay "stopping".
    await stopRun(t, row.hermesRunId).catch(() => {});
    status = "stopping";
  }
  const terminal = isTerminal(status);
  const updated = await patchRun(row.id, {
    status,
    output: info.output ?? row.output,
    error: error ?? (info.shutdownRequestedAt && !terminal ? "Hermes is shutting down; this run will likely end interrupted." : null),
    usage: info.usage ?? row.usage,
    shutdownRequestedAt: info.shutdownRequestedAt,
    unknownSince: terminal ? row.unknownSince : unknownSince,
    finishedAt: terminal ? (row.finishedAt ?? now) : null,
  });
  if (terminal) await finalizeRun(updated);
  return updated;
}

/**
 * Once per terminal run: activity entry, notification (completed / failed / interrupted; a cancel is
 * the user's own doing) and the result fallback: if the agent didn't write to the task itself during
 * the run, Houston appends the final output to the task as an activity entry. Idempotent.
 */
export async function finalizeRun(row: AgentRunRow): Promise<AgentRunRow> {
  if (!isTerminal(row.status) || (row.notifiedAt && row.resultRecordedAt)) return row;
  const agent = row.profile ?? "default";
  const [task] = row.taskId
    ? await db.select({ id: tasks.id, title: tasks.title, updatedAt: tasks.updatedAt, updatedBy: tasks.updatedBy }).from(tasks).where(eq(tasks.id, row.taskId))
    : [];
  const set: Partial<typeof agentRuns.$inferInsert> = {};
  if (!row.resultRecordedAt) {
    await logActivity(row.projectId, row.taskId, `Agent ${agent} run #${row.id} ${row.status}`, "system");
    if (task && row.status === "completed" && row.output?.trim() && !(await agentWroteToTask(row, task))) {
      const out = row.output.trim();
      await logActivity(
        row.projectId,
        task.id,
        `Result from agent ${agent} (run #${row.id}):\n${out.length > 4000 ? `${out.slice(0, 4000)}… (full output on the task's Agent work)` : out}`,
        "system",
        "agent_result",
      );
    }
    set.resultRecordedAt = new Date();
  }
  if (!row.notifiedAt) {
    if (row.status !== "cancelled") {
      const what = row.status === "completed" ? "finished" : row.status === "interrupted" ? "was interrupted" : "failed";
      const body = row.status === "completed" ? (row.output?.trim().slice(0, 600) ?? "") : (row.error ?? "");
      await notify({
        type: "message",
        title: `Agent ${agent} ${what}${task ? `: ${task.title}` : ""}`.slice(0, 120),
        body: body || undefined,
        shortText: `Agent ${agent} ${what}`,
        link: task ? `/projects/${row.projectId}?task=${task.id}` : `/projects/${row.projectId}?agents=1`,
        key: `agent_run:${row.id}:${row.status}`,
        projectId: row.projectId,
        taskId: task?.id,
      }).catch(() => null);
    }
    set.notifiedAt = new Date();
  }
  return patchRun(row.id, set);
}

/** Did the agent update the task (or its checklist) through MCP while the run was going? */
async function agentWroteToTask(row: AgentRunRow, task: { id: number; updatedAt: Date; updatedBy: string }): Promise<boolean> {
  const since = row.startedAt ?? row.createdAt;
  if (task.updatedBy === "claude_mcp" && task.updatedAt >= since) return true;
  const [hit] = await db
    .select({ id: activity.id })
    .from(activity)
    .where(
      and(
        eq(activity.taskId, task.id),
        eq(activity.actor, "claude_mcp"),
        gte(activity.createdAt, since),
        or(isNull(activity.field), notInArray(activity.field, ["agent", "agent_assignee", "agent_result", "agent_call"])),
      ),
    )
    .limit(1);
  return !!hit;
}

export async function agentStatus(ref: number | string): Promise<AgentRunRow> {
  return refreshRun(await getRunRow(ref));
}

export async function stopAgent(ref: number | string | AgentRunRow, ctx: AgentCtx): Promise<{ run: AgentRunRow; message: string }> {
  const row = typeof ref === "object" ? ref : await getRunRow(ref);
  if (ctx.agent) await assertMayManage(ctx, await projectRow(row.projectId));
  if (isTerminal(row.status)) return { run: row, message: `Run #${row.id} already ended (${row.status}).` };
  if (!row.hermesRunId) {
    const run = await finalizeRun(await patchRun(row.id, { status: "cancelled", nextAttemptAt: null, finishedAt: new Date(), error: null }));
    await logActivity(row.projectId, row.taskId, `Agent run #${row.id} cancelled before it started${byWho(ctx)}`, ctx.actor);
    return { run, message: "Cancelled before Hermes started it." };
  }
  const c = await requireConfig();
  const target = targetFor(c, row.profile);
  if (target.missingKey) throw new AgentsError(`No key for agent "${row.profile ?? "default"}" in Houston. ${keyHint(row.profile ?? "default")}`);
  let message = "Stop requested. Hermes settles the run as cancelled.";
  try {
    await stopRun(withFetch(target, 5000), row.hermesRunId);
  } catch (e) {
    if (!(e instanceof HermesError)) throw e;
    if (!TRANSIENT.has(e.kind)) throw new AgentsError(e.message);
    // Hermes is restarting: keep the stop pending, the worker sends it again.
    message = `${MSG.unreachable}: the stop is pending and Houston sends it again when Hermes is back.`;
  }
  const run = await patchRun(row.id, { status: "stopping" });
  await logActivity(row.projectId, row.taskId, `Agent run #${row.id} stop requested${byWho(ctx)}`, ctx.actor);
  return { run, message };
}

/** Stops every active run of the task (reassign / unassign). Never throws; returns what happened. */
export async function stopTaskRuns(taskId: number, ctx: AgentCtx): Promise<{ stopped: number; errors: string[] }> {
  const rows = await db.select().from(agentRuns).where(and(eq(agentRuns.taskId, taskId), inArray(agentRuns.status, ACTIVE)));
  const errors: string[] = [];
  let stopped = 0;
  for (const r of rows) {
    if (r.status === "stopping") continue;
    try {
      await stopAgent(r, { ...ctx, agent: null });
      stopped++;
    } catch (e) {
      errors.push(`run #${r.id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { stopped, errors };
}

/* ---------------- Lists for the UI and MCP ---------------- */

export async function listRuns(f: { projectId?: number; taskId?: number; active?: boolean; limit?: number }) {
  const conds = [];
  if (f.projectId) conds.push(eq(agentRuns.projectId, f.projectId));
  if (f.taskId) conds.push(eq(agentRuns.taskId, f.taskId));
  if (f.active) conds.push(inArray(agentRuns.status, ACTIVE));
  return db
    .select({ run: agentRuns, taskTitle: tasks.title })
    .from(agentRuns)
    .leftJoin(tasks, eq(agentRuns.taskId, tasks.id))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(agentRuns.createdAt), desc(agentRuns.id))
    .limit(Math.min(f.limit ?? 50, 200));
}

/** The task's newest run (active or not), or null. */
export async function latestTaskRun(taskId: number): Promise<AgentRunRow | null> {
  const [r] = await db.select().from(agentRuns).where(eq(agentRuns.taskId, taskId)).orderBy(desc(agentRuns.id)).limit(1);
  return r ?? null;
}

/** Plain JSON for the client and MCP. `work` is the brief without the Houston-ids footer. */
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
    trigger: r.trigger,
    triggeredBy: r.triggeredBy ?? r.createdBy,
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

/**
 * Retries queued dispatches whose backoff elapsed, tracks live runs to a terminal state (resolving
 * `unknown`), finalizes runs that ended without a notification, and notifies once about runs that
 * exceed the stale threshold (never auto-stopped).
 */
export async function processRuns(now = new Date()): Promise<{ dispatched: number; refreshed: number; stale: number }> {
  const c = await getHermesConfig();
  if (!c.enabled) return { dispatched: 0, refreshed: 0, stale: 0 };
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
    else if (r.row.status === "queued") break; // still capped / down: don't hammer the gateway
  }
  const live = await db
    .select()
    .from(agentRuns)
    .where(and(isNotNull(agentRuns.hermesRunId), inArray(agentRuns.status, ACTIVE)))
    .limit(50);
  for (const row of live) await refreshRun(row, c, now);

  const leftovers = await db
    .select()
    .from(agentRuns)
    .where(and(inArray(agentRuns.status, ["completed", "failed", "cancelled", "interrupted"]), or(isNull(agentRuns.notifiedAt), isNull(agentRuns.resultRecordedAt))))
    .limit(20);
  for (const row of leftovers) await finalizeRun(row);

  const staleBefore = new Date(now.getTime() - c.staleMinutes * 60_000);
  const stale = await db
    .select({ run: agentRuns, taskTitle: tasks.title })
    .from(agentRuns)
    .leftJoin(tasks, eq(agentRuns.taskId, tasks.id))
    .where(and(inArray(agentRuns.status, ["running", "waiting", "stopping"]), isNull(agentRuns.staleNotifiedAt), lte(agentRuns.startedAt, staleBefore)))
    .limit(20);
  for (const { run, taskTitle } of stale) {
    const agent = run.profile ?? "default";
    await notify({
      type: "message",
      title: `Agent ${agent} still running after ${c.staleMinutes} min${taskTitle ? `: ${taskTitle}` : ""}`.slice(0, 120),
      body: "Houston doesn't stop it. Open the task to stop it, or leave it running.",
      shortText: `Agent ${agent} still running`,
      link: run.taskId ? `/projects/${run.projectId}?task=${run.taskId}` : `/projects/${run.projectId}?agents=1`,
      key: `agent_run:${run.id}:stale`,
      projectId: run.projectId,
      taskId: run.taskId ?? undefined,
    }).catch(() => null);
    await patchRun(run.id, { staleNotifiedAt: now });
  }
  return { dispatched, refreshed: live.length, stale: stale.length };
}

/* ---------------- schedule_agent ---------------- */

export async function scheduleAgent(
  input: { projectId: number; work: string; schedule: string; name?: string; skill?: string | null; deliver?: string },
  ctx: AgentCtx,
) {
  const c = await requireConfig();
  const project = await projectRow(input.projectId);
  await assertMayManage(ctx, project);
  // Cron jobs run on the default agent: the gate applies to it like to any other.
  await requireOnTeam(project, "default");
  if (!c.apiKey) throw new AgentsError(`No key for agent "default" in Houston. ${keyHint("default")}`);
  if (!input.schedule.trim()) throw new AgentsError('Give a schedule, e.g. "every monday 9am" or "0 9 * * 1-5".');
  const { tz } = await getPrefs();
  const prompt = [
    `Project: ${project.name}`,
    "",
    input.work.trim(),
    "",
    "---",
    `Houston ids: project #${project.id} "${project.name}". Read context with get_project(${project.id}); write results with add_task / update_task in project ${project.id}.`,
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
    await logActivity(project.id, null, `Agent scheduled (${input.schedule.trim()}): ${input.work.trim().slice(0, 60)}${byWho(ctx)}`, ctx.actor);
    return { jobId: r.jobId, project };
  } catch (e) {
    if (e instanceof HermesError) throw new AgentsError(e.message);
    throw e;
  }
}

/* ---------------- Page summaries ---------------- */

/** Hermes is on and at least one agent has a key. */
export function hermesUsable(c: HermesConfig): boolean {
  return c.enabled && agentRegistry(c).some((a) => a.hasKey);
}

/** For the project page: whether Hermes is usable and how many runs are active. null = nothing to show. */
export async function projectAgentsSummary(projectId: number): Promise<{ enabled: boolean; active: number; total: number } | null> {
  const enabled = hermesUsable(await getHermesConfig());
  const rows = await db.select({ status: agentRuns.status }).from(agentRuns).where(eq(agentRuns.projectId, projectId));
  if (!enabled && rows.length === 0) return null;
  return { enabled, active: rows.filter((r) => !isTerminal(r.status)).length, total: rows.length };
}

export async function hermesEnabled(): Promise<boolean> {
  return hermesUsable(await getHermesConfig());
}
