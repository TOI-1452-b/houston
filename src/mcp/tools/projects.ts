// Owned by milestone "4 · Projects & tasks" (VITA-110). MCP tools for projects, milestones, tasks.
// Every write goes through the service layer with actor `claude_mcp`, so it shows in activity as "Claude · MCP".
// IDs accept numbers, codes ("TASK-12", "MS-3") or names ("TT Combinator").
import { z } from "zod";
import { eq } from "drizzle-orm";
import * as svc from "@/server/projects";
import { db } from "@/db";
import { milestones, taskChecklistItems, tasks } from "@/db/schema";
import { notify, processQueue } from "@/server/notify";
import { projectAssignees, taskAgentInfo, teamWithRoles } from "@/server/agents/team";
import type { ToolDef } from "../types";

const ctx = { actor: "claude_mcp" as const };
const ref = z.union([z.number().int(), z.string().min(1)]);
const projectRef = ref.describe('Project id or name, e.g. 3 or "TT Combinator"');
const taskRef = ref.describe('Task id, code or title, e.g. 12, "TASK-12"');
const milestoneRef = ref.describe('Milestone id, code or name, e.g. 3, "MS-3", "Approval flow"');
const status = z.enum(["backlog", "todo", "in_progress", "done"]);
const priority = z.enum(["high", "medium", "low"]);
const projectStatus = z.enum(["building", "planning", "daily", "at_risk", "done", "auto"]);
const day = z.string().nullable().describe("YYYY-MM-DD, 'today', 'tomorrow'; null clears");
const due = z
  .string()
  .nullable()
  .describe("YYYY-MM-DD or 'YYYY-MM-DD HH:MM' in the user's time zone, 'today 17:00', 'tomorrow'; null clears");
const instant = z.string().nullable().describe("'YYYY-MM-DD HH:MM' in the user's time zone or ISO; null clears");

/** Wraps a tool: Dates become ISO strings before the result passes guardrails' redact(). */
const t = <S extends z.ZodRawShape>(d: ToolDef<S>) =>
  ({
    ...d,
    handler: async (args) => {
      const res = await d.handler(args);
      return res.data === undefined ? res : { ...res, data: JSON.parse(JSON.stringify(res.data)) };
    },
  }) as ToolDef<S> as unknown as ToolDef;

async function msId(r: z.infer<typeof ref>, project?: z.infer<typeof ref>) {
  const pid = project != null ? await svc.resolveProjectId(project) : undefined;
  return svc.resolveMilestoneId(r, pid);
}

function taskLink(task: { id: number; projectId: number | null }) {
  return task.projectId ? `/projects/${task.projectId}?task=${task.id}` : `/projects?task=${task.id}`;
}

async function taskPatch(a: {
  project?: z.infer<typeof ref> | null;
  milestone?: z.infer<typeof ref> | null;
  title?: string;
  description?: string | null;
  status?: z.infer<typeof status>;
  priority?: z.infer<typeof priority>;
  start_date?: string | null;
  due?: string | null;
  completed_at?: string | null;
  estimate_minutes?: number | null;
  reminder?: string | null;
}): Promise<svc.TaskInput> {
  const projectId = a.project === undefined ? undefined : a.project === null ? null : await svc.resolveProjectId(a.project);
  const milestoneId =
    a.milestone === undefined ? undefined : a.milestone === null ? null : await svc.resolveMilestoneId(a.milestone, projectId ?? undefined);
  return {
    title: a.title,
    description: a.description,
    status: a.status,
    priority: a.priority,
    projectId,
    milestoneId,
    startDate: a.start_date,
    due: a.due,
    completedAt: a.completed_at,
    estimateMinutes: a.estimate_minutes,
    reminder: a.reminder,
  };
}

const taskFields = {
  title: z.string().optional(),
  description: z.string().nullable().optional().describe("Markdown"),
  milestone: milestoneRef.nullable().optional(),
  priority: priority.optional(),
  start_date: day.optional(),
  due: due.optional(),
  estimate_minutes: z.number().int().nullable().optional(),
  reminder: instant.optional().describe("When to remind (uses the notification settings)"),
};

export const projectsTools: ToolDef[] = [
  t({
    name: "get_project_stats",
    description: "Projects KPIs: active projects, open tasks, due today (incl. overdue), at risk, and this week's done %.",
    input: {},
    readOnly: true,
    handler: async () => ({ data: await svc.getProjectStats(), link: "/projects" }),
  }),
  t({
    name: "list_projects",
    description: "Project table: status, progress %, behind-plan days, next milestone, open tasks. At-risk first.",
    input: { include_archived: z.boolean().optional() },
    readOnly: true,
    handler: async (a) => ({ data: await svc.listProjects({ includeArchived: a.include_archived }), link: "/projects" }),
  }),
  t({
    name: "get_project",
    description:
      "Project detail: KPIs (progress, open, behind, due), milestones with state, task board (with each task's agent assignee), the project's agent team with roles and its project manager, last 20 activity entries.",
    input: { project: projectRef },
    readOnly: true,
    handler: async (a) => {
      const id = await svc.resolveProjectId(a.project);
      const [d, agentTeam, assignees] = await Promise.all([svc.getProject(id), teamWithRoles(id), projectAssignees(id)]);
      const board = Object.fromEntries(
        svc.TASK_STATUSES.map((s) => [
          s,
          d.tasks
            .filter((x) => x.status === s)
            .map((x) => ({
              id: x.id,
              code: x.code,
              title: x.title,
              priority: x.priority,
              due_at: x.dueAt,
              milestone: x.milestoneName,
              created_by: x.createdBy,
              checklist: `${x.checklistDone}/${x.checklistTotal}`,
              agent: assignees[x.id] ?? null,
            })),
        ]),
      );
      return {
        data: {
          project: d.summary,
          kpis: d.kpis,
          milestones: d.milestones.map((m) => ({
            id: m.id,
            code: m.code,
            name: m.name,
            state: m.state,
            late_days: m.lateDays,
            start_date: m.startDate,
            target_date: m.targetDate,
            completed_at: m.completedAt,
            tasks: `${m.tasksDone}/${m.tasksTotal}`,
          })),
          board,
          // Hermes agents on the project (VITA-154); availability and run counts: get_project_agents.
          agent_team: agentTeam,
          project_manager: agentTeam.find((m) => m.role === "project_manager")?.name ?? null,
          activity: d.activity.map((x) => ({ at: x.createdAt, text: x.text, actor: x.actorLabel })),
        },
        link: `/projects/${id}`,
      };
    },
  }),
  t({
    name: "create_project",
    description: "Create a project. Status defaults to automatic (planning, at risk when behind plan).",
    input: {
      name: z.string().min(1),
      description: z.string().optional(),
      status: projectStatus.optional(),
      progress: z.number().int().min(0).max(100).nullable().optional().describe("Manual progress %, null = from milestones"),
    },
    handler: async (a) => {
      const p = await svc.createProject({ name: a.name, description: a.description, status: a.status, progress: a.progress }, ctx);
      return { data: p, link: `/projects/${p.id}` };
    },
  }),
  t({
    name: "update_project",
    description:
      "Update a project: name, description, status ('auto' = automatic at-risk rule), manual progress (null = from milestones). To mark a milestone done use complete_milestone.",
    input: {
      project: projectRef,
      name: z.string().optional(),
      description: z.string().nullable().optional(),
      status: projectStatus.optional(),
      progress: z.number().int().min(0).max(100).nullable().optional(),
    },
    handler: async (a) => {
      const id = await svc.resolveProjectId(a.project);
      await svc.updateProject(id, { name: a.name, description: a.description, status: a.status, progress: a.progress }, ctx);
      const p = (await svc.listProjects({ includeArchived: true })).find((x) => x.id === id);
      return { data: p, link: `/projects/${id}` };
    },
  }),
  t({
    name: "archive_project",
    description: "Archive a project (hidden from lists and KPIs) or restore it with archived: false.",
    input: { project: projectRef, archived: z.boolean().optional().describe("Default true") },
    handler: async (a) => {
      const id = await svc.resolveProjectId(a.project);
      const p = await svc.archiveProject(id, a.archived ?? true, ctx);
      return { data: { id: p.id, name: p.name, archived: !!p.archivedAt }, link: `/projects/${id}` };
    },
  }),
  t({
    name: "delete_project",
    description: "Delete a project with all its milestones, tasks and activity. Needs confirm: true.",
    input: { project: projectRef },
    destructive: true,
    preview: async (a) => {
      const id = await svc.resolveProjectId(a.project);
      const d = await svc.getProject(id, { activityLimit: 1 });
      return {
        data: {
          project: { id, name: d.project.name, status: d.project.status },
          alsoDeletes: { milestones: d.milestones.length, tasks: d.tasks.length, activityEntries: d.activityCount },
        },
        link: `/projects/${id}`,
      };
    },
    handler: async (a) => ({ data: { deleted: await svc.deleteProject(await svc.resolveProjectId(a.project), ctx) }, link: "/projects" }),
  }),

  /* ---- milestones ---- */
  t({
    name: "add_milestone",
    description: "Add a milestone to a project with start and target date.",
    input: {
      project: projectRef,
      name: z.string().min(1),
      description: z.string().optional(),
      start_date: day.optional(),
      target_date: day.optional(),
      reminder: instant.optional(),
    },
    handler: async (a) => {
      const pid = await svc.resolveProjectId(a.project);
      const m = await svc.createMilestone(
        pid,
        { name: a.name, description: a.description, startDate: a.start_date, targetDate: a.target_date, reminder: a.reminder },
        ctx,
      );
      return { data: { ...m, code: `MS-${m.id}` }, link: `/projects/${pid}?ms=${m.id}` };
    },
  }),
  t({
    name: "update_milestone",
    description: "Update a milestone: name, description, start date, target date, completed date, reminder.",
    input: {
      milestone: milestoneRef,
      project: projectRef.optional().describe("Helps when the milestone is given by name"),
      name: z.string().optional(),
      description: z.string().nullable().optional(),
      start_date: day.optional(),
      target_date: day.optional(),
      completed_at: instant.optional(),
      reminder: instant.optional(),
    },
    handler: async (a) => {
      const id = await msId(a.milestone, a.project);
      const m = await svc.updateMilestone(
        id,
        {
          name: a.name,
          description: a.description,
          startDate: a.start_date,
          targetDate: a.target_date,
          completedAt: a.completed_at,
          reminder: a.reminder,
        },
        ctx,
      );
      return { data: { ...m, code: `MS-${m.id}` }, link: `/projects/${m.projectId}?ms=${m.id}` };
    },
  }),
  t({
    name: "complete_milestone",
    description: "Mark a milestone done (sets completed date to now) or reopen it with done: false.",
    input: { milestone: milestoneRef, project: projectRef.optional(), done: z.boolean().optional().describe("Default true") },
    handler: async (a) => {
      const id = await msId(a.milestone, a.project);
      const m = await svc.completeMilestone(id, a.done ?? true, ctx);
      return { data: { ...m, code: `MS-${m.id}` }, link: `/projects/${m.projectId}?ms=${m.id}` };
    },
  }),
  t({
    name: "delete_milestone",
    description: "Delete a milestone (its tasks stay, without milestone). Needs confirm: true.",
    input: { milestone: milestoneRef, project: projectRef.optional() },
    destructive: true,
    preview: async (a) => {
      const id = await msId(a.milestone, a.project);
      const [m] = await db.select().from(milestones).where(eq(milestones.id, id));
      const n = await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.milestoneId, id));
      return {
        data: { milestone: { id, name: m.name, targetDate: m.targetDate }, tasksKeptWithoutMilestone: n.length },
        link: `/projects/${m.projectId}?ms=${id}`,
      };
    },
    handler: async (a) => {
      const m = await svc.deleteMilestone(await msId(a.milestone, a.project), ctx);
      return { data: { deleted: { id: m.id, name: m.name } }, link: `/projects/${m.projectId}` };
    },
  }),

  /* ---- tasks ---- */
  t({
    name: "list_tasks",
    description:
      "List tasks. Filters: project, column/status ('open' = not done), milestone, priority, due (today = due today incl. overdue, overdue, week, none), created_by_claude, text.",
    input: {
      project: projectRef.optional(),
      status: z.union([status, z.literal("open")]).optional(),
      milestone: milestoneRef.optional(),
      priority: priority.optional(),
      due: z.enum(["today", "overdue", "week", "none"]).optional(),
      created_by_claude: z.boolean().optional(),
      q: z.string().optional(),
      limit: z.number().int().min(1).max(500).optional(),
    },
    readOnly: true,
    handler: async (a) => {
      const projectId = a.project != null ? await svc.resolveProjectId(a.project) : undefined;
      const milestoneId = a.milestone != null ? await svc.resolveMilestoneId(a.milestone, projectId) : undefined;
      const rows = await svc.listTasks({
        projectId,
        status: a.status,
        milestoneId,
        priority: a.priority,
        due: a.due,
        includeOverdue: a.due === "today",
        createdByClaude: a.created_by_claude,
        q: a.q,
        limit: a.limit,
      });
      return {
        data: rows.map((r) => ({
          id: r.id,
          code: r.code,
          title: r.title,
          status: r.status,
          priority: r.priority,
          project: r.projectName,
          milestone: r.milestoneName,
          due_at: r.dueAt,
          due_has_time: r.dueHasTime,
          created_by: r.createdBy,
          link: r.link,
        })),
        link: projectId ? `/projects/${projectId}` : "/projects",
      };
    },
  }),
  t({
    name: "get_task",
    description:
      "All task fields incl. created at/by, updated at/by, started at, completed at, checklist, links, the agent assignee with its current or last run, the project's agent team with roles and its project manager.",
    input: { task: taskRef },
    readOnly: true,
    handler: async (a) => {
      const task = await svc.getTask(await svc.resolveTaskId(a.task));
      const [info, agentTeam] = await Promise.all([taskAgentInfo(task.id), task.projectId ? teamWithRoles(task.projectId) : []]);
      const run = info.run && { run_id: info.run.id, status: info.run.status, active: info.runIsActive, trigger: info.run.trigger, error: info.run.error, finished_at: info.run.finishedAt };
      return {
        data: { ...task, agent: info.agent, agent_run: run, agent_team: agentTeam, project_manager: info.projectManager },
        link: task.link,
      };
    },
  }),
  t({
    name: "add_task",
    description: "Create a task (title, project, due, ...). Lands at the end of its column, marked as created by Claude.",
    input: {
      ...taskFields,
      title: z.string().min(1),
      project: projectRef.optional(),
      status: status.optional().describe("Column, default todo"),
    },
    handler: async (a) => {
      const input = await taskPatch(a);
      const task = await svc.createTask({ ...input, title: a.title }, ctx);
      return { data: { ...task, code: `TASK-${String(task.id).padStart(2, "0")}` }, link: taskLink(task) };
    },
  }),
  t({
    name: "update_task",
    description:
      "Change a task: title, description, status/column, project, milestone, priority, start date, due date (+time), completed date, estimate, reminder.",
    input: {
      task: taskRef,
      ...taskFields,
      project: projectRef.nullable().optional(),
      status: status.optional(),
      completed_at: instant.optional().describe("Only for done tasks"),
    },
    handler: async (a) => {
      const id = await svc.resolveTaskId(a.task);
      const task = await svc.updateTask(id, await taskPatch(a), ctx);
      return { data: task, link: taskLink(task) };
    },
  }),
  t({
    name: "move_task",
    description:
      "Same as drag & drop on the board: move to a column (backlog, todo, in_progress, done), optional 0-based position in the column, or another project. Sets started/completed like the UI.",
    input: {
      task: taskRef,
      status: status.describe("Target column"),
      position: z.number().int().min(0).optional().describe("0 = top; default end of column"),
      project: projectRef.optional().describe("Move to another project"),
    },
    handler: async (a) => {
      const id = await svc.resolveTaskId(a.task);
      const projectId = a.project != null ? await svc.resolveProjectId(a.project) : undefined;
      const task = await svc.moveTask(id, { status: a.status, position: a.position, projectId }, ctx);
      return { data: task, link: taskLink(task) };
    },
  }),
  t({
    name: "complete_task",
    description: "Mark a task done (like ticking its checkbox).",
    input: { task: taskRef },
    handler: async (a) => {
      const task = await svc.completeTask(await svc.resolveTaskId(a.task), ctx);
      return { data: task, link: taskLink(task) };
    },
  }),
  t({
    name: "reopen_task",
    description: "Move a done task back to a column (default todo); clears its completed date.",
    input: { task: taskRef, status: z.enum(["backlog", "todo", "in_progress"]).optional() },
    handler: async (a) => {
      const task = await svc.reopenTask(await svc.resolveTaskId(a.task), ctx, a.status ?? "todo");
      return { data: task, link: taskLink(task) };
    },
  }),
  t({
    name: "delete_task",
    description: "Delete a task with its checklist. Needs confirm: true.",
    input: { task: taskRef },
    destructive: true,
    preview: async (a) => {
      const task = await svc.getTask(await svc.resolveTaskId(a.task));
      return {
        data: { task: { id: task.id, title: task.title, status: task.status, project: task.projectName }, alsoDeletes: { checklistItems: task.checklist.length } },
        link: task.link,
      };
    },
    handler: async (a) => {
      const snap = await svc.deleteTask(await svc.resolveTaskId(a.task), ctx);
      return {
        data: { deleted: { id: snap.task.id, title: snap.task.title } },
        link: snap.task.projectId ? `/projects/${snap.task.projectId}` : "/projects",
      };
    },
  }),

  /* ---- checklist & links ---- */
  t({
    name: "add_checklist_item",
    description: "Add a sub-to-do to a task's checklist.",
    input: { task: taskRef, text: z.string().min(1) },
    handler: async (a) => {
      const id = await svc.resolveTaskId(a.task);
      const item = await svc.addChecklistItem(id, a.text, ctx);
      return { data: { item, progress: await svc.checklistProgress(id) } };
    },
  }),
  t({
    name: "toggle_checklist_item",
    description: "Check or uncheck a checklist item (item id from get_task). Omit done to flip it.",
    input: { item_id: z.number().int(), done: z.boolean().optional() },
    handler: async (a) => {
      const item = await svc.toggleChecklistItem(a.item_id, a.done, ctx);
      return { data: { item, progress: await svc.checklistProgress(item.taskId) } };
    },
  }),
  t({
    name: "delete_checklist_item",
    description: "Remove a checklist item (item id from get_task). Needs confirm: true.",
    input: { item_id: z.number().int() },
    destructive: true,
    preview: async (a) => {
      const [item] = await db.select().from(taskChecklistItems).where(eq(taskChecklistItems.id, a.item_id));
      if (!item) return { error: `No checklist item ${a.item_id}. Call get_task for item ids.` };
      const task = await svc.getTask(item.taskId);
      return { data: { item: { id: item.id, text: item.text, done: item.done }, task: { id: task.id, title: task.title } }, link: task.link };
    },
    handler: async (a) => {
      const item = await svc.deleteChecklistItem(a.item_id, ctx);
      return { data: { deleted: item, progress: await svc.checklistProgress(item.taskId) } };
    },
  }),
  t({
    name: "link_task",
    description: "Link a task to a mail, calendar event, news item or book by its id (target_id null removes the link).",
    input: { task: taskRef, kind: z.enum(["mail", "event", "news", "book"]), target_id: z.number().int().nullable() },
    handler: async (a) => {
      const task = await svc.linkTask(await svc.resolveTaskId(a.task), a.kind, a.target_id, ctx);
      return { data: { id: task.id, links: await svc.taskLinks(task) }, link: taskLink(task) };
    },
  }),
  t({
    name: "get_activity",
    description: "Activity log (newest first), filter by project and actor (user, claude_mcp, system).",
    input: {
      project: projectRef.optional(),
      actor: z.enum(["user", "claude_mcp", "system"]).optional(),
      limit: z.number().int().min(1).max(500).optional(),
    },
    readOnly: true,
    handler: async (a) => {
      const projectId = a.project != null ? await svc.resolveProjectId(a.project) : undefined;
      const rows = await svc.getActivity({ projectId, actor: a.actor, limit: a.limit });
      return {
        data: rows.map((r) => ({
          at: r.createdAt,
          project: r.projectName,
          text: r.text,
          field: r.field,
          old: r.oldValue,
          new: r.newValue,
          actor: r.actorLabel,
        })),
        link: projectId ? `/projects/${projectId}` : undefined,
      };
    },
  }),
  t({
    // VITA-117: "send me a message right now". Scheduled "remind me" requests use the Reminders tools.
    name: "notify_me",
    description:
      "Send the owner a message right now (task notifications channel setup: mail, WhatsApp via CallMeBot or Telegram). " +
      "Without `channel` it goes by mail. For something later (\"remind me at 9\"), create a reminder instead.",
    input: {
      text: z.string().min(1).max(1000).describe("Message text"),
      channel: z.enum(["mail", "whatsapp", "telegram"]).optional().describe("Defaults to mail; falls back to mail if the channel is not set up"),
      link: z.string().optional().describe('Optional deep link, e.g. "/projects/3"'),
    },
    handler: async ({ text, channel, link }) => {
      const r = await notify({
        type: "message",
        title: text.length > 80 ? `${text.slice(0, 77)}…` : text,
        body: text,
        shortText: text,
        link,
        channel,
        urgent: true,
      });
      if (!r.queued.length) return { error: r.skipped ?? "Nothing was sent." };
      await processQueue(new Date());
      return { data: { sent: true, channel: r.queued[0].channel }, link: "/?settings=notifications" };
    },
  }),
];
