"use server";
// Server actions for the Projects pages. Same service functions as the MCP tools, actor "user".
import { assertOwnerOrDevBypass } from "@/server/auth/session";
import { refresh } from "next/cache";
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
  await assertOwnerOrDevBypass();
  return run(() => svc.createTask(input, ctx));
}

export async function updateTaskAction(id: number, patch: svc.TaskInput) {
  await assertOwnerOrDevBypass();
  return run(() => svc.updateTask(id, patch, ctx));
}

export async function moveTaskAction(
  id: number,
  status: svc.TaskStatus,
  position?: number,
  restore?: { startedAt: string | null; completedAt: string | null },
) {
  await assertOwnerOrDevBypass();
  return run(() => svc.moveTask(id, { status, position, restore }, ctx));
}

/**
 * Tick / untick a task. Ticking returns where the task was (`prev`), so undo can put it back
 * into the same column and position instead of always "To do".
 */
export async function completeTaskAction(id: number, done: boolean, restore?: { status: svc.TaskStatus; position: number }) {
  await assertOwnerOrDevBypass();
  return run(async () => {
    if (!done) return { prev: null, task: await (restore ? svc.moveTask(id, restore, ctx) : svc.reopenTask(id, ctx)) };
    const cur = await svc.getTask(id);
    const prev = cur && cur.status !== "done" ? { status: cur.status as svc.TaskStatus, position: cur.position } : null;
    return { prev, task: await svc.completeTask(id, ctx) };
  });
}

export async function deleteTaskAction(id: number) {
  await assertOwnerOrDevBypass();
  return run(() => svc.deleteTask(id, ctx));
}

export async function restoreTaskAction(snap: svc.TaskSnapshot) {
  await assertOwnerOrDevBypass();
  return run(() => svc.restoreTask(snap, ctx));
}

export async function linkTaskAction(id: number, kind: svc.LinkKind, targetId: number | null) {
  await assertOwnerOrDevBypass();
  return run(() => svc.linkTask(id, kind, targetId, ctx));
}

/* ---- checklist ---- */

export async function addChecklistAction(taskId: number, text: string) {
  await assertOwnerOrDevBypass();
  return run(() => svc.addChecklistItem(taskId, text, ctx));
}

export async function toggleChecklistAction(itemId: number, done: boolean) {
  await assertOwnerOrDevBypass();
  return run(() => svc.toggleChecklistItem(itemId, done, ctx));
}

export async function deleteChecklistAction(itemId: number) {
  await assertOwnerOrDevBypass();
  return run(() => svc.deleteChecklistItem(itemId, ctx));
}

/* ---- milestones ---- */

export async function createMilestoneAction(projectId: number, input: svc.MilestoneInput & { name: string }) {
  await assertOwnerOrDevBypass();
  return run(() => svc.createMilestone(projectId, input, ctx));
}

export async function updateMilestoneAction(id: number, patch: svc.MilestoneInput) {
  await assertOwnerOrDevBypass();
  return run(() => svc.updateMilestone(id, patch, ctx));
}

export async function setMilestoneStatusAction(id: number, status: "planned" | "in_progress" | "done") {
  await assertOwnerOrDevBypass();
  return run(() => svc.setMilestoneStatus(id, status, ctx));
}

export async function deleteMilestoneAction(id: number) {
  await assertOwnerOrDevBypass();
  return run(() => svc.deleteMilestone(id, ctx));
}

/* ---- projects ---- */

export async function createProjectAction(input: svc.ProjectInput & { name: string }) {
  await assertOwnerOrDevBypass();
  return run(() => svc.createProject(input, ctx));
}

export async function updateProjectAction(id: number, patch: svc.ProjectInput) {
  await assertOwnerOrDevBypass();
  return run(() => svc.updateProject(id, patch, ctx));
}

export async function archiveProjectAction(id: number, archived: boolean) {
  await assertOwnerOrDevBypass();
  return run(() => svc.archiveProject(id, archived, ctx));
}

export async function deleteProjectAction(id: number) {
  await assertOwnerOrDevBypass();
  return run(() => svc.deleteProject(id, ctx));
}

/** "Load more" for the activity list (VITA-118 §3): the next page of entries for one project. */
export async function loadActivityAction(projectId: number, limit: number) {
  await assertOwnerOrDevBypass();
  return run(async () => {
    const rows = await svc.getActivity({ projectId, limit: Math.min(limit, 500) });
    return rows.map((a) => ({ id: a.id, text: a.text, createdAt: a.createdAt, actorLabel: a.actorLabel }));
  }, false);
}
