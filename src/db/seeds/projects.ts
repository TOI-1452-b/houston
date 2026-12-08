// Owned by milestone "4 · Projects & tasks". Sample data only (`pnpm db:seed --sample`), idempotent.
// Turns the first sample project into the design's example: milestone timeline (done / late / planned),
// tasks on the board with checklist, and one task created by Claude.
import { and, asc, eq } from "drizzle-orm";
import { db } from "../index";
import { milestones, projects, settings, taskChecklistItems, tasks } from "../schema";
import { addDays, dayInTz } from "../../server/projects/rules";
import { refreshAllProjectStatuses } from "../../server/projects/service";
import type { SeedFn } from "./index";

const MARKER = "projects.sampleSeeded";

export const seedProjects: SeedFn = async ({ sample }) => {
  if (!sample) return;
  const [done] = await db.select().from(settings).where(eq(settings.key, MARKER));
  if (done) return;
  const [p] = await db.select().from(projects).orderBy(asc(projects.sort), asc(projects.id)).limit(1);
  if (!p) return;

  const today = dayInTz(new Date());
  const d = (n: number) => addDays(today, n);
  const at = (n: number, h = 10) => new Date(`${d(n)}T${String(h).padStart(2, "0")}:00:00Z`);

  await db.update(projects).set({ progress: null, status: "building", statusManual: false }).where(eq(projects.id, p.id));
  const existing = await db.select().from(milestones).where(eq(milestones.projectId, p.id));
  const approval = existing[0];
  const created = await db
    .insert(milestones)
    .values([
      { projectId: p.id, name: "Lists & schema", startDate: d(-35), targetDate: d(-28), completedAt: at(-28), position: 0 },
      { projectId: p.id, name: "Request form", startDate: d(-27), targetDate: d(-14), completedAt: at(-14), position: 1 },
      { projectId: p.id, name: "Notifications", startDate: d(1), targetDate: d(9), position: 3 },
      { projectId: p.id, name: "Go-live", startDate: d(10), targetDate: d(31), position: 4 },
    ])
    .returning();
  if (approval)
    await db
      .update(milestones)
      .set({ startDate: d(-13), targetDate: d(-2), position: 2, description: "Approvals for requests, with escalation after 48 h." })
      .where(eq(milestones.id, approval.id));

  const [lists, form, notif, golive] = created;
  const ts = await db.select().from(tasks).where(eq(tasks.projectId, p.id)).orderBy(asc(tasks.position));
  // Spread the existing sample tasks over milestones; mark one as created by Claude.
  for (const [i, t] of ts.entries()) {
    const ms = [approval?.id, notif.id, golive.id, form.id][i % 4] ?? null;
    await db
      .update(tasks)
      .set({
        milestoneId: ms,
        createdBy: i === 1 ? "claude_mcp" : "user",
        source: i === 1 ? "mcp" : "ui",
        startedAt: t.status === "in_progress" ? at(-2) : null,
        description: i === 0 ? "Check every open request; escalate to the deal lead after **48 h**." : null,
        estimateMinutes: i === 0 ? 360 : null,
      })
      .where(and(eq(tasks.id, t.id)));
  }
  await db.insert(tasks).values([
    { projectId: p.id, milestoneId: lists.id, title: "Status column on request list", status: "done", position: 9, completedAt: at(-30), priority: "medium" },
    { projectId: p.id, milestoneId: form.id, title: "Deal picker in form", status: "done", position: 10, completedAt: at(-15), priority: "low" },
  ]);
  if (ts[0])
    await db.insert(taskChecklistItems).values([
      { taskId: ts[0].id, text: "Approver matrix", done: true, doneAt: at(-3), position: 0 },
      { taskId: ts[0].id, text: "Flow for single approver", done: true, doneAt: at(-1), position: 1 },
      { taskId: ts[0].id, text: "Escalation after 48 h", position: 2 },
      { taskId: ts[0].id, text: "Test with sample deal", position: 3 },
    ]);

  await refreshAllProjectStatuses();
  await db.insert(settings).values({ key: MARKER, value: true }).onConflictDoNothing();
};
