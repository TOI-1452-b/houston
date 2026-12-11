// Pure scheduling decisions for one reminder (unit-tested). The worker turns the result
// into queue rows; keys make every alert idempotent.
import { quietHoursEnd } from "./lib/time";

export const STALE_MS = 6 * 3600 * 1000;

export type SchedInput = {
  id: number;
  dueAt: Date;
  occurrenceAt: Date | null;
  alerts: number[];
  alwaysSend: boolean;
  nagEveryMinutes: number | null;
  nagMax: number | null;
  reactedAt: Date | null;
  createdAt: Date;
};

export type DueAlert = { key: string; kind: "alert" | "nag"; offset: number; fireAt: Date; sendAt: Date };

export function dueAlerts(
  r: SchedInput,
  now: Date,
  q: { tz: string; quietStart: string; quietEnd: string },
): DueAlert[] {
  const out: DueAlert[] = [];
  const due = r.dueAt.getTime();
  const snoozed = !!r.occurrenceAt && r.occurrenceAt.getTime() !== due;
  const offsets = snoozed ? [0] : [...new Set(r.alerts.length ? r.alerts : [0])];
  const hold = (t: Date) => (r.alwaysSend ? t : quietHoursEnd(t, q.tz, q.quietStart, q.quietEnd));
  const base = `rem:${r.id}:${r.dueAt.toISOString()}`;
  for (const off of offsets) {
    const fireAt = new Date(due - off * 60000);
    if (off > 0 && (fireAt.getTime() < r.createdAt.getTime() || now.getTime() >= due)) continue;
    const sendAt = hold(fireAt);
    if (sendAt.getTime() > now.getTime() || now.getTime() - sendAt.getTime() > STALE_MS) continue;
    out.push({ key: `${base}:a${off}`, kind: "alert", offset: off, fireAt, sendAt });
  }
  if (r.nagEveryMinutes && r.nagMax && !r.reactedAt && now.getTime() >= due) {
    const k = Math.min(Math.floor((now.getTime() - due) / (r.nagEveryMinutes * 60000)), r.nagMax);
    if (k >= 1) {
      const fireAt = new Date(due + k * r.nagEveryMinutes * 60000);
      const sendAt = hold(fireAt);
      if (sendAt.getTime() <= now.getTime() && now.getTime() - sendAt.getTime() <= STALE_MS)
        out.push({ key: `${base}:n${k}`, kind: "nag", offset: k, fireAt, sendAt });
    }
  }
  return out;
}

/**
 * Advance alerts ("10 min before") of a repeating reminder's NEXT occurrence. The scheduler only
 * moves a reminder to an occurrence once it has passed, which is too late for them. The key is
 * the same as after the move, so each alert is sent once.
 */
export function nextOccurrenceAlerts(
  r: SchedInput,
  nextAt: Date,
  now: Date,
  q: { tz: string; quietStart: string; quietEnd: string },
): DueAlert[] {
  const early = r.alerts.filter((o) => o > 0);
  if (!early.length) return [];
  return dueAlerts({ ...r, dueAt: nextAt, occurrenceAt: nextAt, alerts: early, nagEveryMinutes: null, nagMax: null, reactedAt: null }, now, q);
}

/** "10 min before", "1 h before", "1 day before", "At time". */
export function alertLabel(min: number): string {
  if (min === 0) return "At time";
  if (min % 1440 === 0) return `${min / 1440} day${min === 1440 ? "" : "s"} before`;
  if (min % 60 === 0) return `${min / 60} h before`;
  return `${min} min before`;
}
