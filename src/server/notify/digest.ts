// Morning digest as a short nudge: one line with what is on today, plus the first fixed thing.
// Not a summary; details are one tap away on the overview. Pure builder (unit-tested) + reader.
import { and, isNotNull, lt, ne } from "drizzle-orm";
import { db } from "@/db";
import { tasks } from "@/db/schema";
import { fmtTime, startOfLocalDay } from "@/server/reminders/lib/time";
import { todayTimeline } from "@/server/reminders/service";
import { getRange } from "@/server/calendar/events";
import type { DayCounts } from "./digest-core";

export * from "./digest-core";

/** Today's counts from tasks, reminders and the calendar (each source is optional). */
export async function readDayCounts(now: Date, tz: string): Promise<DayCounts> {
  const sod = startOfLocalDay(now, tz);
  const eod = startOfLocalDay(now, tz, 1);
  const open = ne(tasks.status, "done");
  const due = await db
    .select({ dueAt: tasks.dueAt })
    .from(tasks)
    .where(and(open, isNotNull(tasks.dueAt), lt(tasks.dueAt, eod)));
  const today = due.filter((t) => t.dueAt! >= sod).length;
  const overdue = due.length - today;

  const upcoming: { at: number; title: string }[] = [];
  let reminders = 0;
  try {
    const items = (await todayTimeline(now)).filter((r) => !r.past);
    reminders = items.length;
    upcoming.push(...items.map((r) => ({ at: new Date(r.at).getTime(), title: r.title })));
  } catch {
    // Reminders tables missing (fresh install): no reminders in the nudge.
  }

  let events = 0;
  try {
    const { occurrences } = await getRange({ from: sod, to: eod });
    const mine = occurrences.filter((o) => o.busyBlockerOf == null && o.myResponse !== "declined" && o.status !== "cancelled");
    events = mine.length;
    upcoming.push(...mine.filter((o) => !o.allDay).map((o) => ({ at: new Date(o.start).getTime(), title: o.title })));
  } catch {
    // No calendar connected or calendar tables missing: no events in the nudge.
  }

  const next = upcoming.filter((u) => u.at >= now.getTime() && u.at < eod.getTime()).sort((a, b) => a.at - b.at)[0];
  return {
    events,
    tasks: today,
    overdue,
    reminders,
    next: next ? { time: fmtTime(new Date(next.at), tz), title: next.title || "Untitled" } : null,
  };
}
