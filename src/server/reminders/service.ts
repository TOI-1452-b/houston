// Reminders service layer (VITA-136/138). The page, MCP tools, Telegram replies, mail links
// and the worker all go through here, so a change shows up everywhere.
import { and, asc, desc, eq, gte, ilike, inArray, isNotNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { notifications, reminderDeliveries, reminders, type ReminderChannel, type ReminderLink } from "@/db/schema";
import { enqueue } from "@/server/notify/queue";
import { CHANNEL_LABEL, getChannelStatus, getPrefs, getTimeZone, type Channel, type ChannelStatus } from "@/server/notify/prefs";
import { expand, nextOccurrence, parseRRule } from "./lib/rrule";
import { describeRRule } from "./lib/repeat";
import { fmtLate, fmtTime, fmtWhen, isValidTimeZone, startOfLocalDay, zonedParts, zonedToUtc, addDays } from "./lib/time";
import { alertLabel, dueAlerts, nextOccurrenceAlerts } from "./schedule";

export type Actor = "user" | "claude_mcp" | "system";
export type Via = "page" | "telegram" | "mail" | "mcp" | "widget";
export type ReminderRow = typeof reminders.$inferSelect;

const VIA_TEXT: Record<Via, string> = {
  page: "on the page",
  widget: "from the overview",
  telegram: "from Telegram",
  mail: "via the mail link",
  mcp: "by Claude · MCP",
};

export type ReminderInput = {
  title: string;
  message?: string | null;
  startAt: Date;
  timeZone?: string;
  rrule?: string | null;
  channels?: ReminderChannel[];
  alerts?: number[];
  nagEveryMinutes?: number | null;
  nagMax?: number | null;
  alwaysSend?: boolean;
  link?: ReminderLink | null;
  paused?: boolean;
};

function cleanAlerts(a: number[] | undefined): number[] {
  const list = [...new Set((a ?? [0]).map((n) => Math.round(Number(n))).filter((n) => Number.isFinite(n) && n >= 0 && n <= 60 * 24 * 60))];
  if (!list.length) list.push(0);
  return list.sort((x, y) => x - y);
}

function cleanChannels(c: ReminderChannel[] | undefined): ReminderChannel[] {
  return [...new Set((c ?? []).filter((x): x is ReminderChannel => x === "mail" || x === "whatsapp" || x === "telegram"))];
}

function validate(i: { title?: string; rrule?: string | null; timeZone?: string; startAt?: Date }) {
  if (i.title !== undefined && !i.title.trim()) throw new Error("Title is required.");
  if (i.rrule) parseRRule(i.rrule); // throws with a readable message
  if (i.timeZone && !isValidTimeZone(i.timeZone)) throw new Error(`Unknown time zone "${i.timeZone}".`);
  if (i.startAt && Number.isNaN(i.startAt.getTime())) throw new Error("Invalid date/time.");
}

/** First pending occurrence from `now` (one-offs keep their time even if past = overdue). */
function initialOccurrence(startAt: Date, rrule: string | null, tz: string, now: Date) {
  if (!rrule) return { at: startAt, index: 0 };
  return expand(rrule, startAt, tz, { after: now, inclusive: true, limit: 1 })[0] ?? null;
}

async function logAction(reminderId: number, text: string, occurrenceAt?: Date | null, status = "done") {
  await db.insert(reminderDeliveries).values({ reminderId, kind: "action", status, text, occurrenceAt: occurrenceAt ?? null });
}

export async function defaultReminderChannels(): Promise<ReminderChannel[]> {
  const prefs = await getPrefs();
  const c = prefs.matrix.reminder;
  return c === "off" ? [] : [c];
}

export async function createReminder(input: ReminderInput, actor: Actor = "user", now = new Date()): Promise<ReminderRow> {
  const tz = input.timeZone ?? (await getTimeZone());
  validate({ ...input, timeZone: tz });
  const rrule = input.rrule?.trim() || null;
  const occ = initialOccurrence(input.startAt, rrule, tz, now);
  const channels = input.channels ? cleanChannels(input.channels) : await defaultReminderChannels();
  const [row] = await db
    .insert(reminders)
    .values({
      title: input.title.trim(),
      message: input.message?.trim() || null,
      startAt: input.startAt,
      timeZone: tz,
      rrule,
      occurrenceAt: occ?.at ?? null,
      dueAt: occ?.at ?? null,
      occurrenceIndex: occ?.index ?? 0,
      channels,
      alerts: cleanAlerts(input.alerts),
      nagEveryMinutes: input.nagEveryMinutes || null,
      nagMax: input.nagMax || null,
      alwaysSend: !!input.alwaysSend,
      link: input.link ?? null,
      paused: !!input.paused,
      status: occ ? "active" : "done",
      createdBy: actor,
      updatedBy: actor,
    })
    .returning();
  return row;
}

export async function getReminderRow(id: number): Promise<ReminderRow | null> {
  const [r] = await db.select().from(reminders).where(eq(reminders.id, id));
  return r ?? null;
}

export async function updateReminder(id: number, patch: Partial<ReminderInput>, actor: Actor = "user", now = new Date()): Promise<ReminderRow> {
  const cur = await getReminderRow(id);
  if (!cur) throw new Error(`Reminder ${id} not found.`);
  validate(patch);
  const set: Partial<typeof reminders.$inferInsert> = { updatedAt: now, updatedBy: actor };
  if (patch.title !== undefined) set.title = patch.title.trim();
  if (patch.message !== undefined) set.message = patch.message?.trim() || null;
  if (patch.channels !== undefined) set.channels = cleanChannels(patch.channels);
  if (patch.alerts !== undefined) set.alerts = cleanAlerts(patch.alerts);
  if (patch.nagEveryMinutes !== undefined) set.nagEveryMinutes = patch.nagEveryMinutes || null;
  if (patch.nagMax !== undefined) set.nagMax = patch.nagMax || null;
  if (patch.alwaysSend !== undefined) set.alwaysSend = patch.alwaysSend;
  if (patch.link !== undefined) set.link = patch.link;
  if (patch.paused !== undefined) set.paused = patch.paused;
  const timing = patch.startAt !== undefined || patch.rrule !== undefined || patch.timeZone !== undefined;
  if (timing) {
    const startAt = patch.startAt ?? cur.startAt;
    const rrule = patch.rrule !== undefined ? patch.rrule?.trim() || null : cur.rrule;
    const tz = patch.timeZone ?? cur.timeZone;
    const occ = initialOccurrence(startAt, rrule, tz, now);
    Object.assign(set, {
      startAt,
      rrule,
      timeZone: tz,
      occurrenceAt: occ?.at ?? null,
      dueAt: occ?.at ?? null,
      occurrenceIndex: occ?.index ?? 0,
      status: occ ? "active" : "done",
      reactedAt: null,
    });
  }
  const [row] = await db.update(reminders).set(set).where(eq(reminders.id, id)).returning();
  return row;
}

export async function completeReminder(id: number, actor: Actor = "user", via: Via = "page", now = new Date()): Promise<ReminderRow> {
  const r = await getReminderRow(id);
  if (!r) throw new Error(`Reminder ${id} not found.`);
  if (r.status === "done") return r;
  let next: { at: Date; index: number } | null = null;
  if (r.rrule && r.occurrenceAt) {
    next = nextOccurrence(r.rrule, r.startAt, r.timeZone, r.occurrenceAt);
    if (next && next.at.getTime() <= now.getTime()) next = nextOccurrence(r.rrule, r.startAt, r.timeZone, now);
  }
  const [row] = await db
    .update(reminders)
    .set({
      status: next ? "active" : "done",
      occurrenceAt: next?.at ?? r.occurrenceAt,
      dueAt: next?.at ?? r.dueAt,
      occurrenceIndex: next?.index ?? r.occurrenceIndex,
      lastDoneAt: now,
      reactedAt: next ? null : now,
      updatedAt: now,
      updatedBy: actor,
    })
    .where(eq(reminders.id, id))
    .returning();
  await logAction(id, `Marked Done ${VIA_TEXT[via]}${next ? ` · next ${fmtWhen(next.at, r.timeZone, now)}` : ""}`, r.occurrenceAt);
  return row;
}

export type SnoozeSpec = { minutes?: number; until?: Date; preset?: "10m" | "1h" | "tomorrow" };

export function snoozeTarget(spec: SnoozeSpec, tz: string, now = new Date()): Date {
  if (spec.until) return spec.until;
  if (spec.preset === "tomorrow") {
    const p = zonedParts(now, tz);
    const d = addDays(p.y, p.m, p.d, 1);
    return zonedToUtc(d.y, d.m, d.d, 9, 0, tz);
  }
  const min = spec.minutes ?? (spec.preset === "10m" ? 10 : 60);
  return new Date(Math.ceil((now.getTime() + min * 60000) / 60000) * 60000);
}

export async function snoozeReminder(id: number, spec: SnoozeSpec, actor: Actor = "user", via: Via = "page", now = new Date()): Promise<ReminderRow> {
  const r = await getReminderRow(id);
  if (!r) throw new Error(`Reminder ${id} not found.`);
  const until = snoozeTarget(spec, r.timeZone, now);
  if (until.getTime() <= now.getTime()) throw new Error("Snooze time must be in the future.");
  const [row] = await db
    .update(reminders)
    .set({
      dueAt: until,
      occurrenceAt: r.occurrenceAt ?? until,
      status: "active",
      reactedAt: null,
      updatedAt: now,
      updatedBy: actor,
    })
    .where(eq(reminders.id, id))
    .returning();
  await logAction(id, `Snoozed until ${fmtWhen(until, r.timeZone, now)} ${VIA_TEXT[via]}`, r.occurrenceAt, "snoozed");
  return row;
}

export async function setPaused(id: number, paused: boolean, actor: Actor = "user", via: Via = "page"): Promise<ReminderRow> {
  const [row] = await db.update(reminders).set({ paused, updatedAt: new Date(), updatedBy: actor }).where(eq(reminders.id, id)).returning();
  if (!row) throw new Error(`Reminder ${id} not found.`);
  await logAction(id, `${paused ? "Paused" : "Resumed"} ${VIA_TEXT[via]}`, row.occurrenceAt, paused ? "paused" : "resumed");
  return row;
}

/** A reply (Telegram text, button) stops nagging for the current occurrence. */
export async function markReacted(id: number) {
  await db.update(reminders).set({ reactedAt: new Date() }).where(eq(reminders.id, id));
}

export async function duplicateReminder(id: number, actor: Actor = "user"): Promise<ReminderRow> {
  const r = await getReminderRow(id);
  if (!r) throw new Error(`Reminder ${id} not found.`);
  return createReminder(
    {
      title: `${r.title} (copy)`,
      message: r.message,
      startAt: r.status === "done" || !r.dueAt ? r.startAt : r.rrule ? r.startAt : r.dueAt,
      timeZone: r.timeZone,
      rrule: r.rrule,
      channels: r.channels,
      alerts: r.alerts,
      nagEveryMinutes: r.nagEveryMinutes,
      nagMax: r.nagMax,
      alwaysSend: r.alwaysSend,
      link: r.link,
    },
    actor,
  );
}

/** The timing state that Done and Snooze change. The page keeps it so "Undo" can put it back. */
export type TimingSnapshot = {
  status: ReminderRow["status"];
  dueAt: string | null;
  occurrenceAt: string | null;
  occurrenceIndex: number;
  lastDoneAt: string | null;
  reactedAt: string | null;
};

export function timingSnapshot(r: ReminderRow): TimingSnapshot {
  return {
    status: r.status,
    dueAt: r.dueAt?.toISOString() ?? null,
    occurrenceAt: r.occurrenceAt?.toISOString() ?? null,
    occurrenceIndex: r.occurrenceIndex,
    lastDoneAt: r.lastDoneAt?.toISOString() ?? null,
    reactedAt: r.reactedAt?.toISOString() ?? null,
  };
}

/** Undo of Done / Snooze: restores the timing from before the action. */
export async function restoreTiming(id: number, s: TimingSnapshot, actor: Actor = "user", via: Via = "page"): Promise<ReminderRow> {
  const d = (v: string | null) => (v ? new Date(v) : null);
  const [row] = await db
    .update(reminders)
    .set({
      status: s.status,
      dueAt: d(s.dueAt),
      occurrenceAt: d(s.occurrenceAt),
      occurrenceIndex: s.occurrenceIndex,
      lastDoneAt: d(s.lastDoneAt),
      reactedAt: d(s.reactedAt),
      updatedAt: new Date(),
      updatedBy: actor,
    })
    .where(eq(reminders.id, id))
    .returning();
  if (!row) throw new Error(`Reminder ${id} not found.`);
  await logAction(id, `Undone ${VIA_TEXT[via]}`, row.occurrenceAt, "undone");
  return row;
}

export async function deleteReminder(id: number): Promise<boolean> {
  const rows = await db.delete(reminders).where(eq(reminders.id, id)).returning({ id: reminders.id });
  return rows.length > 0;
}

/* ---------- Views ---------- */

export type ReminderGroup = "overdue" | "today" | "upcoming" | "done";

export type ReminderView = {
  id: number;
  title: string;
  message: string | null;
  startAt: string;
  dueAt: string | null;
  occurrenceAt: string | null;
  timeZone: string;
  rrule: string | null;
  repeatText: string;
  whenText: string;
  time: string;
  late: string | null;
  group: ReminderGroup;
  channels: ReminderChannel[];
  alerts: number[];
  alertsText: string;
  nagEveryMinutes: number | null;
  nagMax: number | null;
  alwaysSend: boolean;
  link: ReminderLink | null;
  status: string;
  paused: boolean;
  snoozed: boolean;
  createdAt: string;
  createdBy: Actor;
  updatedAt: string;
  updatedBy: Actor;
  lastDoneAt: string | null;
  /** Every channel of this reminder is off / not set up. */
  channelWarning: string | null;
};

export function groupOf(r: ReminderRow, now: Date): ReminderGroup {
  if (r.status === "done" || !r.dueAt) return "done";
  if (r.dueAt.getTime() < now.getTime()) return "overdue";
  const endOfToday = startOfLocalDay(now, r.timeZone, 1);
  return r.dueAt.getTime() < endOfToday.getTime() ? "today" : "upcoming";
}

export function channelWarning(channels: ReminderChannel[], status: Record<Channel, ChannelStatus>): string | null {
  if (!channels.length) return "No channel selected: this reminder only shows on the page.";
  const bad = channels.filter((c) => !status[c].ready);
  if (bad.length < channels.length) return null;
  return `${bad.map((c) => CHANNEL_LABEL[c]).join(" and ")} ${bad.length > 1 ? "are" : "is"} off or not set up${status.mail.ready ? ", sends fall back to Mail" : ", nothing will be sent"}.`;
}

export function toView(r: ReminderRow, now: Date, status: Record<Channel, ChannelStatus>): ReminderView {
  const due = r.dueAt ?? r.startAt;
  const group = groupOf(r, now);
  return {
    id: r.id,
    title: r.title,
    message: r.message,
    startAt: r.startAt.toISOString(),
    dueAt: r.dueAt?.toISOString() ?? null,
    occurrenceAt: r.occurrenceAt?.toISOString() ?? null,
    timeZone: r.timeZone,
    rrule: r.rrule,
    repeatText: describeRRule(r.rrule, r.startAt, r.timeZone),
    whenText: group === "done" && r.lastDoneAt ? `done ${fmtWhen(r.lastDoneAt, r.timeZone, now)}` : fmtWhen(due, r.timeZone, now),
    time: fmtTime(due, r.timeZone),
    late: group === "overdue" ? fmtLate(due, now) : null,
    group,
    channels: r.channels,
    alerts: r.alerts,
    alertsText: r.alerts.map(alertLabel).join(", "),
    nagEveryMinutes: r.nagEveryMinutes,
    nagMax: r.nagMax,
    alwaysSend: r.alwaysSend,
    link: r.link,
    status: r.status,
    paused: r.paused,
    snoozed: !!r.dueAt && !!r.occurrenceAt && r.dueAt.getTime() !== r.occurrenceAt.getTime(),
    createdAt: r.createdAt.toISOString(),
    createdBy: r.createdBy,
    updatedAt: r.updatedAt.toISOString(),
    updatedBy: r.updatedBy,
    lastDoneAt: r.lastDoneAt?.toISOString() ?? null,
    channelWarning: r.status === "done" ? null : channelWarning(r.channels, status),
  };
}

export type ListFilter = {
  status?: ReminderGroup | "active" | "all";
  channel?: ReminderChannel;
  recurring?: boolean;
  from?: Date;
  to?: Date;
  q?: string;
  limit?: number;
};

export async function listReminders(f: ListFilter = {}, now = new Date()): Promise<ReminderView[]> {
  const conds = [];
  if (f.q) conds.push(or(ilike(reminders.title, `%${f.q}%`), ilike(reminders.message, `%${f.q}%`)));
  if (f.recurring === true) conds.push(isNotNull(reminders.rrule));
  if (f.recurring === false) conds.push(sql`${reminders.rrule} is null`);
  if (f.channel) conds.push(sql`${reminders.channels} @> ${JSON.stringify([f.channel])}::jsonb`);
  if (f.from) conds.push(gte(reminders.dueAt, f.from));
  if (f.to) conds.push(sql`${reminders.dueAt} < ${f.to.toISOString()}`);
  if (f.status === "done") conds.push(eq(reminders.status, "done"));
  else if (f.status && f.status !== "all") conds.push(eq(reminders.status, "active"));
  const rows = await db
    .select()
    .from(reminders)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(asc(reminders.dueAt), asc(reminders.id))
    .limit(f.limit ?? 500);
  const status = await getChannelStatus();
  let views = rows.map((r) => toView(r, now, status));
  if (f.status && !["all", "active", "done"].includes(f.status)) views = views.filter((v) => v.group === f.status);
  return views;
}

export async function getReminder(id: number, now = new Date()) {
  const r = await getReminderRow(id);
  if (!r) return null;
  const status = await getChannelStatus();
  const next = r.status === "done" ? [] : nextOccurrences(r, 3, now);
  const log = await db
    .select()
    .from(reminderDeliveries)
    .where(eq(reminderDeliveries.reminderId, id))
    .orderBy(desc(reminderDeliveries.createdAt), desc(reminderDeliveries.id))
    .limit(50);
  return {
    reminder: toView(r, now, status),
    next: next.map((d) => d.toISOString()),
    deliveries: log.map((l) => ({
      id: l.id,
      at: l.createdAt.toISOString(),
      kind: l.kind,
      channel: l.channel,
      status: l.status,
      attempts: l.attempts,
      text: l.text,
    })),
  };
}

/** Next n due times starting with the current one. */
export function nextOccurrences(r: Pick<ReminderRow, "rrule" | "startAt" | "timeZone" | "dueAt" | "occurrenceAt">, n: number, now = new Date()): Date[] {
  const out: Date[] = [];
  if (r.dueAt) out.push(r.dueAt);
  if (!r.rrule) return out;
  const after = r.occurrenceAt && r.occurrenceAt.getTime() > now.getTime() ? r.occurrenceAt : now;
  for (const o of expand(r.rrule, r.startAt, r.timeZone, { after, limit: n + 1 })) {
    if (out.length >= n) break;
    if (!out.some((d) => d.getTime() === o.at.getTime())) out.push(o.at);
  }
  return out.slice(0, n);
}

export async function reminderKpis(now = new Date()) {
  const tz = await getTimeZone();
  const rows = await db.select().from(reminders).where(eq(reminders.status, "active"));
  const sod = startOfLocalDay(now, tz).getTime();
  const eod = startOfLocalDay(now, tz, 1).getTime();
  const overdue = rows.filter((r) => r.dueAt && r.dueAt.getTime() < now.getTime()).length;
  const dueToday = rows.filter((r) => r.dueAt && r.dueAt.getTime() >= sod && r.dueAt.getTime() < eod).length;
  const scheduled = rows.filter((r) => !r.paused).length;
  const since = new Date(now.getTime() - 30 * 86400000);
  const [d] = await db
    .select({
      sent: sql<number>`count(*) filter (where ${notifications.status} = 'sent')::int`,
      failed: sql<number>`count(*) filter (where ${notifications.status} = 'failed')::int`,
    })
    .from(notifications)
    .where(and(eq(notifications.type, "reminder"), gte(notifications.createdAt, since)));
  const total = d.sent + d.failed;
  return { overdue, dueToday, scheduled, deliveryRate: total ? Math.round((d.sent / total) * 100) : null };
}

/** All occurrences of active reminders on the local day of `now` (widget L timeline). */
export async function todayTimeline(now = new Date()) {
  const tz = await getTimeZone();
  const sod = startOfLocalDay(now, tz);
  const eod = startOfLocalDay(now, tz, 1);
  const rows = await db.select().from(reminders).where(and(eq(reminders.status, "active"), eq(reminders.paused, false)));
  const items: { id: number; title: string; at: string; time: string; channels: ReminderChannel[]; past: boolean }[] = [];
  for (const r of rows) {
    const times = new Set<number>();
    if (r.dueAt && r.dueAt >= sod && r.dueAt < eod) times.add(r.dueAt.getTime());
    if (r.rrule)
      for (const o of expand(r.rrule, r.startAt, r.timeZone, { after: sod, inclusive: true, before: eod, limit: 48 }))
        if (o.at.getTime() < eod.getTime()) times.add(o.at.getTime());
    for (const t of times) {
      const at = new Date(t);
      items.push({ id: r.id, title: r.title, at: at.toISOString(), time: fmtTime(at, tz), channels: r.channels, past: t < now.getTime() });
    }
  }
  return items.sort((a, b) => a.at.localeCompare(b.at));
}

/* ---------- Scheduler (worker, every minute) ---------- */

/** Moves recurring reminders to their latest passed occurrence and enqueues due alerts. */
export async function runReminderScheduler(now = new Date()): Promise<{ queued: number }> {
  const prefs = await getPrefs();
  const status = await getChannelStatus();
  const tzDefault = await getTimeZone();
  const rows = await db
    .select()
    .from(reminders)
    .where(and(eq(reminders.status, "active"), eq(reminders.paused, false), isNotNull(reminders.dueAt)));
  let queued = 0;
  for (let r of rows) {
    // Auto-advance: a newer occurrence has arrived, the older one is dropped.
    if (r.rrule && r.occurrenceAt && r.occurrenceAt.getTime() < now.getTime()) {
      const passed = expand(r.rrule, r.startAt, r.timeZone, { after: r.occurrenceAt, before: now, limit: 5000 });
      const last = passed.at(-1);
      if (last) {
        const [u] = await db
          .update(reminders)
          .set({ occurrenceAt: last.at, dueAt: last.at, occurrenceIndex: last.index, reactedAt: null })
          .where(eq(reminders.id, r.id))
          .returning();
        r = u;
      }
    }
    const q = { tz: r.timeZone || tzDefault, quietStart: prefs.quietStart, quietEnd: prefs.quietEnd };
    const current = r.occurrenceAt ?? r.dueAt!;
    const alerts = dueAlerts({ ...r, dueAt: r.dueAt! }, now, q).map((a) => ({ a, due: r.dueAt!, occ: current }));
    // Advance alerts of the next occurrence (see nextOccurrenceAlerts).
    const next = r.rrule && r.alerts.some((o) => o > 0) ? nextOccurrence(r.rrule, r.startAt, r.timeZone, current) : null;
    if (next) for (const a of nextOccurrenceAlerts({ ...r, dueAt: r.dueAt! }, next.at, now, q)) alerts.push({ a, due: next.at, occ: next.at });
    if (!alerts.length) continue;
    const wanted: Channel[] = r.channels.length ? r.channels : [];
    for (const { a, due, occ } of alerts) {
      // Nagging only on channels with a reply (Telegram).
      const chans = a.kind === "nag" ? wanted.filter((c) => c === "telegram") : wanted;
      const targets = new Map<Channel, string | null>();
      for (const c of chans) {
        if (status[c].ready) targets.set(c, targets.get(c) ?? null);
        else if (status.mail.ready && !targets.has("mail")) targets.set("mail", `${CHANNEL_LABEL[c]} is off or not set up · sent by Mail instead`);
      }
      if (chans.length && !targets.size) {
        // No usable channel and no mail fallback: log it once (the key keeps it idempotent).
        const first = chans[0];
        const [skip] = await db
          .insert(notifications)
          .values({
            key: `${a.key}:none`,
            type: "reminder",
            channel: first,
            title: r.title,
            reminderId: r.id,
            status: "skipped",
            error: "No channel ready",
            scheduledFor: a.sendAt,
            nextAttemptAt: a.sendAt,
          })
          .onConflictDoNothing({ target: notifications.key })
          .returning({ id: notifications.id });
        if (skip)
          await db.insert(reminderDeliveries).values({
            reminderId: r.id,
            notificationId: skip.id,
            occurrenceAt: due,
            kind: a.kind,
            offset: a.offset,
            channel: first,
            status: "skipped",
            text: `Not sent: ${chans.map((c) => CHANNEL_LABEL[c]).join(", ")} off or not set up and Mail is not set up`,
          });
      }
      for (const [channel, note] of targets) {
        const body = [
          a.kind === "nag" ? `Still open · ${fmtWhen(due, r.timeZone, now)}` : a.offset > 0 ? `${alertLabel(a.offset).replace(" before", "")} left · due ${fmtWhen(due, r.timeZone, now)}` : `Due ${fmtWhen(due, r.timeZone, now)}`,
          r.message,
          r.link ? `Linked: ${r.link.label}` : null,
        ]
          .filter(Boolean)
          .join("\n");
        const id = await enqueue({
          key: `${a.key}:${channel}`,
          type: "reminder",
          channel,
          title: r.title,
          body,
          shortText: `Reminder due ${fmtTime(due, r.timeZone)}`,
          link: `/reminders/${r.id}`,
          reminderId: r.id,
          actions: [{ kind: "reminder", id: r.id, occ: occ.toISOString(), due: due.toISOString() }],
          scheduledFor: a.sendAt,
        });
        if (!id) continue;
        queued++;
        await db.insert(reminderDeliveries).values({
          reminderId: r.id,
          notificationId: id,
          occurrenceAt: due,
          kind: a.kind,
          offset: a.offset,
          channel,
          status: "queued",
          text: `${CHANNEL_LABEL[channel]} · ${a.kind === "nag" ? `nag ${a.offset}/${r.nagMax}` : alertLabel(a.offset).toLowerCase()}${
            a.sendAt.getTime() !== a.fireAt.getTime() ? " · held for quiet hours" : ""
          }${note ? ` · ${note}` : ""}`,
        });
      }
    }
  }
  return { queued };
}

/** Reminders whose current occurrence was sent to this Telegram message. */
export async function reminderForTelegramMessage(externalId: string): Promise<number[]> {
  const rows = await db
    .select({ reminderId: notifications.reminderId, actions: notifications.actions, batchId: notifications.batchId, id: notifications.id })
    .from(notifications)
    .where(and(eq(notifications.channel, "telegram"), eq(notifications.externalId, externalId)));
  return [...new Set(rows.map((r) => r.reminderId).filter((x): x is number => !!x))];
}

export async function latestTelegramReminder(): Promise<number | null> {
  const [row] = await db
    .select({ reminderId: notifications.reminderId })
    .from(notifications)
    .where(and(eq(notifications.channel, "telegram"), eq(notifications.status, "sent"), isNotNull(notifications.reminderId)))
    .orderBy(desc(notifications.sentAt))
    .limit(1);
  return row?.reminderId ?? null;
}

export async function remindersByIds(ids: number[]) {
  if (!ids.length) return [];
  return db.select().from(reminders).where(inArray(reminders.id, ids));
}

/**
 * Cheap change marker for the page: changes whenever a reminder is created, updated
 * (also from Telegram, the mail link or MCP), deleted, or a delivery is logged.
 */
export async function remindersVersion(): Promise<string> {
  const [[r], [d]] = await Promise.all([
    db.select({ n: sql<number>`count(*)::int`, u: sql<string | null>`max(${reminders.updatedAt})::text` }).from(reminders),
    db.select({ m: sql<number | null>`max(${reminderDeliveries.id})` }).from(reminderDeliveries),
  ]);
  return `${r.n}:${r.u ?? ""}:${d.m ?? 0}`;
}
