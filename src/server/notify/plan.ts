// Pure queue decisions (unit-tested): which rows go out together, and which queued
// reminder rows are obsolete because the reminder changed after they were queued.

/** Types removed from Settings › Notifications (Dec 2026); rows still queued are skipped. */
export const REMOVED_TYPES: readonly string[] = ["due_soon", "overdue", "project_at_risk", "task_by_claude"];

/** Rows older than this are not sent any more (e.g. the module was off for a while). */
export const QUEUE_STALE_MS = 6 * 3600 * 1000;

type PlanRow = {
  id: number;
  type: string;
  reminderId: number | null;
  scheduledFor: Date;
  actions: { kind: string; id: number; occ?: string; due?: string }[] | null;
};

/**
 * Rows of one channel that are due together go out as one message (max 10 per batch).
 * Tests and direct messages always go alone.
 */
export function planBatches<R extends Pick<PlanRow, "type">>(rows: R[], max = 10): R[][] {
  const singles = rows.filter((r) => r.type === "test" || r.type === "message");
  const batchable = rows.filter((r) => !singles.includes(r));
  const out: R[][] = singles.map((r) => [r]);
  for (let i = 0; i < batchable.length; i += max) out.push(batchable.slice(i, i + max));
  return out;
}

type ReminderState = { id: number; status: string; paused: boolean; dueAt: Date | null };

/**
 * Why a queued row must not be sent any more, or null when it is still valid.
 * A reminder alert is obsolete when the reminder was deleted, done, paused, or its due
 * time moved (snoozed / completed occurrence) after the alert was queued, e.g. while it
 * was held for quiet hours.
 */
export function obsoleteReason(row: PlanRow, reminder: ReminderState | null | undefined, now: Date): string | null {
  if (REMOVED_TYPES.includes(row.type)) return "Not sent: this notification type was removed";
  if (now.getTime() - row.scheduledFor.getTime() > QUEUE_STALE_MS) return "Not sent: too old (worker or Reminders widget was off)";
  if (row.type !== "reminder" || !row.reminderId) return null;
  if (!reminder) return "Not sent: reminder was deleted";
  if (reminder.status === "done") return "Not sent: reminder was already done";
  if (reminder.paused) return "Not sent: reminder is paused";
  const a = row.actions?.find((x) => x.kind === "reminder");
  const due = a?.due ?? a?.occ;
  if (due && reminder.dueAt && reminder.dueAt.toISOString() !== due) return "Not sent: reminder was snoozed or moved";
  return null;
}
