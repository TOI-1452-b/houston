import { describe, expect, it } from "vitest";
import { obsoleteReason, planBatches, QUEUE_STALE_MS } from "./plan";

const now = new Date("2026-12-08T08:00:00Z");
const due = "2026-12-08T08:00:00.000Z";
const row = (over: Partial<Parameters<typeof obsoleteReason>[0]> = {}) => ({
  id: 1,
  type: "reminder",
  reminderId: 5,
  scheduledFor: now,
  actions: [{ kind: "reminder", id: 5, occ: due, due }],
  ...over,
});
const rem = { id: 5, status: "active", paused: false, dueAt: new Date(due) };

describe("planBatches", () => {
  it("batches everything due on one channel into one message, tests go alone", () => {
    const rows = [
      { id: 1, type: "reminder" },
      { id: 2, type: "test" },
      { id: 3, type: "reminder" },
      { id: 4, type: "urgent_news" },
    ];
    expect(planBatches(rows).map((b) => b.map((r) => r.id))).toEqual([[2], [1, 3, 4]]);
  });
  it("splits large batches instead of dropping rows", () => {
    const rows = Array.from({ length: 23 }, (_, i) => ({ id: i, type: "reminder" }));
    expect(planBatches(rows).map((b) => b.length)).toEqual([10, 10, 3]);
  });
});

describe("obsoleteReason", () => {
  it("keeps valid alerts", () => {
    expect(obsoleteReason(row(), rem, now)).toBeNull();
    expect(obsoleteReason(row({ type: "digest", reminderId: null, actions: null }), null, now)).toBeNull();
  });
  it("drops alerts of deleted, done, paused or snoozed reminders (e.g. held for quiet hours)", () => {
    expect(obsoleteReason(row(), null, now)).toMatch(/deleted/);
    expect(obsoleteReason(row(), { ...rem, status: "done" }, now)).toMatch(/done/);
    expect(obsoleteReason(row(), { ...rem, paused: true }, now)).toMatch(/paused/);
    expect(obsoleteReason(row(), { ...rem, dueAt: new Date(now.getTime() + 3600000) }, now)).toMatch(/snoozed/);
  });
  it("drops queued rows of removed notification types", () => {
    for (const type of ["due_soon", "overdue", "project_at_risk", "task_by_claude"])
      expect(obsoleteReason(row({ type, reminderId: null, actions: null }), null, now)).toMatch(/removed/);
  });
  it("drops rows that waited too long (widget removed, worker off)", () => {
    expect(obsoleteReason(row({ scheduledFor: new Date(now.getTime() - QUEUE_STALE_MS - 1) }), rem, now)).toMatch(/too old/);
  });
});
