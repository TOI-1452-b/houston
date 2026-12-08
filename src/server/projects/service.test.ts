// Service layer against a real Postgres. Runs only when PROJECTS_TEST_DATABASE_URL is set
// (a throwaway database with the schema pushed), e.g.
//   PROJECTS_TEST_DATABASE_URL=postgres://houston:houston@localhost:5433/houston_projects_test pnpm test
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const url = process.env.PROJECTS_TEST_DATABASE_URL;

describe.skipIf(!url)("projects service (db)", () => {
  let svc: typeof import("./service");
  let schema: typeof import("@/db/schema");
  let db: typeof import("@/db").db;
  const user = { actor: "user" as const };
  const mcp = { actor: "claude_mcp" as const };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ db } = await import("@/db"));
    schema = await import("@/db/schema");
    svc = await import("./service");
    await db.delete(schema.activity);
    await db.delete(schema.tasks);
    await db.delete(schema.milestones);
    await db.delete(schema.projects);
  });
  afterAll(async () => {
    const g = globalThis as unknown as { __pg?: { end: () => Promise<void> } };
    await g.__pg?.end();
  });

  it("moveTask reorders both columns and sets timestamps like the board", async () => {
    const p = await svc.createProject({ name: "Board test" }, user);
    const a = await svc.createTask({ title: "A", projectId: p.id }, user);
    const b = await svc.createTask({ title: "B", projectId: p.id }, user);
    const c = await svc.createTask({ title: "C", projectId: p.id }, user);
    expect([a.position, b.position, c.position]).toEqual([0, 1, 2]);

    const moved = await svc.moveTask(a.id, { status: "done", position: 0 }, user);
    expect(moved.status).toBe("done");
    expect(moved.completedAt).toBeInstanceOf(Date);
    const todo = await svc.listTasks({ projectId: p.id, status: "todo" });
    expect(todo.map((t) => [t.title, t.position])).toEqual([
      ["B", 0],
      ["C", 1],
    ]);

    // Reorder within a column.
    await svc.moveTask(c.id, { status: "todo", position: 0 }, user);
    const todo2 = (await svc.getProject(p.id)).tasks.filter((t) => t.status === "todo");
    expect(todo2.map((t) => t.title)).toEqual(["C", "B"]);

    // Out of Done clears completed; In progress sets started once.
    const back = await svc.moveTask(a.id, { status: "in_progress" }, mcp);
    expect(back.completedAt).toBeNull();
    expect(back.startedAt).toBeInstanceOf(Date);
    const started = back.startedAt!.getTime();
    await svc.moveTask(a.id, { status: "todo" }, user);
    const again = await svc.moveTask(a.id, { status: "in_progress" }, user);
    expect(again.startedAt!.getTime()).toBe(started);

    const act = await svc.getActivity({ projectId: p.id });
    expect(act.find((x) => x.actor === "claude_mcp")?.text).toBe('Task "A" moved to In progress');
    const doneEntry = act.find((x) => x.newValue === "Done");
    expect(doneEntry).toMatchObject({ field: "status", oldValue: "To do", text: 'Task "A" moved to Done' });
  });

  it("computes progress, behind plan and the at-risk switch", async () => {
    const p = await svc.createProject({ name: "Plan test" }, user);
    const m1 = await svc.createMilestone(p.id, { name: "One", targetDate: "2020-01-01" }, user);
    await svc.createMilestone(p.id, { name: "Two", targetDate: "2099-01-01" }, user);
    let d = await svc.getProject(p.id);
    expect(d.project.status).toBe("at_risk");
    expect(d.summary.behindDays).toBeGreaterThan(0);
    expect(d.kpis.progress).toBe(0);

    await svc.completeMilestone(m1.id, true, user);
    d = await svc.getProject(p.id);
    expect(d.kpis.progress).toBe(50);
    expect(d.summary.behindDays).toBe(0);
    expect(d.project.status).toBe("planning");
    expect(d.milestones[0].state).toBe("done");
    expect(d.activity.some((a) => a.actor === "system" && a.text === "Status changed to At risk")).toBe(true);

    // Manual status is respected.
    await svc.completeMilestone(m1.id, false, user);
    await svc.updateProject(p.id, { status: "building" }, user);
    expect((await svc.getProject(p.id)).project.status).toBe("building");
    await svc.updateProject(p.id, { status: "auto" }, user);
    expect((await svc.getProject(p.id)).project.status).toBe("at_risk");
  });

  it("checklist, delete with undo, links and audit stamps", async () => {
    const p = await svc.createProject({ name: "Detail test" }, user);
    const t = await svc.createTask({ title: "Detail", projectId: p.id, due: "2026-12-09 18:00" }, mcp);
    expect(t.createdBy).toBe("claude_mcp");
    expect(t.source).toBe("mcp");
    const i1 = await svc.addChecklistItem(t.id, "one", user);
    await svc.addChecklistItem(t.id, "two", user);
    await svc.toggleChecklistItem(i1.id, true, user);
    expect(await svc.checklistProgress(t.id)).toEqual({ done: 1, total: 2 });
    await svc.linkTask(t.id, "event", 42, user);
    const full = await svc.getTask(t.id);
    expect(full.updatedBy).toBe("user");
    expect(full.links[0]).toMatchObject({ kind: "event", id: 42 });
    expect(full.dueHasTime).toBe(true);

    const snap = await svc.deleteTask(t.id, user);
    await expect(svc.getTask(t.id)).rejects.toThrow();
    await svc.restoreTask(JSON.parse(JSON.stringify(snap)), user);
    const restored = await svc.getTask(t.id);
    expect(restored.checklistProgress).toEqual({ done: 1, total: 2 });
    expect(restored.createdBy).toBe("claude_mcp");

    const upd = await svc.updateTask(t.id, { due: "2026-12-10" }, user);
    expect(upd.dueHasTime).toBe(false);
    const act = await svc.getActivity({ projectId: p.id, limit: 1 });
    expect(act[0]).toMatchObject({ field: "due date" });
    expect(act[0].text).toContain("→ 10.12.2026");
  });

  it("resolves names and codes", async () => {
    const p = await svc.createProject({ name: "TT Combinator" }, user);
    expect(await svc.resolveProjectId("tt combinator")).toBe(p.id);
    expect(await svc.resolveProjectId(String(p.id))).toBe(p.id);
    const t = await svc.createTask({ title: "Unique title xyz", projectId: p.id }, user);
    expect(await svc.resolveTaskId(`TASK-${t.id}`)).toBe(t.id);
    expect(await svc.resolveTaskId("unique title")).toBe(t.id);
  });
});
