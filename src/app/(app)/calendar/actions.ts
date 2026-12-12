"use server";
// Server actions for the Calendar page. Thin wrappers over src/server/calendar (same engine as MCP).
import { assertOwnerOrDevBypass } from "@/server/auth/session";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { calendarTargetRules } from "@/db/schema";
import { connectIcloud, connectProton } from "@/server/calendar/accounts";
import {
  blockTimeForTask,
  createEvent,
  deleteEvent,
  findFreeTime,
  getEvent,
  moveEvent,
  respondToEvent,
  unblockTask,
  updateCalendar,
  updateEvent,
  type EventDetail,
} from "@/server/calendar/events";
import { deleteBlockerRule, setBlockerRule } from "@/server/calendar/blockers";
import { retryEvent } from "@/server/calendar/outbox";
import { syncAccount } from "@/server/calendar/sync";
import { savePrefs, type CalendarPrefs } from "@/server/calendar/config";
import type { FreeSlot } from "@/server/calendar/pure";
import type { Attendee } from "@/db/schema/calendar";

export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

async function run<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    const data = await fn();
    revalidatePath("/calendar");
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export type EventForm = {
  title: string;
  start: string;
  end: string;
  allDay?: boolean;
  location?: string;
  notes?: string;
  videoLink?: string;
  attendees?: Attendee[];
  calendarId?: number | null;
  notifyAttendees?: boolean;
};

export async function createEventAction(f: EventForm) {
  await assertOwnerOrDevBypass();
  return run(async () => {
    const r = await createEvent({ ...f, start: new Date(f.start), end: new Date(f.end) }, "user");
    return { id: r.event.id };
  });
}

export async function updateEventAction(id: number, f: Partial<EventForm> & { occurrenceStart?: string }) {
  await assertOwnerOrDevBypass();
  return run(async () => {
    await updateEvent(
      id,
      {
        ...f,
        start: f.start ? new Date(f.start) : undefined,
        end: f.end ? new Date(f.end) : undefined,
        occurrenceStart: f.occurrenceStart ? new Date(f.occurrenceStart) : undefined,
      },
      "user",
    );
    if (f.calendarId) await moveEvent(id, f.calendarId, { notifyAttendees: f.notifyAttendees }, "user");
  });
}

export async function deleteEventAction(id: number, notifyAttendees = false) {
  await assertOwnerOrDevBypass();
  return run(() => deleteEvent(id, { notifyAttendees }, "user"));
}

export async function moveEventAction(id: number, calendarId: number, notifyAttendees = false) {
  await assertOwnerOrDevBypass();
  return run(async () => {
    const r = await moveEvent(id, calendarId, { notifyAttendees }, "user");
    return { id: r.event.id, mode: r.mode };
  });
}

export async function respondAction(id: number, response: "accepted" | "declined" | "tentative") {
  await assertOwnerOrDevBypass();
  return run(() => respondToEvent(id, response));
}

export async function retryEventAction(id: number) {
  await assertOwnerOrDevBypass();
  return run(() => retryEvent(id));
}

export async function getEventAction(id: number): Promise<EventDetail | null> {
  await assertOwnerOrDevBypass();
  return getEvent(id);
}

export async function updateCalendarAction(id: number, patch: { alias?: string | null; color?: string; visible?: boolean; enabled?: boolean; isDefaultTarget?: boolean }) {
  await assertOwnerOrDevBypass();
  return run(() => updateCalendar(id, patch));
}

export async function syncNowAction(accountId: number) {
  await assertOwnerOrDevBypass();
  return run(async () => {
    const r = await syncAccount(accountId, { refreshList: true });
    if ("error" in r && r.error) throw new Error(r.error);
  });
}

export async function connectIcloudAction(input: { label?: string; username: string; password: string }) {
  await assertOwnerOrDevBypass();
  return run(() => connectIcloud(input).then(async (id) => void (await syncAccount(id))));
}

export async function connectProtonAction(input: { label?: string; url: string }) {
  await assertOwnerOrDevBypass();
  return run(() => connectProton(input).then(async (id) => void (await syncAccount(id))));
}

export async function findTimeAction(opts: { durationMin: number; from: string; to: string; workHoursOnly: boolean }): Promise<ActionResult<FreeSlot[]>> {
  await assertOwnerOrDevBypass();
  try {
    return { ok: true, data: await findFreeTime({ ...opts, from: new Date(opts.from), to: new Date(opts.to), limit: 40 }) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function blockTaskAction(taskId: number, start: string | null, durationMin?: number) {
  await assertOwnerOrDevBypass();
  return run(async () => {
    const r = await blockTimeForTask(taskId, { start: start ? new Date(start) : undefined, durationMin }, "user");
    return { id: r.event.id, start: r.event.startsAt.toISOString() };
  });
}

export async function unblockTaskAction(taskId: number) {
  await assertOwnerOrDevBypass();
  return run(() => unblockTask(taskId));
}

export async function setBlockerRuleAction(input: { id?: number; sourceCalendarId: number; targetCalendarId: number; enabled?: boolean; workHoursOnly?: boolean; skipAllDay?: boolean }) {
  await assertOwnerOrDevBypass();
  return run(async () => void (await setBlockerRule(input)));
}

export async function deleteBlockerRuleAction(id: number) {
  await assertOwnerOrDevBypass();
  return run(() => deleteBlockerRule(id));
}

export async function saveTargetRulesAction(rules: { days: number[]; startMinute: number; endMinute: number; calendarId: number }[]) {
  await assertOwnerOrDevBypass();
  return run(async () => {
    for (const r of rules) {
      if (!(r.startMinute >= 0 && r.endMinute <= 1440 && r.startMinute < r.endMinute) || !r.days.length) throw new Error("Each rule needs days and a valid time range.");
    }
    await db.transaction(async (tx) => {
      await tx.delete(calendarTargetRules).where(eq(calendarTargetRules.position, calendarTargetRules.position));
      if (rules.length) await tx.insert(calendarTargetRules).values(rules.map((r, i) => ({ ...r, position: i })));
    });
  });
}

export async function savePrefsAction(p: Partial<Omit<CalendarPrefs, "tz">>) {
  await assertOwnerOrDevBypass();
  return run(() => savePrefs(p));
}
