// Agents (VITA-154): runs dispatched to Hermes. Houston is the system of record (decision A):
// a run belongs to a project and usually to a task, carries the Hermes profile that works on it,
// and its status/output render inline on the task and project pages. Hermes settings (base URL,
// API keys) live in `settings` (keys encrypted), not here.
import { sql } from "drizzle-orm";
import { index, integer, jsonb, pgTable, primaryKey, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { actorEnum, projects, tasks } from "./projects";

/**
 * queued: not yet accepted by Hermes (waiting for a free slot after a 429, or retrying after a
 * network error) · running / stopping / waiting (approval) · completed / failed / cancelled /
 * interrupted: terminal · unknown: owner restarted mid-turn, NOT terminal (needs resolve-unknown).
 */
export type AgentRunStatus =
  | "queued"
  | "running"
  | "stopping"
  | "waiting"
  | "completed"
  | "failed"
  | "cancelled"
  | "interrupted"
  | "unknown";

export type AgentRunTrigger = "manual" | "assignment";

export type AgentRunUsage = { inputTokens?: number; outputTokens?: number; totalTokens?: number };

export const agentRuns = pgTable(
  "agent_runs",
  {
    id: serial("id").primaryKey(),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    taskId: integer("task_id").references(() => tasks.id, { onDelete: "set null" }),
    /** Hermes profile (agent) that works on it; null = the default agent. */
    profile: text("profile"),
    skill: text("skill"),
    input: text("input").notNull(),
    status: text("status").$type<AgentRunStatus>().notNull().default("queued"),
    /** Hermes' run id (scoped to the profile that created it); null until Hermes accepted it. */
    hermesRunId: text("hermes_run_id"),
    /** Houston-owned id for this run's conversation (kept for the audit trail; the run body is `{input}` only). */
    sessionId: text("session_id").notNull(),
    /** Sent as `Idempotency-Key`, so retries after a 429 / timeout never start a second run. */
    idempotencyKey: text("idempotency_key").notNull(),
    output: text("output"),
    error: text("error"),
    usage: jsonb("usage").$type<AgentRunUsage>(),
    /** Gateway draining: the run will end `interrupted` (soft failure signal). */
    shutdownRequestedAt: timestamp("shutdown_requested_at", { withTimezone: true }),
    /** Dispatch attempts (429 / network) and when the worker tries the next one. */
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    createdBy: actorEnum("created_by").notNull().default("user"),
    /** Who started it, for the audit trail: "user", "claude_mcp" or "agent:<name>" (an agent's own MCP token). */
    triggeredBy: text("triggered_by"),
    /** manual: Start button / dispatch_agent · assignment: the task was assigned to the agent. */
    trigger: text("trigger").$type<AgentRunTrigger>().notNull().default("manual"),
    /** Wall-clock time Hermes reported `unknown` first; the worker resolves it (never "running" forever). */
    unknownSince: timestamp("unknown_since", { withTimezone: true }),
    /** The finished/failed notification went out (sent once). */
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    /** The "still running after N minutes" notification went out (the run is never auto-stopped). */
    staleNotifiedAt: timestamp("stale_notified_at", { withTimezone: true }),
    /** Houston checked the result landed on the task (and appended it when the agent didn't). */
    resultRecordedAt: timestamp("result_recorded_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("agent_runs_idempotency_uq").on(t.idempotencyKey),
    index("agent_runs_project_idx").on(t.projectId),
    index("agent_runs_task_idx").on(t.taskId),
    index("agent_runs_status_idx").on(t.status),
    index("agent_runs_hermes_idx").on(t.hermesRunId),
  ],
);

export type ProjectAgentRole = "project_manager";

/**
 * A project's agent team: the Hermes agents assigned to the project, like people on a team. This is
 * the gate: only team members take tasks in the project. `profile` is the agent name ("default" for
 * the gateway's default agent). `role` = "project_manager" for at most one member per project.
 * Whether the agent is live right now is not stored: it comes from Hermes (per-agent check).
 */
export const projectAgents = pgTable(
  "project_agents",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    profile: text("profile").notNull(),
    role: text("role").$type<ProjectAgentRole>(),
    addedBy: actorEnum("added_by").notNull().default("user"),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.profile] }),
    uniqueIndex("project_agents_one_pm_uq").on(t.projectId).where(sql`${t.role} = 'project_manager'`),
  ],
);

/**
 * The agent assigned to a task (at most one, like an assignee). Assigning starts the work: Houston
 * dispatches the ticket to the agent at once (once per assignment; re-saving the same agent doesn't).
 */
export const taskAgentAssignees = pgTable(
  "task_agent_assignees",
  {
    taskId: integer("task_id")
      .primaryKey()
      .references(() => tasks.id, { onDelete: "cascade" }),
    profile: text("profile").notNull(),
    assignedBy: actorEnum("assigned_by").notNull().default("user"),
    assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("task_agent_assignees_profile_idx").on(t.profile)],
);

/**
 * Houston MCP tokens of individual agents (caller identity). A request with one of these tokens is
 * "agent X": its tools are scoped to the projects whose team includes X (PM powers only where X is the
 * project manager) and its writes are recorded as X. Stored as sha256, shown once.
 */
export const agentMcpTokens = pgTable("agent_mcp_tokens", {
  profile: text("profile").primaryKey(),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
});
