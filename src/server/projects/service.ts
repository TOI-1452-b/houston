// Projects & tasks service layer (VITA-97). The UI (server actions) and the MCP tools both call
// these functions, so every write sets timestamps here and lands in `activity`.
import { and, asc, desc, eq, gte, ilike, inArray, isNotNull, isNull, lt, ne, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { activity, milestones, projects, taskChecklistItems, tasks, items, books, mailMessages, calendarEvents } from "@/db/schema";
import { getSetting } from "@/lib/settings";
import {
  ACTOR_LABEL,
  DEFAULT_TZ,
  MILESTONE_STATE_LABEL,
  PROJECT_STATUS_LABEL,
  STATUS_LABEL,
  autoStatus,
  behindDays,
  dayInTz,
  dayRange,
  fmtDay,
  milestoneLateDays,
  milestoneState,
  nextMilestone,
  parseCode,
  parseDay,
  parseDue,
  projectProgress,
  reorder,
  statusTimestamps,
  weekRange,
  weeklyDonePct,
  type Actor,
  type DateFormat,
  type MilestoneState,
  type Priority,
  type ProjectStatus,
  type TaskStatus,
} from "./rules";

export type Ctx = { actor: Actor };
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Exec = typeof db | Tx;

export type ProjectRow = typeof projects.$inferSelect;
export type MilestoneRow = typeof milestones.$inferSelect;
export type TaskRow = typeof tasks.$inferSelect;
export type ChecklistRow = typeof taskChecklistItems.$inferSelect;

/* ---------------- settings ---------------- */

export async function getPrefs(): Promise<{ tz: string; dateFormat: DateFormat }> {
  const [tz, dateFormat] = await Promise.all([
    getSetting<string>("profile.timezone", DEFAULT_TZ),
    getSetting<DateFormat>("profile.dateFormat", "DD.MM.YYYY"),
  ]);
  return { tz: tz || DEFAULT_TZ, dateFormat: dateFormat || "DD.MM.YYYY" };
}

export class NotFoundError extends Error {}

/* ---------------- activity ---------------- */

type ActivityInput = {
  projectId: number | null;
  taskId?: number | null;
  milestoneId?: number | null;
  entity: "project" | "task" | "milestone" | "checklist";
  field?: string | null;
  oldValue?: string | null;
  newValue?: string | null;
  text: string;
};

async function log(ex: Exec, ctx: Ctx, a: ActivityInput) {
  await ex.insert(activity).values({ ...a, actor: ctx.actor, createdAt: new Date() });
}

/* ---------------- resolvers (ids or names) ---------------- */

export async function resolveProjectId(ref: number | string, ex: Exec = db): Promise<number> {
  const n = typeof ref === "number" ? ref : /^\d+$/.test(ref.trim()) ? Number(ref) : null;
  if (n != null) {
    const [p] = await ex.select({ id: projects.id }).from(projects).where(eq(projects.id, n));
    if (p) return p.id;
  }
  if (typeof ref === "string") {
    const name = ref.trim();
    const exact = await ex.select({ id: projects.id }).from(projects).where(ilike(projects.name, name));
    if (exact.length === 1) return exact[0].id;
    const fuzzy = await ex
      .select({ id: projects.id, name: projects.name })
      .from(projects)
      .where(ilike(projects.name, `%${escapeLike(name)}%`));
    if (fuzzy.length === 1) return fuzzy[0].id;
    if (fuzzy.length > 1) throw new Error(`"${ref}" matches several projects: ${fuzzy.map((f) => f.name).join(", ")}`);
  }
  throw new NotFoundError(`Project not found: ${ref}`);
}

export async function resolveTaskId(ref: number | string, ex: Exec = db): Promise<number> {
  const n = parseCode(ref, "TASK");
  if (n != null) {
    const [t] = await ex.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, n));
    if (t) return t.id;
  }
  if (typeof ref === "string" && n == null) {
    const found = await ex
      .select({ id: tasks.id, title: tasks.title })
      .from(tasks)
      .where(ilike(tasks.title, `%${escapeLike(ref.trim())}%`))
      .limit(5);
    if (found.length === 1) return found[0].id;
    if (found.length > 1) throw new Error(`"${ref}" matches several tasks: ${found.map((f) => `TASK-${f.id} ${f.title}`).join(", ")}`);
  }
  throw new NotFoundError(`Task not found: ${ref}`);
}

export async function resolveMilestoneId(ref: number | string, projectId?: number | null, ex: Exec = db): Promise<number> {
  const n = parseCode(ref, "MS");
  if (n != null) {
    const [m] = await ex.select({ id: milestones.id }).from(milestones).where(eq(milestones.id, n));
    if (m) return m.id;
  }
  if (typeof ref === "string" && n == null) {
    const conds = [ilike(milestones.name, `%${escapeLike(ref.trim())}%`)];
    if (projectId) conds.push(eq(milestones.projectId, projectId));
    const found = await ex.select({ id: milestones.id, name: milestones.name }).from(milestones).where(and(...conds)).limit(5);
    if (found.length === 1) return found[0].id;
    if (found.length > 1) throw new Error(`"${ref}" matches several milestones: ${found.map((f) => f.name).join(", ")}`);
  }
  throw new NotFoundError(`Milestone not found: ${ref}`);
}

function escapeLike(s: string) {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/* ---------------- projects ---------------- */

export type ProjectInput = {
  name?: string;
  description?: string | null;
  /** "auto" hands the status back to the at-risk rule. */
  status?: ProjectStatus | "auto";
  /** Manual progress override 0..100, null = computed from milestones. */
  progress?: number | null;
};

export async function createProject(input: ProjectInput & { name: string }, ctx: Ctx) {
  const name = input.name.trim();
  if (!name) throw new Error("Project name is required.");
  return db.transaction(async (tx) => {
    const now = new Date();
    const [{ max }] = await tx.select({ max: sql<number>`coalesce(max(${projects.sort}), -1)` }).from(projects);
    const manual = input.status != null && input.status !== "auto";
    const [p] = await tx
      .insert(projects)
      .values({
        name,
        description: input.description ?? null,
        status: manual ? (input.status as ProjectStatus) : "planning",
        statusManual: manual,
        progress: input.progress ?? null,
        sort: Number(max) + 1,
        createdAt: now,
        createdBy: ctx.actor,
        updatedAt: now,
        updatedBy: ctx.actor,
      })
      .returning();
    await log(tx, ctx, { projectId: p.id, entity: "project", text: `Project "${p.name}" created` });
    return p;
  });
}

export async function updateProject(id: number, patch: ProjectInput, ctx: Ctx) {
  const res = await db.transaction(async (tx) => {
    const [cur] = await tx.select().from(projects).where(eq(projects.id, id));
    if (!cur) throw new NotFoundError(`Project not found: ${id}`);
    const set: Partial<typeof projects.$inferInsert> = {};
    const changes: string[] = [];
    let statusChange: [string, string] | null = null;
    if (patch.name != null && patch.name.trim() && patch.name.trim() !== cur.name) {
      set.name = patch.name.trim();
      changes.push(`name "${cur.name}" → "${set.name}"`);
    }
    if (patch.description !== undefined && (patch.description ?? null) !== cur.description) {
      set.description = patch.description ?? null;
      changes.push("description");
    }
    if (patch.status === "auto") {
      if (cur.statusManual) {
        set.statusManual = false;
        changes.push("status → automatic");
      }
    } else if (patch.status && (patch.status !== cur.status || !cur.statusManual)) {
      set.status = patch.status;
      set.statusManual = true;
      set.statusBeforeRisk = null;
      if (patch.status !== cur.status) {
        statusChange = [PROJECT_STATUS_LABEL[cur.status], PROJECT_STATUS_LABEL[patch.status]];
        changes.push(`status ${statusChange[0]} → ${statusChange[1]}`);
      } else changes.push("status set manually");
    }
    if (patch.progress !== undefined) {
      const v = patch.progress == null ? null : Math.max(0, Math.min(100, Math.round(patch.progress)));
      if (v !== cur.progress) {
        set.progress = v;
        changes.push(v == null ? "progress → from milestones" : `progress ${cur.progress ?? "auto"} → ${v}%`);
      }
    }
    if (!changes.length) return cur;
    set.updatedAt = new Date();
    set.updatedBy = ctx.actor;
    const [p] = await tx.update(projects).set(set).where(eq(projects.id, id)).returning();
    await log(tx, ctx, {
      projectId: id,
      entity: "project",
      field: statusChange ? "status" : null,
      oldValue: statusChange?.[0] ?? null,
      newValue: statusChange?.[1] ?? null,
      text: `Project "${p.name}" updated: ${changes.join("; ")}`,
    });
    return p;
  });
  await refreshProjectStatus(id);
  return res;
}

export async function archiveProject(id: number, archived: boolean, ctx: Ctx) {
  return db.transaction(async (tx) => {
    const [cur] = await tx.select().from(projects).where(eq(projects.id, id));
    if (!cur) throw new NotFoundError(`Project not found: ${id}`);
    const now = new Date();
    const [p] = await tx
      .update(projects)
      .set({ archivedAt: archived ? now : null, updatedAt: now, updatedBy: ctx.actor })
      .where(eq(projects.id, id))
      .returning();
    await log(tx, ctx, { projectId: id, entity: "project", text: `Project "${p.name}" ${archived ? "archived" : "restored"}` });
    return p;
  });
}

/**
 * Deletes a project with its milestones, tasks and activity. One global activity line
 * (no project id, so it survives the cascade) records who deleted it.
 */
export async function deleteProject(id: number, ctx: Ctx = { actor: "user" }) {
  return db.transaction(async (tx) => {
    const [cur] = await tx.select().from(projects).where(eq(projects.id, id));
    if (!cur) throw new NotFoundError(`Project not found: ${id}`);
    await tx.delete(tasks).where(eq(tasks.projectId, id));
    await tx.delete(projects).where(eq(projects.id, id));
    await log(tx, ctx, { projectId: null, entity: "project", text: `Project "${cur.name}" deleted` });
    return { id, name: cur.name };
  });
}

/**
 * At-risk rule (VITA-97): status switches to at_risk while the project is behind plan,
 * unless set manually; restores the previous status when back on plan. Logs as System.
 */
export async function refreshProjectStatus(id: number, now = new Date()) {
  const { tz } = await getPrefs();
  const today = dayInTz(now, tz);
  const [p] = await db.select().from(projects).where(eq(projects.id, id));
  if (!p) return null;
  const ms = await db.select().from(milestones).where(eq(milestones.projectId, id));
  const decision = autoStatus({ ...p, behind: behindDays(ms, today) });
  if (!decision) return null;
  await db.transaction(async (tx) => {
    await tx
      .update(projects)
      .set({ status: decision.status, statusBeforeRisk: decision.statusBeforeRisk })
      .where(eq(projects.id, id));
    await log(tx, { actor: "system" }, {
      projectId: id,
      entity: "project",
      field: "status",
      oldValue: PROJECT_STATUS_LABEL[p.status],
      newValue: PROJECT_STATUS_LABEL[decision.status],
      text: `Status changed to ${PROJECT_STATUS_LABEL[decision.status]}`,
    });
  });
  return decision.status;
}

export async function refreshAllProjectStatuses(now = new Date()) {
  const ps = await db.select({ id: projects.id }).from(projects).where(isNull(projects.archivedAt));
  for (const p of ps) await refreshProjectStatus(p.id, now);
}

/* ---------------- project read models ---------------- */

export type ProjectSummary = {
  id: number;
  name: string;
  description: string | null;
  status: ProjectStatus;
  statusLabel: string;
  statusManual: boolean;
  archived: boolean;
  progress: number | null;
  progressManual: boolean;
  behindDays: number;
  nextMilestone: { id: number; name: string; targetDate: string | null } | null;
  openTasks: number;
  dueDate: string | null;
  link: string;
};

function summarize(p: ProjectRow, ms: MilestoneRow[], open: number, today: string): ProjectSummary {
  const next = nextMilestone(ms);
  const targets = ms.map((m) => m.targetDate).filter(Boolean) as string[];
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    status: p.status,
    statusLabel: PROJECT_STATUS_LABEL[p.status],
    statusManual: p.statusManual,
    archived: !!p.archivedAt,
    progress: projectProgress(ms, p.progress),
    progressManual: p.progress != null,
    behindDays: behindDays(ms, today),
    nextMilestone: next ? { id: next.id, name: next.name, targetDate: next.targetDate } : null,
    openTasks: open,
    dueDate: targets.length ? targets.sort().at(-1)! : null,
    link: `/projects/${p.id}`,
  };
}

/** Project table: at-risk projects first, then by sort order. */
export async function listProjects(opts: { includeArchived?: boolean } = {}, now = new Date()): Promise<ProjectSummary[]> {
  const { tz } = await getPrefs();
  const today = dayInTz(now, tz);
  const ps = await db
    .select()
    .from(projects)
    .where(opts.includeArchived ? undefined : isNull(projects.archivedAt))
    .orderBy(asc(projects.sort), asc(projects.id));
  if (!ps.length) return [];
  const ids = ps.map((p) => p.id);
  const [ms, open] = await Promise.all([
    db.select().from(milestones).where(inArray(milestones.projectId, ids)),
    db
      .select({ projectId: tasks.projectId, n: sql<number>`count(*)::int` })
      .from(tasks)
      .where(and(inArray(tasks.projectId, ids), ne(tasks.status, "done")))
      .groupBy(tasks.projectId),
  ]);
  const out = ps.map((p) =>
    summarize(
      p,
      ms.filter((m) => m.projectId === p.id),
      open.find((o) => o.projectId === p.id)?.n ?? 0,
      today,
    ),
  );
  const rank = (s: ProjectSummary) => (s.archived ? 3 : s.status === "at_risk" ? 0 : s.status === "done" ? 2 : 1);
  return out.sort((a, b) => rank(a) - rank(b));
}

export type MilestoneView = MilestoneRow & {
  code: string;
  state: MilestoneState;
  stateLabel: string;
  lateDays: number;
  tasksTotal: number;
  tasksDone: number;
};

export type TaskView = TaskRow & {
  code: string;
  checklistTotal: number;
  checklistDone: number;
  milestoneName: string | null;
  projectName: string | null;
};

export async function getProject(id: number, opts: { activityLimit?: number } = {}, now = new Date()) {
  const { tz } = await getPrefs();
  const today = dayInTz(now, tz);
  const [p] = await db.select().from(projects).where(eq(projects.id, id));
  if (!p) throw new NotFoundError(`Project not found: ${id}`);
  const [ms, ts, act, actCount] = await Promise.all([
    db.select().from(milestones).where(eq(milestones.projectId, id)).orderBy(asc(milestones.position), asc(milestones.targetDate), asc(milestones.id)),
    db.select().from(tasks).where(eq(tasks.projectId, id)).orderBy(asc(tasks.position), asc(tasks.id)),
    db
      .select()
      .from(activity)
      .where(eq(activity.projectId, id))
      .orderBy(desc(activity.createdAt), desc(activity.id))
      .limit(opts.activityLimit ?? 20),
    db.select({ n: sql<number>`count(*)::int` }).from(activity).where(eq(activity.projectId, id)),
  ]);
  const cl = ts.length
    ? await db
        .select({
          taskId: taskChecklistItems.taskId,
          total: sql<number>`count(*)::int`,
          done: sql<number>`count(*) filter (where ${taskChecklistItems.done})::int`,
        })
        .from(taskChecklistItems)
        .where(inArray(taskChecklistItems.taskId, ts.map((t) => t.id)))
        .groupBy(taskChecklistItems.taskId)
    : [];
  const open = ts.filter((t) => t.status !== "done").length;
  const summary = summarize(p, ms, open, today);
  const msName = new Map(ms.map((m) => [m.id, m.name]));
  const taskViews: TaskView[] = ts.map((t) => {
    const c = cl.find((x) => x.taskId === t.id);
    return {
      ...t,
      code: `TASK-${String(t.id).padStart(2, "0")}`,
      checklistTotal: c?.total ?? 0,
      checklistDone: c?.done ?? 0,
      milestoneName: t.milestoneId ? (msName.get(t.milestoneId) ?? null) : null,
      projectName: p.name,
    };
  });
  const msViews: MilestoneView[] = ms.map((m) => {
    const state = milestoneState(m, today);
    const mine = ts.filter((t) => t.milestoneId === m.id);
    return {
      ...m,
      code: `MS-${m.id}`,
      state,
      stateLabel: MILESTONE_STATE_LABEL[state],
      lateDays: milestoneLateDays(m, today),
      tasksTotal: mine.length,
      tasksDone: mine.filter((t) => t.status === "done").length,
    };
  });
  const dueToday = ts.filter((t) => t.status !== "done" && t.dueAt && dayInTz(t.dueAt, tz) <= today).length;
  return {
    project: p,
    summary,
    kpis: { progress: summary.progress, open, behindDays: summary.behindDays, due: summary.dueDate, dueToday },
    milestones: msViews,
    tasks: taskViews,
    activity: act.map((a) => ({ ...a, actorLabel: ACTOR_LABEL[a.actor] })),
    activityCount: actCount[0]?.n ?? 0,
  };
}

/* ---------------- milestones ---------------- */

export type MilestoneInput = {
  name?: string;
  description?: string | null;
  startDate?: string | null;
  targetDate?: string | null;
  /** Instant; null clears. Editable even though "done" sets it automatically. */
  completedAt?: Date | string | null;
  reminder?: Date | string | null;
};

function toDate(v: Date | string | null | undefined, tz: string): Date | null {
  if (v == null || v === "") return null;
  if (v instanceof Date) return v;
  return parseDue(v, tz).dueAt;
}

export async function createMilestone(projectId: number, input: MilestoneInput & { name: string }, ctx: Ctx) {
  const { tz } = await getPrefs();
  const name = input.name.trim();
  if (!name) throw new Error("Milestone name is required.");
  const m = await db.transaction(async (tx) => {
    const [p] = await tx.select().from(projects).where(eq(projects.id, projectId));
    if (!p) throw new NotFoundError(`Project not found: ${projectId}`);
    const now = new Date();
    const [{ max }] = await tx
      .select({ max: sql<number>`coalesce(max(${milestones.position}), -1)` })
      .from(milestones)
      .where(eq(milestones.projectId, projectId));
    const [m] = await tx
      .insert(milestones)
      .values({
        projectId,
        name,
        description: input.description ?? null,
        startDate: parseDay(input.startDate, tz),
        targetDate: parseDay(input.targetDate, tz),
        completedAt: toDate(input.completedAt, tz),
        reminder: toDate(input.reminder, tz),
        position: Number(max) + 1,
        createdAt: now,
        createdBy: ctx.actor,
        updatedAt: now,
        updatedBy: ctx.actor,
      })
      .returning();
    await log(tx, ctx, { projectId, milestoneId: m.id, entity: "milestone", text: `Milestone "${m.name}" added` });
    return m;
  });
  await refreshProjectStatus(projectId);
  return m;
}

export async function updateMilestone(id: number, patch: MilestoneInput, ctx: Ctx) {
  const { tz, dateFormat } = await getPrefs();
  const m = await db.transaction(async (tx) => {
    const [cur] = await tx.select().from(milestones).where(eq(milestones.id, id));
    if (!cur) throw new NotFoundError(`Milestone not found: ${id}`);
    const set: Partial<typeof milestones.$inferInsert> = {};
    const changes: string[] = [];
    let primary: { field: string; old: string | null; new: string | null } | null = null;
    const dateChange = (field: "startDate" | "targetDate", label: string, v: string | null | undefined) => {
      if (v === undefined) return;
      const next = parseDay(v, tz);
      if (next === cur[field]) return;
      set[field] = next;
      changes.push(`${label} ${fmtDay(cur[field], dateFormat) || "—"} → ${fmtDay(next, dateFormat) || "—"}`);
      primary ??= { field: label, old: cur[field], new: next };
    };
    if (patch.name != null && patch.name.trim() && patch.name.trim() !== cur.name) {
      set.name = patch.name.trim();
      changes.push(`name → "${set.name}"`);
    }
    if (patch.description !== undefined && (patch.description ?? null) !== cur.description) {
      set.description = patch.description ?? null;
      changes.push("description");
    }
    dateChange("startDate", "start date", patch.startDate);
    dateChange("targetDate", "target date", patch.targetDate);
    if (patch.completedAt !== undefined) {
      const next = toDate(patch.completedAt, tz);
      if ((next?.getTime() ?? null) !== (cur.completedAt?.getTime() ?? null)) {
        set.completedAt = next;
        const o = cur.completedAt ? fmtDay(dayInTz(cur.completedAt, tz), dateFormat) : "—";
        const n = next ? fmtDay(dayInTz(next, tz), dateFormat) : "—";
        changes.push(`completed ${o} → ${n}`);
        primary ??= { field: "completed", old: cur.completedAt?.toISOString() ?? null, new: next?.toISOString() ?? null };
      }
    }
    if (patch.reminder !== undefined) {
      const next = toDate(patch.reminder, tz);
      if ((next?.getTime() ?? null) !== (cur.reminder?.getTime() ?? null)) {
        set.reminder = next;
        changes.push(next ? "reminder set" : "reminder cleared");
      }
    }
    if (!changes.length) return cur;
    set.updatedAt = new Date();
    set.updatedBy = ctx.actor;
    const [m] = await tx.update(milestones).set(set).where(eq(milestones.id, id)).returning();
    const p = primary as { field: string; old: string | null; new: string | null } | null;
    const doneNow = set.completedAt !== undefined && !!set.completedAt && !cur.completedAt;
    const reopened = set.completedAt === null && !!cur.completedAt;
    await log(tx, ctx, {
      projectId: m.projectId,
      milestoneId: id,
      entity: "milestone",
      field: p?.field ?? null,
      oldValue: p?.old ?? null,
      newValue: p?.new ?? null,
      text: doneNow && changes.length === 1
        ? `Milestone "${m.name}" completed`
        : reopened && changes.length === 1
          ? `Milestone "${m.name}" reopened`
          : `Milestone "${m.name}" updated: ${changes.join("; ")}`,
    });
    return m;
  });
  await refreshProjectStatus(m.projectId);
  return m;
}

export async function completeMilestone(id: number, done: boolean, ctx: Ctx) {
  const [cur] = await db.select().from(milestones).where(eq(milestones.id, id));
  if (!cur) throw new NotFoundError(`Milestone not found: ${id}`);
  if (done === !!cur.completedAt) return cur;
  return updateMilestone(id, { completedAt: done ? new Date() : null }, ctx);
}

/**
 * Sets a milestone's status from the panel. "late" is computed and can't be set.
 * planned/in progress clear the completed date; in progress also sets the start date to today if it lies in the future.
 * Dates the user entered are never erased: "planned" on a milestone whose start has passed only reopens it
 * (its state then follows the dates, see `milestoneState`).
 */
export async function setMilestoneStatus(id: number, status: "planned" | "in_progress" | "done", ctx: Ctx) {
  const { tz } = await getPrefs();
  const today = dayInTz(new Date(), tz);
  const [cur] = await db.select().from(milestones).where(eq(milestones.id, id));
  if (!cur) throw new NotFoundError(`Milestone not found: ${id}`);
  if (status === "done") return completeMilestone(id, true, ctx);
  const patch: MilestoneInput = {};
  if (cur.completedAt) patch.completedAt = null;
  if (status === "in_progress" && (!cur.startDate || cur.startDate > today)) patch.startDate = today;
  if (!Object.keys(patch).length) return cur;
  return updateMilestone(id, patch, ctx);
}

export async function deleteMilestone(id: number, ctx: Ctx) {
  const m = await db.transaction(async (tx) => {
    const [cur] = await tx.select().from(milestones).where(eq(milestones.id, id));
    if (!cur) throw new NotFoundError(`Milestone not found: ${id}`);
    await tx.delete(milestones).where(eq(milestones.id, id));
    await log(tx, ctx, { projectId: cur.projectId, entity: "milestone", text: `Milestone "${cur.name}" deleted` });
    return cur;
  });
  await refreshProjectStatus(m.projectId);
  return m;
}

/* ---------------- tasks ---------------- */

export type TaskInput = {
  title?: string;
  description?: string | null;
  projectId?: number | null;
  milestoneId?: number | null;
  status?: TaskStatus;
  priority?: Priority;
  startDate?: string | null;
  /** "YYYY-MM-DD" or "YYYY-MM-DD HH:MM" in the user's time zone, ISO instant, "today", "tomorrow". null clears. */
  due?: string | null;
  /** Editable completed time (only kept while the task is Done). */
  completedAt?: Date | string | null;
  estimateMinutes?: number | null;
  reminder?: Date | string | null;
};

export async function createTask(input: TaskInput & { title: string }, ctx: Ctx) {
  const { tz } = await getPrefs();
  const title = input.title.trim();
  if (!title) throw new Error("Task title is required.");
  const status = input.status ?? "todo";
  const due = parseDue(input.due, tz);
  return db.transaction(async (tx) => {
    const projectId = input.projectId ?? null;
    let project: ProjectRow | undefined;
    if (projectId) {
      [project] = await tx.select().from(projects).where(eq(projects.id, projectId));
      if (!project) throw new NotFoundError(`Project not found: ${projectId}`);
    }
    if (input.milestoneId) await assertMilestoneInProject(tx, input.milestoneId, projectId);
    const now = new Date();
    const [{ max }] = await tx
      .select({ max: sql<number>`coalesce(max(${tasks.position}), -1)` })
      .from(tasks)
      .where(and(projectCond(projectId), eq(tasks.status, status)));
    const ts = statusTimestamps(null, status, { startedAt: null, completedAt: null }, now);
    const [t] = await tx
      .insert(tasks)
      .values({
        title,
        description: input.description ?? null,
        projectId,
        milestoneId: input.milestoneId ?? null,
        status,
        priority: input.priority ?? "medium",
        position: Number(max) + 1,
        startDate: parseDay(input.startDate, tz),
        dueAt: due.dueAt,
        dueHasTime: due.dueHasTime,
        startedAt: ts.startedAt,
        completedAt: ts.completedAt,
        estimateMinutes: input.estimateMinutes ?? null,
        reminder: toDate(input.reminder, tz),
        source: ctx.actor === "claude_mcp" ? "mcp" : "ui",
        createdAt: now,
        createdBy: ctx.actor,
        updatedAt: now,
        updatedBy: ctx.actor,
      })
      .returning();
    await log(tx, ctx, { projectId, taskId: t.id, entity: "task", text: `Task "${t.title}" created` });
    return t;
  });
}

function projectCond(projectId: number | null): SQL {
  return projectId == null ? isNull(tasks.projectId) : eq(tasks.projectId, projectId);
}

async function assertMilestoneInProject(ex: Exec, milestoneId: number, projectId: number | null) {
  const [m] = await ex.select().from(milestones).where(eq(milestones.id, milestoneId));
  if (!m) throw new NotFoundError(`Milestone not found: ${milestoneId}`);
  if (m.projectId !== projectId) throw new Error(`Milestone "${m.name}" belongs to another project.`);
}

function dueText(at: Date | null, hasTime: boolean, tz: string, fmt: DateFormat) {
  if (!at) return "—";
  const d = fmtDay(dayInTz(at, tz), fmt);
  return hasTime
    ? `${d} ${new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at)}`
    : d;
}

export async function updateTask(id: number, patch: TaskInput, ctx: Ctx) {
  const { tz, dateFormat } = await getPrefs();
  return db.transaction(async (tx) => {
    const [cur] = await tx.select().from(tasks).where(eq(tasks.id, id));
    if (!cur) throw new NotFoundError(`Task not found: ${id}`);
    const now = new Date();
    const set: Partial<typeof tasks.$inferInsert> = {};
    const changes: string[] = [];
    let primary: { field: string; old: string | null; new: string | null } | null = null;
    const note = (field: string, o: string | null, n: string | null) => (primary ??= { field, old: o, new: n });

    if (patch.title != null && patch.title.trim() && patch.title.trim() !== cur.title) {
      set.title = patch.title.trim();
      changes.push(`title → "${set.title}"`);
    }
    if (patch.description !== undefined && (patch.description ?? null) !== cur.description) {
      set.description = patch.description ?? null;
      changes.push("description");
    }
    if (patch.priority && patch.priority !== cur.priority) {
      set.priority = patch.priority;
      changes.push(`priority ${cur.priority} → ${patch.priority}`);
    }
    const projectId = patch.projectId !== undefined ? patch.projectId : cur.projectId;
    if (patch.projectId !== undefined && patch.projectId !== cur.projectId) {
      set.projectId = patch.projectId;
      if (patch.milestoneId === undefined) set.milestoneId = null;
      changes.push("project");
    }
    if (patch.milestoneId !== undefined && patch.milestoneId !== cur.milestoneId) {
      if (patch.milestoneId) await assertMilestoneInProject(tx, patch.milestoneId, projectId ?? null);
      set.milestoneId = patch.milestoneId;
      changes.push("milestone");
    }
    if (patch.startDate !== undefined) {
      const next = parseDay(patch.startDate, tz);
      if (next !== cur.startDate) {
        set.startDate = next;
        changes.push(`start date ${fmtDay(cur.startDate, dateFormat) || "—"} → ${fmtDay(next, dateFormat) || "—"}`);
        note("start date", cur.startDate, next);
      }
    }
    if (patch.due !== undefined) {
      const d = parseDue(patch.due, tz);
      if ((d.dueAt?.getTime() ?? null) !== (cur.dueAt?.getTime() ?? null) || d.dueHasTime !== cur.dueHasTime) {
        set.dueAt = d.dueAt;
        set.dueHasTime = d.dueHasTime;
        changes.push(`due date ${dueText(cur.dueAt, cur.dueHasTime, tz, dateFormat)} → ${dueText(d.dueAt, d.dueHasTime, tz, dateFormat)}`);
        note("due date", cur.dueAt?.toISOString() ?? null, d.dueAt?.toISOString() ?? null);
      }
    }
    if (patch.estimateMinutes !== undefined && patch.estimateMinutes !== cur.estimateMinutes) {
      set.estimateMinutes = patch.estimateMinutes;
      changes.push("estimate");
    }
    if (patch.reminder !== undefined) {
      const next = toDate(patch.reminder, tz);
      if ((next?.getTime() ?? null) !== (cur.reminder?.getTime() ?? null)) {
        set.reminder = next;
        changes.push(next ? "reminder set" : "reminder cleared");
      }
    }
    let statusText: string | null = null;
    if (patch.status && patch.status !== cur.status) {
      const ts = statusTimestamps(cur.status, patch.status, cur, now);
      set.status = patch.status;
      set.startedAt = ts.startedAt;
      set.completedAt = ts.completedAt;
      // Append to the end of the new column.
      const [{ max }] = await tx
        .select({ max: sql<number>`coalesce(max(${tasks.position}), -1)` })
        .from(tasks)
        .where(and(projectCond(projectId ?? null), eq(tasks.status, patch.status)));
      set.position = Number(max) + 1;
      statusText = `${STATUS_LABEL[cur.status]} → ${STATUS_LABEL[patch.status]}`;
      changes.unshift(`status ${statusText}`);
      primary = { field: "status", old: STATUS_LABEL[cur.status], new: STATUS_LABEL[patch.status] };
    }
    if (patch.completedAt !== undefined && (set.status ?? cur.status) === "done") {
      const next = toDate(patch.completedAt, tz) ?? now;
      if (next.getTime() !== (set.completedAt ?? cur.completedAt)?.getTime()) {
        const old = set.completedAt ?? cur.completedAt;
        set.completedAt = next;
        changes.push(`completed ${old ? fmtDay(dayInTz(old, tz), dateFormat) : "—"} → ${fmtDay(dayInTz(next, tz), dateFormat)}`);
        note("completed", old?.toISOString() ?? null, next.toISOString());
      }
    }
    if (!changes.length) return cur;
    set.updatedAt = now;
    set.updatedBy = ctx.actor;
    const [t] = await tx.update(tasks).set(set).where(eq(tasks.id, id)).returning();
    if (set.status) await renumber(tx, cur.projectId, cur.status);
    const p = primary as { field: string; old: string | null; new: string | null } | null;
    await log(tx, ctx, {
      projectId: t.projectId,
      taskId: id,
      entity: "task",
      field: p?.field ?? null,
      oldValue: p?.old ?? null,
      newValue: p?.new ?? null,
      text:
        statusText && changes.length === 1
          ? `Task "${t.title}" moved to ${STATUS_LABEL[t.status]}`
          : `Task "${t.title}" updated: ${changes.join("; ")}`,
    });
    return t;
  });
}

async function renumber(ex: Exec, projectId: number | null, status: TaskStatus) {
  const rows = await ex
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(projectCond(projectId), eq(tasks.status, status)))
    .orderBy(asc(tasks.position), asc(tasks.id));
  await writePositions(ex, rows.map((r) => r.id));
}

async function writePositions(ex: Exec, ids: number[]) {
  if (!ids.length) return;
  const cases = sql.join(
    ids.map((id, i) => sql`when ${id}::int then ${i}::int`),
    sql` `,
  );
  await ex.execute(sql`update ${tasks} set position = case id ${cases} end where id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})`);
}

/**
 * Drag & drop (VITA-97/99): moves a task to a column at a position (end if omitted),
 * optionally to another project. Reorders the old and new column in one transaction and
 * sets started/completed timestamps. Same function for the board and MCP `move_task`.
 */
export async function moveTask(
  id: number,
  to: {
    status: TaskStatus;
    position?: number | null;
    projectId?: number | null;
    /** Undo: put back the start/completion times the task had (instead of stamping now, PROJ-7). */
    restore?: { startedAt: string | Date | null; completedAt: string | Date | null };
  },
  ctx: Ctx,
) {
  return db.transaction(async (tx) => {
    const [cur] = await tx.select().from(tasks).where(eq(tasks.id, id)).for("update");
    if (!cur) throw new NotFoundError(`Task not found: ${id}`);
    const projectId = to.projectId !== undefined ? to.projectId : cur.projectId;
    let projectName: string | null = null;
    if (projectId !== cur.projectId && projectId != null) {
      const [p] = await tx.select().from(projects).where(eq(projects.id, projectId));
      if (!p) throw new NotFoundError(`Project not found: ${projectId}`);
      projectName = p.name;
    }
    const now = new Date();
    const column = await tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(projectCond(projectId), eq(tasks.status, to.status), ne(tasks.id, id)))
      .orderBy(asc(tasks.position), asc(tasks.id));
    const ids = column.map((c) => c.id);
    const order = reorder([...ids, id], id, to.position ?? ids.length);
    const statusChanged = to.status !== cur.status;
    const projectChanged = projectId !== cur.projectId;
    const toDate = (v: string | Date | null) => (v ? new Date(v) : null);
    const ts = to.restore
      ? { startedAt: toDate(to.restore.startedAt), completedAt: toDate(to.restore.completedAt) }
      : statusTimestamps(cur.status, to.status, cur, now);
    const [t] = await tx
      .update(tasks)
      .set({
        status: to.status,
        projectId,
        milestoneId: projectChanged ? null : cur.milestoneId,
        startedAt: ts.startedAt,
        completedAt: ts.completedAt,
        updatedAt: now,
        updatedBy: ctx.actor,
      })
      .where(eq(tasks.id, id))
      .returning();
    await writePositions(tx, order);
    if (statusChanged || projectChanged) await renumber(tx, cur.projectId, cur.status);
    const newPos = order.indexOf(id);
    if (statusChanged || projectChanged) {
      const text = projectChanged
        ? `Task "${t.title}" moved to ${projectName ?? "no project"} · ${STATUS_LABEL[to.status]}`
        : `Task "${t.title}" moved to ${STATUS_LABEL[to.status]}`;
      const entry = {
        taskId: id,
        entity: "task" as const,
        field: statusChanged ? "status" : "project",
        oldValue: statusChanged ? STATUS_LABEL[cur.status] : String(cur.projectId ?? ""),
        newValue: statusChanged ? STATUS_LABEL[to.status] : String(projectId ?? ""),
        text,
      };
      await log(tx, ctx, { ...entry, projectId: t.projectId });
      if (projectChanged && cur.projectId) await log(tx, ctx, { ...entry, projectId: cur.projectId });
    } else if (newPos !== cur.position) {
      await log(tx, ctx, { projectId: t.projectId, taskId: id, entity: "task", text: `Task "${t.title}" reordered in ${STATUS_LABEL[to.status]}` });
    }
    return { ...t, position: newPos };
  });
}

export const completeTask = (id: number, ctx: Ctx) => moveTask(id, { status: "done", position: 0 }, ctx);
export const reopenTask = async (id: number, ctx: Ctx, status: TaskStatus = "todo") => {
  return moveTask(id, { status }, ctx);
};

export type TaskSnapshot = { task: TaskRow; checklist: ChecklistRow[] };

/** Deletes a task. Returns a snapshot that `restoreTask` can put back (undo). */
export async function deleteTask(id: number, ctx: Ctx): Promise<TaskSnapshot> {
  return db.transaction(async (tx) => {
    const [cur] = await tx.select().from(tasks).where(eq(tasks.id, id));
    if (!cur) throw new NotFoundError(`Task not found: ${id}`);
    const checklist = await tx.select().from(taskChecklistItems).where(eq(taskChecklistItems.taskId, id));
    await tx.delete(tasks).where(eq(tasks.id, id));
    await renumber(tx, cur.projectId, cur.status);
    await log(tx, ctx, { projectId: cur.projectId, taskId: id, entity: "task", text: `Task "${cur.title}" deleted` });
    return { task: cur, checklist };
  });
}

export async function restoreTask(snap: TaskSnapshot, ctx: Ctx) {
  return db.transaction(async (tx) => {
    const t = snap.task;
    const date = (v: Date | string | null) => (v == null ? null : new Date(v));
    const [exists] = await tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, t.id));
    if (exists) return exists;
    let projectId = t.projectId;
    if (projectId) {
      const [p] = await tx.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId));
      if (!p) projectId = null;
    }
    let milestoneId = t.milestoneId;
    if (milestoneId) {
      const [m] = await tx.select({ id: milestones.id }).from(milestones).where(eq(milestones.id, milestoneId));
      if (!m) milestoneId = null;
    }
    const [row] = await tx
      .insert(tasks)
      .values({
        ...t,
        projectId,
        milestoneId,
        dueAt: date(t.dueAt),
        startedAt: date(t.startedAt),
        completedAt: date(t.completedAt),
        reminder: date(t.reminder),
        createdAt: date(t.createdAt)!,
        updatedAt: new Date(),
        updatedBy: ctx.actor,
      })
      .returning();
    if (snap.checklist.length)
      await tx.insert(taskChecklistItems).values(snap.checklist.map((c) => ({ ...c, doneAt: date(c.doneAt) })));
    const others = await tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(projectCond(projectId), eq(tasks.status, row.status), ne(tasks.id, row.id)))
      .orderBy(asc(tasks.position), asc(tasks.id));
    await writePositions(tx, reorder([...others.map((o) => o.id), row.id], row.id, t.position));
    await log(tx, ctx, { projectId, taskId: row.id, entity: "task", text: `Task "${row.title}" restored` });
    return row;
  });
}

export type TaskFilter = {
  projectId?: number | null;
  status?: TaskStatus | TaskStatus[] | "open";
  milestoneId?: number;
  priority?: Priority;
  /** today = due today (incl. overdue if includeOverdue), overdue, week = due this week, none = no due date */
  due?: "today" | "overdue" | "week" | "none";
  includeOverdue?: boolean;
  createdByClaude?: boolean;
  q?: string;
  includeArchived?: boolean;
  limit?: number;
};

export async function listTasks(f: TaskFilter = {}, now = new Date()) {
  const { tz } = await getPrefs();
  const today = dayInTz(now, tz);
  const conds: (SQL | undefined)[] = [];
  if (f.projectId !== undefined) conds.push(projectCond(f.projectId));
  if (f.status === "open") conds.push(ne(tasks.status, "done"));
  else if (Array.isArray(f.status)) conds.push(inArray(tasks.status, f.status));
  else if (f.status) conds.push(eq(tasks.status, f.status));
  if (f.milestoneId) conds.push(eq(tasks.milestoneId, f.milestoneId));
  if (f.priority) conds.push(eq(tasks.priority, f.priority));
  if (f.createdByClaude) conds.push(eq(tasks.createdBy, "claude_mcp"));
  if (f.q) conds.push(ilike(tasks.title, `%${escapeLike(f.q)}%`));
  const [todayStart, todayEnd] = dayRange(today, tz);
  if (f.due === "today") {
    conds.push(f.includeOverdue ? lt(tasks.dueAt, todayEnd) : and(gte(tasks.dueAt, todayStart), lt(tasks.dueAt, todayEnd)));
    if (f.includeOverdue) conds.push(ne(tasks.status, "done"));
  } else if (f.due === "overdue") {
    conds.push(ne(tasks.status, "done"));
    conds.push(
      or(
        lt(tasks.dueAt, todayStart),
        and(eq(tasks.dueHasTime, true), lt(tasks.dueAt, now)),
      ),
    );
  } else if (f.due === "week") {
    const [, wEnd] = weekRange(today);
    conds.push(and(isNotNull(tasks.dueAt), lt(tasks.dueAt, dayRange(wEnd, tz)[1])));
    conds.push(gte(tasks.dueAt, dayRange(weekRange(today)[0], tz)[0]));
  } else if (f.due === "none") conds.push(isNull(tasks.dueAt));
  if (!f.includeArchived) conds.push(or(isNull(tasks.projectId), isNull(projects.archivedAt)));
  const rows = await db
    .select({ t: tasks, projectName: projects.name, milestoneName: milestones.name })
    .from(tasks)
    .leftJoin(projects, eq(tasks.projectId, projects.id))
    .leftJoin(milestones, eq(tasks.milestoneId, milestones.id))
    .where(and(...conds))
    .orderBy(sql`${tasks.dueAt} asc nulls last`, asc(tasks.position), asc(tasks.id))
    .limit(f.limit ?? 200);
  return rows.map((r) => ({
    ...r.t,
    code: `TASK-${String(r.t.id).padStart(2, "0")}`,
    projectName: r.projectName,
    milestoneName: r.milestoneName,
    link: r.t.projectId ? `/projects/${r.t.projectId}?task=${r.t.id}` : `/projects?task=${r.t.id}`,
  }));
}

/** Open tasks due today or overdue (Europe/Berlin or the user's time zone), soonest first. */
export const dueTodayTasks = (now = new Date()) => listTasks({ due: "today", includeOverdue: true }, now);

export async function getTask(id: number) {
  const [row] = await db
    .select({ t: tasks, projectName: projects.name, milestoneName: milestones.name })
    .from(tasks)
    .leftJoin(projects, eq(tasks.projectId, projects.id))
    .leftJoin(milestones, eq(tasks.milestoneId, milestones.id))
    .where(eq(tasks.id, id));
  if (!row) throw new NotFoundError(`Task not found: ${id}`);
  const checklist = await db
    .select()
    .from(taskChecklistItems)
    .where(eq(taskChecklistItems.taskId, id))
    .orderBy(asc(taskChecklistItems.position), asc(taskChecklistItems.id));
  return {
    ...row.t,
    code: `TASK-${String(id).padStart(2, "0")}`,
    projectName: row.projectName,
    milestoneName: row.milestoneName,
    checklist,
    checklistProgress: { done: checklist.filter((c) => c.done).length, total: checklist.length },
    links: await taskLinks(row.t),
    link: row.t.projectId ? `/projects/${row.t.projectId}?task=${id}` : `/projects?task=${id}`,
  };
}

/* ---------------- links ---------------- */

export type LinkKind = "mail" | "event" | "news" | "book";
const LINK_COL = { mail: "linkedMailId", event: "linkedEventId", news: "linkedItemId", book: "linkedBookId" } as const;
const LINK_LABEL: Record<LinkKind, string> = { mail: "Mail", event: "Calendar", news: "News", book: "Book" };

export async function taskLinks(t: TaskRow) {
  const out: { kind: LinkKind; id: number; label: string; href: string | null }[] = [];
  // Labels name the target; mail opens its thread (the mail page reads `thread`, PROJ-6).
  if (t.linkedMailId) {
    const [m] = await db
      .select({ subject: mailMessages.subject, threadId: mailMessages.threadId })
      .from(mailMessages)
      .where(eq(mailMessages.id, t.linkedMailId));
    out.push({
      kind: "mail",
      id: t.linkedMailId,
      label: m ? `Mail · ${m.subject.trim() || "(no subject)"}` : `Mail · #${t.linkedMailId} (deleted)`,
      href: m?.threadId ? `/mail?thread=${m.threadId}` : null,
    });
  }
  if (t.linkedEventId) {
    const [e] = await db.select({ title: calendarEvents.title }).from(calendarEvents).where(eq(calendarEvents.id, t.linkedEventId));
    out.push({
      kind: "event",
      id: t.linkedEventId,
      label: e ? `Calendar · ${e.title.trim() || "(no title)"}` : `Calendar · event #${t.linkedEventId} (deleted)`,
      href: e ? `/calendar?event=${t.linkedEventId}` : null,
    });
  }
  if (t.linkedItemId) {
    const [i] = await db.select({ title: items.title }).from(items).where(eq(items.id, t.linkedItemId));
    out.push({ kind: "news", id: t.linkedItemId, label: `News · ${i?.title ?? `#${t.linkedItemId}`}`, href: `/news?item=${t.linkedItemId}` });
  }
  if (t.linkedBookId) {
    const [b] = await db.select({ title: books.title }).from(books).where(eq(books.id, t.linkedBookId));
    out.push({ kind: "book", id: t.linkedBookId, label: `Book · ${b?.title ?? `#${t.linkedBookId}`}`, href: `/reading?book=${t.linkedBookId}` });
  }
  return out;
}

/** True when the link target exists (checked before saving so a typo gives a clear message, not a SQL error). */
async function linkTargetExists(kind: LinkKind, targetId: number) {
  const table = { mail: mailMessages, event: calendarEvents, news: items, book: books }[kind];
  const [row] = await db.select({ id: table.id }).from(table).where(eq(table.id, targetId));
  return !!row;
}
export async function linkTask(id: number, kind: LinkKind, targetId: number | null, ctx: Ctx) {
  if (targetId && !(await linkTargetExists(kind, targetId)))
    throw new NotFoundError(`${LINK_LABEL[kind]} #${targetId} not found`);
  return db.transaction(async (tx) => {
    const [cur] = await tx.select().from(tasks).where(eq(tasks.id, id));
    if (!cur) throw new NotFoundError(`Task not found: ${id}`);
    const col = LINK_COL[kind];
    const now = new Date();
    const [t] = await tx
      .update(tasks)
      .set({ [col]: targetId, updatedAt: now, updatedBy: ctx.actor })
      .where(eq(tasks.id, id))
      .returning();
    await log(tx, ctx, {
      projectId: t.projectId,
      taskId: id,
      entity: "task",
      text: targetId ? `Task "${t.title}" linked to ${LINK_LABEL[kind]} #${targetId}` : `Task "${t.title}" unlinked from ${LINK_LABEL[kind]}`,
    });
    return t;
  });
}

/* ---------------- checklist ---------------- */

async function touchTask(ex: Exec, taskId: number, ctx: Ctx) {
  const [t] = await ex
    .update(tasks)
    .set({ updatedAt: new Date(), updatedBy: ctx.actor })
    .where(eq(tasks.id, taskId))
    .returning();
  if (!t) throw new NotFoundError(`Task not found: ${taskId}`);
  return t;
}

export async function checklistProgress(taskId: number) {
  const rows = await db.select({ done: taskChecklistItems.done }).from(taskChecklistItems).where(eq(taskChecklistItems.taskId, taskId));
  return { done: rows.filter((r) => r.done).length, total: rows.length };
}

export async function addChecklistItem(taskId: number, text: string, ctx: Ctx) {
  const value = text.trim();
  if (!value) throw new Error("Checklist text is required.");
  return db.transaction(async (tx) => {
    const t = await touchTask(tx, taskId, ctx);
    const [{ max }] = await tx
      .select({ max: sql<number>`coalesce(max(${taskChecklistItems.position}), -1)` })
      .from(taskChecklistItems)
      .where(eq(taskChecklistItems.taskId, taskId));
    const [item] = await tx.insert(taskChecklistItems).values({ taskId, text: value, position: Number(max) + 1 }).returning();
    await log(tx, ctx, { projectId: t.projectId, taskId, entity: "checklist", text: `Checklist item "${value}" added to "${t.title}"` });
    return item;
  });
}

export async function toggleChecklistItem(itemId: number, done: boolean | undefined, ctx: Ctx) {
  return db.transaction(async (tx) => {
    const [cur] = await tx.select().from(taskChecklistItems).where(eq(taskChecklistItems.id, itemId));
    if (!cur) throw new NotFoundError(`Checklist item not found: ${itemId}`);
    const next = done ?? !cur.done;
    if (next === cur.done) return cur;
    const t = await touchTask(tx, cur.taskId, ctx);
    const [item] = await tx
      .update(taskChecklistItems)
      .set({ done: next, doneAt: next ? new Date() : null })
      .where(eq(taskChecklistItems.id, itemId))
      .returning();
    await log(tx, ctx, {
      projectId: t.projectId,
      taskId: t.id,
      entity: "checklist",
      text: `Checklist item "${cur.text}" ${next ? "checked" : "unchecked"} on "${t.title}"`,
    });
    return item;
  });
}

export async function updateChecklistItem(itemId: number, text: string, ctx: Ctx) {
  const value = text.trim();
  if (!value) throw new Error("Checklist text is required.");
  return db.transaction(async (tx) => {
    const [cur] = await tx.select().from(taskChecklistItems).where(eq(taskChecklistItems.id, itemId));
    if (!cur) throw new NotFoundError(`Checklist item not found: ${itemId}`);
    if (cur.text === value) return cur;
    const t = await touchTask(tx, cur.taskId, ctx);
    const [item] = await tx.update(taskChecklistItems).set({ text: value }).where(eq(taskChecklistItems.id, itemId)).returning();
    await log(tx, ctx, { projectId: t.projectId, taskId: t.id, entity: "checklist", text: `Checklist item renamed to "${value}" on "${t.title}"` });
    return item;
  });
}

export async function deleteChecklistItem(itemId: number, ctx: Ctx) {
  return db.transaction(async (tx) => {
    const [cur] = await tx.select().from(taskChecklistItems).where(eq(taskChecklistItems.id, itemId));
    if (!cur) throw new NotFoundError(`Checklist item not found: ${itemId}`);
    const t = await touchTask(tx, cur.taskId, ctx);
    await tx.delete(taskChecklistItems).where(eq(taskChecklistItems.id, itemId));
    await log(tx, ctx, { projectId: t.projectId, taskId: t.id, entity: "checklist", text: `Checklist item "${cur.text}" removed from "${t.title}"` });
    return cur;
  });
}

/* ---------------- activity & stats ---------------- */

export async function getActivity(f: { projectId?: number; actor?: Actor; limit?: number } = {}) {
  const conds: SQL[] = [];
  if (f.projectId) conds.push(eq(activity.projectId, f.projectId));
  if (f.actor) conds.push(eq(activity.actor, f.actor));
  const rows = await db
    .select({ a: activity, projectName: projects.name })
    .from(activity)
    .leftJoin(projects, eq(activity.projectId, projects.id))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(activity.createdAt), desc(activity.id))
    .limit(Math.min(f.limit ?? 50, 500));
  return rows.map((r) => ({ ...r.a, actorLabel: ACTOR_LABEL[r.a.actor], projectName: r.projectName }));
}

export type ProjectStats = {
  activeProjects: number;
  openTasks: number;
  dueToday: number;
  atRisk: number;
  weeklyDonePct: number | null;
  doneThisWeek: number;
  openDueThisWeek: number;
};

/** KPI cards (L2) and the overview tile. */
export async function getProjectStats(now = new Date()): Promise<ProjectStats> {
  const { tz } = await getPrefs();
  const today = dayInTz(now, tz);
  const [, todayEnd] = dayRange(today, tz);
  const [wStart, wEnd] = weekRange(today);
  const weekStart = dayRange(wStart, tz)[0];
  const weekEnd = dayRange(wEnd, tz)[1];
  const liveProject = or(isNull(tasks.projectId), isNull(projects.archivedAt));
  const [[ps], [ts]] = await Promise.all([
    db
      .select({
        // Routines ("daily") are listed apart on /projects, so they don't count as active projects (PROJ-13).
        active: sql<number>`count(*) filter (where ${projects.status} not in ('done', 'daily'))::int`,
        atRisk: sql<number>`count(*) filter (where ${projects.status} = 'at_risk')::int`,
      })
      .from(projects)
      .where(isNull(projects.archivedAt)),
    db
      .select({
        open: sql<number>`count(*) filter (where ${tasks.status} <> 'done')::int`,
        dueToday: sql<number>`count(*) filter (where ${tasks.status} <> 'done' and ${tasks.dueAt} < ${todayEnd.toISOString()}::timestamptz)::int`,
        doneWeek: sql<number>`count(*) filter (where ${tasks.status} = 'done' and ${tasks.completedAt} >= ${toNaive(weekStart)}::timestamp and ${tasks.completedAt} < ${toNaive(weekEnd)}::timestamp)::int`,
        openWeek: sql<number>`count(*) filter (where ${tasks.status} <> 'done' and ${tasks.dueAt} < ${weekEnd.toISOString()}::timestamptz)::int`,
      })
      .from(tasks)
      .leftJoin(projects, eq(tasks.projectId, projects.id))
      .where(liveProject),
  ]);
  return {
    activeProjects: ps?.active ?? 0,
    openTasks: ts?.open ?? 0,
    dueToday: ts?.dueToday ?? 0,
    atRisk: ps?.atRisk ?? 0,
    weeklyDonePct: weeklyDonePct(ts?.doneWeek ?? 0, ts?.openWeek ?? 0),
    doneThisWeek: ts?.doneWeek ?? 0,
    openDueThisWeek: ts?.openWeek ?? 0,
  };
}

/** `timestamp` (without time zone) columns hold UTC wall time. */
function toNaive(d: Date) {
  return d.toISOString().replace("T", " ").replace("Z", "");
}

/** Projects for pickers (id, name). */
/** Projects to pick in a select. `include` keeps one archived project in the list (its own board, PROJ-11). */
export async function projectOptions(include?: number | null) {
  return db
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .where(include ? or(isNull(projects.archivedAt), eq(projects.id, include)) : isNull(projects.archivedAt))
    .orderBy(asc(projects.sort), asc(projects.id));
}
