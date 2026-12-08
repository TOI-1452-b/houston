// Resolves an MCP/API time string. Safe for client and server.
import { parseReminderText } from "./parse";
import { zonedToUtc } from "./time";

/** ISO with offset → instant; ISO without offset → wall time in tz; else natural language. */
export function resolveAt(at: string, tz: string, now = new Date()): Date | null {
  const s = at.trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?$/.exec(s);
  if (m) return zonedToUtc(+m[1], +m[2], +m[3], m[4] ? +m[4] : 9, m[5] ? +m[5] : 0, tz);
  return parseReminderText(`x ${s}`, { now, tz })?.startAt ?? null;
}
