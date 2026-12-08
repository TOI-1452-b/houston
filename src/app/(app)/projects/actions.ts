"use server";
// Server actions for the Projects pages. Same service functions as the MCP tools, actor "user".
import { refresh } from "next/cache";
import { setSetting } from "@/lib/settings";
import * as svc from "@/server/projects";

const ctx = { actor: "user" as const };
export type ActionResult<T = unknown> = { ok: true; data: T } | { ok: false; error: string };

async function run<T>(fn: () => Promise<T>, doRefresh = true): Promise<ActionResult<T>> {
  try {
    const data = await fn();
    if (doRefresh) refresh();
    return { ok: true, data: JSON.parse(JSON.stringify(data ?? null)) as T };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/* ---- tasks ---- */

export async function createTaskAction(input: svc.TaskInput & { title: string }) {
  return run(() => svc.createTask(input, ctx));
}

export async function updateTaskAction(id: number, patch: svc.TaskInput) {
  return run(() => svc.updateTask(id, patch, ctx));
}

export async function moveTaskAction(id: number, status: svc.TaskStatus, position?: number) {
  return run(() => svc.moveTask(id, { status, position }, ctx));
}

/**
 * Tick / untick a task. Ticking returns where the task was (`prev`), so undo can put it back
 * into the same column and position instead of always "To do".
 */
export async function completeTaskAction(id: number, done: boolean, restore?: { status: svc.TaskStatus; position: number }) {
  return run(async () => {
    if (!done) return { prev: null, task: await (restore ? svc.moveTask(id, restore, ctx) : svc.reopenTask(id, ctx)) };
    const cur = await svc.getTask(id);
    const prev = cur && cur.status !== "done" ? { status: cur.status as svc.TaskStatus, position: cur.position } : null;
    return { prev, task: await svc.completeTask(id, ctx) };
  });
}

export async function deleteTaskAction(id: number) {
  return run(() => svc.deleteTask(id, ctx));
}

export async function restoreTaskAction(snap: svc.TaskSnapshot) {
  return run(() => svc.restoreTask(snap, ctx));
}

export async function linkTaskAction(id: number, kind: svc.LinkKind, targetId: number | null) {
  return run(() => svc.linkTask(id, kind, targetId, ctx));
}

/* ---- checklist ---- */

export async function addChecklistAction(taskId: number, text: string) {
  return run(() => svc.addChecklistItem(taskId, text, ctx));
}

export async function toggleChecklistAction(itemId: number, done: boolean) {
  return run(() => svc.toggleChecklistItem(itemId, done, ctx));
}

export async function deleteChecklistAction(itemId: number) {
  return run(() => svc.deleteChecklistItem(itemId, ctx));
}

/* ---- milestones ---- */

export async function createMilestoneAction(projectId: number, input: svc.MilestoneInput & { name: string }) {
  return run(() => svc.createMilestone(projectId, input, ctx));
}

export async function updateMilestoneAction(id: number, patch: svc.MilestoneInput) {
  return run(() => svc.updateMilestone(id, patch, ctx));
}

export async function setMilestoneStatusAction(id: number, status: "planned" | "in_progress" | "done") {
  return run(() => svc.setMilestoneStatus(id, status, ctx));
}

export async function deleteMilestoneAction(id: number) {
  return run(() => svc.deleteMilestone(id, ctx));
}

/* ---- projects ---- */

export async function createProjectAction(input: svc.ProjectInput & { name: string }) {
  return run(() => svc.createProject(input, ctx));
}

export async function updateProjectAction(id: number, patch: svc.ProjectInput) {
  return run(() => svc.updateProject(id, patch, ctx));
}

export async function archiveProjectAction(id: number, archived: boolean) {
  return run(() => svc.archiveProject(id, archived, ctx));
}

export async function deleteProjectAction(id: number) {
  return run(() => svc.deleteProject(id, ctx));
}

/** Activity card open/closed, remembered per user (single-user app: one setting). */
/** "Load more" for the activity list (VITA-118 §3): the next page of entries for one project. */
export async function loadActivityAction(projectId: number, limit: number) {
  return run(async () => {
    const rows = await svc.getActivity({ projectId, limit: Math.min(limit, 500) });
    return rows.map((a) => ({ id: a.id, text: a.text, createdAt: a.createdAt, actorLabel: a.actorLabel }));
  }, false);
}

export async function setActivityOpenAction(open: boolean) {
  return run(() => setSetting("projects.activityOpen", open), false);
}
