// Pure morning digest pieces (unit-tested; no database).
import { parseHHMM, zonedParts } from "@/server/reminders/lib/time";

export type DayCounts = {
  events: number;
  tasks: number;
  overdue: number;
  reminders: number;
  /** Next timed thing today (event or reminder), e.g. { time: "09:30", title: "Standup" }. */
  next?: { time: string; title: string } | null;
};

export type DigestMessage = { title: string; body: string | null; shortText: string };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** null when nothing is on (no message on empty days). */
export function buildDigest(c: DayCounts): DigestMessage | null {
  const parts = [
    c.events ? plural(c.events, "event") : null,
    c.tasks ? plural(c.tasks, "task") : null,
    c.reminders ? plural(c.reminders, "reminder") : null,
  ].filter(Boolean) as string[];
  if (c.overdue) parts.push(`${c.overdue} overdue`);
  if (!parts.length) return null;
  const title = `Today: ${parts.join(", ")}`;
  return { title, body: c.next ? `First up: ${c.next.time} ${c.next.title}` : null, shortText: title };
}

/** The digest goes out in the two hours after its time (the daily key makes it once). */
export function inDigestWindow(now: Date, tz: string, digestTime: string) {
  const dt = parseHHMM(digestTime);
  if (!dt) return false;
  const p = zonedParts(now, tz);
  const minutes = p.h * 60 + p.mi;
  const target = dt.h * 60 + dt.mi;
  return minutes >= target && minutes < target + 120;
}

