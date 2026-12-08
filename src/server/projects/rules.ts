// Pure rules for Projects & tasks (VITA-97). No DB access, safe to import from client code.
// Dates: `date` columns are "YYYY-MM-DD" strings; instants are Date objects.

export const DEFAULT_TZ = "Europe/Berlin";

export type TaskStatus = "backlog" | "todo" | "in_progress" | "done";
export type Priority = "high" | "medium" | "low";
export type ProjectStatus = "building" | "planning" | "daily" | "at_risk" | "done";
export type Actor = "user" | "claude_mcp" | "system";
export type MilestoneState = "done" | "late" | "in_progress" | "planned";

export const TASK_STATUSES: TaskStatus[] = ["backlog", "todo", "in_progress", "done"];
export const STATUS_LABEL: Record<TaskStatus, string> = {
  backlog: "Backlog",
  todo: "To do",
  in_progress: "In progress",
  done: "Done",
};
export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = {
  building: "Building",
  planning: "Planning",
  daily: "Daily",
  at_risk: "At risk",
  done: "Done",
};
export const MILESTONE_STATE_LABEL: Record<MilestoneState, string> = {
  done: "Done",
  late: "Late",
  in_progress: "In progress",
  planned: "Planned",
};
export const ACTOR_LABEL: Record<Actor, string> = { user: "You", claude_mcp: "Claude · MCP", system: "System" };

/* ---------------- time zone helpers ---------------- */

/** "YYYY-MM-DD" of an instant in a time zone. */
export function dayInTz(at: Date, tz = DEFAULT_TZ): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

/** Offset (ms) of a time zone at an instant: local wall time minus UTC. */
function tzOffset(at: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const v = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const local = Date.UTC(v("year"), v("month") - 1, v("day"), v("hour") % 24, v("minute"), v("second"));
  return local - Math.floor(at.getTime() / 1000) * 1000;
}

/** Instant of a wall-clock time ("YYYY-MM-DD", "HH:MM") in a time zone. */
export function zonedInstant(day: string, time = "00:00", tz = DEFAULT_TZ): Date {
  const [y, m, d] = day.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh || 0, mm || 0);
  let at = guess - tzOffset(new Date(guess), tz);
  // Re-check once around DST switches.
  at = guess - tzOffset(new Date(at), tz);
  return new Date(at);
}

/** [start, end) of a calendar day in a time zone. */
export function dayRange(day: string, tz = DEFAULT_TZ): [Date, Date] {
  return [zonedInstant(day, "00:00", tz), zonedInstant(addDays(day, 1), "00:00", tz)];
}

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Whole days from a to b (b - a) for "YYYY-MM-DD" strings. */
export function daysBetween(a: string, b: string): number {
  const ms = (s: string) => {
    const [y, m, d] = s.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((ms(b) - ms(a)) / 86400000);
}

/** Monday..Sunday week containing `day`. */
export function weekRange(day: string): [string, string] {
  const [y, m, d] = day.split("-").map(Number);
  const dow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; // 0 = Monday
  const start = addDays(day, -dow);
  return [start, addDays(start, 6)];
}

/** Wall-clock "HH:MM" of an instant in a time zone. */
export function timeInTz(at: Date, tz = DEFAULT_TZ): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
}

/* ---------------- milestones ---------------- */

export type MilestoneLike = { startDate: string | null; targetDate: string | null; completedAt: Date | null };

/** done / late (target passed, not done) / in progress (start passed) / planned. */
export function milestoneState(m: MilestoneLike, today: string): MilestoneState {
  if (m.completedAt) return "done";
  if (m.targetDate && m.targetDate < today) return "late";
  if (m.startDate && m.startDate <= today) return "in_progress";
  return "planned";
}

/** Days a late milestone is overdue (0 if not late). */
export function milestoneLateDays(m: MilestoneLike, today: string): number {
  if (m.completedAt || !m.targetDate) return 0;
  return Math.max(0, daysBetween(m.targetDate, today));
}

/* ---------------- projects ---------------- */

/** done milestones / all milestones in %, or the manual override. null = nothing to measure. */
export function projectProgress(milestones: MilestoneLike[], manual: number | null): number | null {
  if (manual != null) return Math.max(0, Math.min(100, Math.round(manual)));
  if (!milestones.length) return null;
  const done = milestones.filter((m) => m.completedAt).length;
  return Math.round((done / milestones.length) * 100);
}

/** Days since the earliest open milestone's target date (0 if none passed). */
export function behindDays(milestones: MilestoneLike[], today: string): number {
  const open = milestones.filter((m) => !m.completedAt && m.targetDate).map((m) => m.targetDate as string);
  if (!open.length) return 0;
  const earliest = open.sort()[0];
  return Math.max(0, daysBetween(earliest, today));
}

export type StatusDecision = { status: ProjectStatus; statusBeforeRisk: ProjectStatus | null } | null;

/**
 * At-risk rule: switch to at_risk when behind > 0, unless the status was set manually.
 * Restores the previous status once the project is back on plan. Returns null if nothing changes.
 */
export function autoStatus(p: {
  status: ProjectStatus;
  statusManual: boolean;
  statusBeforeRisk: ProjectStatus | null;
  behind: number;
}): StatusDecision {
  if (p.statusManual || p.status === "done") return null;
  if (p.behind > 0 && p.status !== "at_risk") return { status: "at_risk", statusBeforeRisk: p.status };
  if (p.behind === 0 && p.status === "at_risk")
    return { status: p.statusBeforeRisk && p.statusBeforeRisk !== "at_risk" ? p.statusBeforeRisk : "building", statusBeforeRisk: null };
  return null;
}

/** The next open milestone (earliest target, then position). */
export function nextMilestone<T extends MilestoneLike & { position: number }>(ms: T[]): T | null {
  const open = ms.filter((m) => !m.completedAt);
  open.sort((a, b) => (a.targetDate ?? "9999").localeCompare(b.targetDate ?? "9999") || a.position - b.position);
  return open[0] ?? null;
}

/* ---------------- tasks ---------------- */

export type TaskTimestamps = { startedAt: Date | null; completedAt: Date | null };

/** started_at the first time a task enters In progress, completed_at on Done, cleared when leaving Done. */
export function statusTimestamps(prev: TaskStatus | null, next: TaskStatus, cur: TaskTimestamps, now: Date): TaskTimestamps {
  const out = { ...cur };
  if (next === "in_progress" && !cur.startedAt) out.startedAt = now;
  if (next === "done" && prev !== "done") out.completedAt = now;
  if (next !== "done") out.completedAt = null;
  return out;
}

export type DueInfo = { kind: "none" | "done" | "overdue" | "today" | "future"; label: string; hours?: number };

/** Due chip on a card: "today" / "overdue 9 h" / "12.12." */
export function dueInfo(
  t: { dueAt: Date | null; dueHasTime: boolean; status: TaskStatus; completedAt: Date | null },
  now: Date,
  tz = DEFAULT_TZ,
): DueInfo {
  if (t.status === "done") return { kind: "done", label: t.completedAt ? `done ${shortDate(dayInTz(t.completedAt, tz))}` : "done" };
  if (!t.dueAt) return { kind: "none", label: "—" };
  const today = dayInTz(now, tz);
  const dueDay = dayInTz(t.dueAt, tz);
  if (t.dueHasTime && t.dueAt < now) {
    const h = Math.max(1, Math.floor((now.getTime() - t.dueAt.getTime()) / 3600000));
    return { kind: "overdue", label: h >= 48 ? `overdue ${Math.floor(h / 24)} d` : `overdue ${h} h`, hours: h };
  }
  if (dueDay < today) {
    const d = daysBetween(dueDay, today);
    return { kind: "overdue", label: `overdue ${d} d`, hours: d * 24 };
  }
  if (dueDay === today) return { kind: "today", label: t.dueHasTime ? `today ${timeInTz(t.dueAt, tz)}` : "today" };
  return { kind: "future", label: shortDate(dueDay) };
}

/** "2026-12-08" -> "08.12." */
export function shortDate(day: string): string {
  return `${day.slice(8, 10)}.${day.slice(5, 7)}.`;
}

/** Weekly done %: done this week / (done this week + open tasks due this week or earlier). */
export function weeklyDonePct(doneThisWeek: number, openDueThisWeek: number): number | null {
  const total = doneThisWeek + openDueThisWeek;
  if (!total) return null;
  return Math.round((doneThisWeek / total) * 100);
}

export const taskCode = (id: number) => `TASK-${String(id).padStart(2, "0")}`;
export const milestoneCode = (id: number) => `MS-${id}`;

/** Parses "TASK-12", "task 12", "#12", "12" -> 12. */
export function parseCode(s: string | number, prefix: "TASK" | "MS"): number | null {
  if (typeof s === "number") return Number.isInteger(s) ? s : null;
  const m = s.trim().match(new RegExp(`^(?:${prefix}[-\\s]?|#)?(\\d+)$`, "i"));
  return m ? Number(m[1]) : null;
}

/* ---------------- formatting & parsing ---------------- */

export type DateFormat = "DD.MM.YYYY" | "YYYY-MM-DD" | "MM/DD/YYYY";

/** "2026-12-08" in the user's date format. */
export function fmtDay(day: string | null | undefined, fmt: DateFormat = "DD.MM.YYYY"): string {
  if (!day) return "";
  const [y, m, d] = day.split("-");
  if (fmt === "YYYY-MM-DD") return day;
  if (fmt === "MM/DD/YYYY") return `${m}/${d}/${y}`;
  return `${d}.${m}.${y}`;
}

/** Instant as "08.12.2026 14:02" in the user's time zone and date format. */
export function fmtInstant(at: Date | null | undefined, tz = DEFAULT_TZ, fmt: DateFormat = "DD.MM.YYYY"): string {
  if (!at) return "";
  return `${fmtDay(dayInTz(at, tz), fmt)} ${timeInTz(at, tz)}`;
}

/**
 * Parses a due input in the user's time zone: "2026-12-09", "2026-12-09 18:00", "2026-12-09T18:00",
 * an ISO instant with offset, "today", "tomorrow" (optionally followed by a time). null/"" clears.
 */
export function parseDue(
  input: string | null | undefined,
  tz = DEFAULT_TZ,
  now = new Date(),
): { dueAt: Date | null; dueHasTime: boolean } {
  if (input == null || input.trim() === "") return { dueAt: null, dueHasTime: false };
  let s = input.trim();
  const today = dayInTz(now, tz);
  s = s.replace(/^today/i, today).replace(/^tomorrow/i, addDays(today, 1));
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s) && s.includes("T")) {
    const d = new Date(s);
    if (isNaN(d.getTime())) throw new Error(`Invalid due date: ${input}`);
    return { dueAt: d, dueHasTime: true };
  }
  const m = s.match(/^(\d{4}-\d{2}-\d{2})(?:[T\s]+(\d{1,2}:\d{2}))?(?::\d{2})?$/);
  if (!m) throw new Error(`Invalid due date: ${input}. Use YYYY-MM-DD or YYYY-MM-DD HH:MM.`);
  return { dueAt: zonedInstant(m[1], m[2] ?? "00:00", tz), dueHasTime: !!m[2] };
}

/** Validates "YYYY-MM-DD" (or null/"" to clear). */
export function parseDay(input: string | null | undefined, tz = DEFAULT_TZ, now = new Date()): string | null {
  if (input == null || input.trim() === "") return null;
  const s = input.trim().toLowerCase();
  if (s === "today") return dayInTz(now, tz);
  if (s === "tomorrow") return addDays(dayInTz(now, tz), 1);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s))) throw new Error(`Invalid date: ${input}. Use YYYY-MM-DD.`);
  return s;
}

/** Moves `id` to index `pos` in `ids` (clamped). Returns the new order. */
export function reorder(ids: number[], id: number, pos: number): number[] {
  const rest = ids.filter((x) => x !== id);
  const p = Math.max(0, Math.min(rest.length, Math.round(pos)));
  rest.splice(p, 0, id);
  return rest;
}
