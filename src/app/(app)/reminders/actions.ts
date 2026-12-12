"use server";
// Server actions for the Reminders page and widget. All go through the service layer.
import { assertOwnerOrDevBypass } from "@/server/auth/session";
import { revalidatePath } from "next/cache";
import type { ReminderChannel, ReminderLink } from "@/db/schema/reminders";
import { parseWithFallback } from "@/server/reminders/ai-parse";
import {
  completeReminder,
  createReminder,
  deleteReminder,
  duplicateReminder,
  getReminder,
  getReminderRow,
  remindersVersion,
  restoreTiming,
  setPaused,
  snoozeReminder,
  timingSnapshot,
  updateReminder,
  type SnoozeSpec,
  type TimingSnapshot,
  type Via,
} from "@/server/reminders/service";
import { getTimeZone, sendNow, type Channel } from "@/server/notify";

type Result<T = unknown> = { ok: true; data?: T } | { ok: false; error: string };

async function run<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    const data = await fn();
    revalidatePath("/reminders", "layout");
    revalidatePath("/");
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export type QuickParse = { title: string; startAt: string; rrule: string | null; chip: string; alerts: number[]; channels?: ReminderChannel[]; source: "local" | "ai" };

export async function parseQuickAdd(text: string): Promise<QuickParse | null> {
  await assertOwnerOrDevBypass();
  if (!text.trim()) return null;
  const tz = await getTimeZone();
  const p = await parseWithFallback(text, tz);
  return p ? { ...p, startAt: p.startAt.toISOString() } : null;
}

export async function quickAdd(text: string): Promise<Result<{ id: number }>> {
  await assertOwnerOrDevBypass();
  return run(async () => {
    const tz = await getTimeZone();
    const p = await parseWithFallback(text, tz);
    if (!p) throw new Error('Could not find a time. Try "tomorrow at 9 call the bank".');
    const r = await createReminder({ title: p.title, startAt: p.startAt, rrule: p.rrule, alerts: p.alerts, channels: p.channels, timeZone: tz });
    return { id: r.id };
  });
}

export type ReminderForm = {
  title: string;
  message: string | null;
  /** Timing is only sent when it changed: sending it recalculates the due time (and ends a snooze). */
  startAt?: string; // ISO instant
  timeZone?: string;
  rrule?: string | null;
  channels: ReminderChannel[];
  alerts: number[];
  nagEveryMinutes: number | null;
  nagMax: number | null;
  alwaysSend: boolean;
  link: ReminderLink | null;
};

export async function saveReminder(id: number, f: ReminderForm): Promise<Result> {
  await assertOwnerOrDevBypass();
  return run(() =>
    updateReminder(id, { ...f, startAt: f.startAt ? new Date(f.startAt) : undefined }, "user").then(() => undefined),
  );
}

export async function createBlankReminder(): Promise<Result<{ id: number }>> {
  await assertOwnerOrDevBypass();
  return run(async () => {
    const start = new Date(Math.ceil((Date.now() + 3600000) / 3600000) * 3600000);
    const r = await createReminder({ title: "New reminder", startAt: start });
    return { id: r.id };
  });
}

/** What Done / Snooze hand back to the page: the state before (for Undo) and the new due time. */
export type TimingResult = { before: TimingSnapshot; dueAt: string | null; done: boolean };

async function before(id: number): Promise<TimingSnapshot> {
  const r = await getReminderRow(id);
  if (!r) throw new Error(`Reminder ${id} not found.`);
  return timingSnapshot(r);
}

export async function completeAction(id: number, via: Via = "page"): Promise<Result<TimingResult>> {
  await assertOwnerOrDevBypass();
  return run(async () => {
    const prev = await before(id);
    const row = await completeReminder(id, "user", via);
    return { before: prev, dueAt: row.dueAt?.toISOString() ?? null, done: row.status === "done" };
  });
}

export async function snoozeAction(
  id: number,
  spec: { preset?: SnoozeSpec["preset"]; until?: string; minutes?: number },
  via: Via = "page",
): Promise<Result<TimingResult>> {
  await assertOwnerOrDevBypass();
  return run(async () => {
    const prev = await before(id);
    const until = spec.until ? new Date(spec.until) : undefined;
    const row = await snoozeReminder(id, { preset: spec.preset, minutes: spec.minutes, until }, "user", via);
    return { before: prev, dueAt: row.dueAt?.toISOString() ?? null, done: false };
  });
}

/** Undo of Done / Snooze from the page's toast. */
export async function undoTimingAction(id: number, snapshot: TimingSnapshot) {
  await assertOwnerOrDevBypass();
  return run(() => restoreTiming(id, snapshot, "user", "page").then(() => undefined));
}

export async function pauseAction(id: number, paused: boolean) {
  await assertOwnerOrDevBypass();
  return run(() => setPaused(id, paused, "user", "page").then(() => undefined));
}

export async function duplicateAction(id: number) {
  await assertOwnerOrDevBypass();
  return run(async () => ({ id: (await duplicateReminder(id)).id }));
}

export async function deleteAction(id: number) {
  await assertOwnerOrDevBypass();
  return run(() => deleteReminder(id).then(() => undefined));
}

export async function testSendAction(id: number, channel: Channel) {
  await assertOwnerOrDevBypass();
  return run(async () => {
    const r = await getReminder(id);
    if (!r) throw new Error("Reminder not found.");
    await sendNow(channel, {
      type: "test",
      title: r.reminder.title,
      body: `Test · due ${r.reminder.whenText}`,
      link: `/reminders/${id}`,
      actions: [{ kind: "reminder", id }],
      reminderId: id,
    });
  });
}

/** Polled by the page so changes from Telegram / mail / MCP show up within seconds. */
export async function versionAction(): Promise<string> {
  await assertOwnerOrDevBypass();
  return remindersVersion();
}
