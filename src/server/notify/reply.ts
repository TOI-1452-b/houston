// Telegram text replies: "done", "snooze 30m", "snooze 2h", "tomorrow", "tomorrow 10:00".
import type { SnoozeSpec } from "@/server/reminders/service";
import { addDays, zonedParts, zonedToUtc } from "@/server/reminders/lib/time";

export type ReplyCommand = { action: "done" } | { action: "snooze"; spec: SnoozeSpec } | null;

/** Text replies: "done", "snooze 30m", "snooze 2h", "tomorrow", "tomorrow 10:00". */
export function parseReply(text: string, tz: string, now = new Date()): ReplyCommand {
  const t = text.trim().toLowerCase();
  if (/^(done|erledigt|ok|✓|check|x)\b/.test(t)) return { action: "done" };
  let m = /^snooze(?:\s+(\d+)\s*(m|min|mins|minutes?|h|hrs?|hours?|d|days?))?$/.exec(t);
  if (m) {
    const n = m[1] ? Number(m[1]) : 1;
    const unit = m[2] ?? "h";
    const minutes = unit.startsWith("d") ? n * 1440 : unit.startsWith("h") ? n * 60 : n;
    return { action: "snooze", spec: { minutes } };
  }
  m = /^(?:tomorrow|morgen)(?:\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?)?$/.exec(t);
  if (m) {
    if (!m[1]) return { action: "snooze", spec: { preset: "tomorrow" } };
    const h = Number(m[1]);
    const mi = Number(m[2] ?? 0);
    if (h > 23 || mi > 59) return null;
    const p = zonedParts(now, tz);
    const d = addDays(p.y, p.m, p.d, 1);
    return { action: "snooze", spec: { until: zonedToUtc(d.y, d.m, d.d, h, mi, tz) } };
  }
  return null;
}
