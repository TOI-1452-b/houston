// Owned by milestone "11 · Reminders" (VITA-138 + MCP part of VITA-117).
// Tools here are only listed while the module is active (see src/mcp/server.ts).
// No channel secrets are ever returned: only setup status.
import { z } from "zod";
import { and, desc, eq, gte } from "drizzle-orm";
import { db } from "@/db";
import { notifications } from "@/db/schema";
import type { ReminderChannel } from "@/db/schema/reminders";
import type { ToolDef } from "../types";
import {
  createReminder,
  deleteReminder,
  getReminder,
  listReminders,
  setPaused,
  snoozeReminder,
  completeReminder,
  updateReminder,
  type ReminderInput,
} from "@/server/reminders/service";
import { parseReminderText } from "@/server/reminders/lib/parse";
import { resolveAt } from "@/server/reminders/lib/resolve";
import { isValidRRule } from "@/server/reminders/lib/rrule";
import { ruleChip } from "@/server/reminders/lib/repeat";
import { fmtWhen, startOfLocalDay, zonedToUtc, isValidTimeZone } from "@/server/reminders/lib/time";
import {
  CHANNEL_LABEL,
  NOTIFY_TYPES,
  channelNotReadyMessage,
  getChannelStatus,
  getNewsNotifyMode,
  getPrefs,
  getTimeZone,
  updatePrefs,
  type Channel,
  type NotifyPrefs,
} from "@/server/notify/prefs";
import { sendNow } from "@/server/notify/queue";
import { settingsHref } from "@/lib/settings-sections";

const channelEnum = z.enum(["mail", "whatsapp", "telegram"]);
const linkSchema = z
  .object({ type: z.enum(["task", "note", "event", "mail", "project"]), id: z.number().int(), label: z.string() })
  .describe("Linked item, e.g. {type:'task', id:12, label:'Task · Atlas closing'}");

async function requireChannels(channels: ReminderChannel[] | undefined): Promise<string | null> {
  if (!channels?.length) return null;
  const status = await getChannelStatus();
  for (const c of channels) if (!status[c].ready) return channelNotReadyMessage(c, status[c]);
  return null;
}

type TimingArgs = { at?: string; repeat?: string; time_zone?: string; title?: string };

const isIsoLike = (s: string) => /^\d{4}-\d{2}-\d{2}/.test(s.trim());

/** Resolves at/repeat into startAt + rrule (+ alerts/channels found in natural language). */
export async function resolveTiming(a: TimingArgs, now = new Date()) {
  const tz = a.time_zone ?? (await getTimeZone());
  if (!isValidTimeZone(tz)) throw new Error(`Unknown time zone "${tz}".`);
  let startAt: Date | null = null;
  let rrule: string | null | undefined = undefined;
  let extra: { alerts?: number[]; channels?: ReminderChannel[] } = {};
  const nlAt = a.at && !isIsoLike(a.at) ? a.at : "";
  if (a.at) {
    if (isIsoLike(a.at)) startAt = resolveAt(a.at, tz, now);
    else {
      const p = parseReminderText(`x ${a.at}`, { now, tz });
      if (p) {
        startAt = p.startAt;
        if (p.rrule) rrule = p.rrule;
        extra = { alerts: p.alerts.length > 1 ? p.alerts : undefined, channels: p.channels };
      }
    }
    if (!startAt) throw new Error(`Could not understand the time "${a.at}". Use ISO (2026-12-14T09:00) or e.g. "tomorrow 16:00".`);
  }
  if (a.repeat !== undefined) {
    const r = a.repeat.trim();
    if (!r || /^(never|once|none)$/i.test(r)) rrule = null;
    else if (/FREQ=/i.test(r)) {
      if (!isValidRRule(r)) throw new Error(`Invalid RRULE "${r}".`);
      rrule = r.replace(/^RRULE:/i, "").toUpperCase();
    } else {
      const p = parseReminderText(`x ${r} ${nlAt}`, { now, tz });
      if (!p?.rrule) throw new Error(`Could not understand repeat "${r}". Use an RRULE like FREQ=WEEKLY;BYDAY=MO.`);
      rrule = p.rrule;
      if (!startAt || nlAt) startAt = p.startAt;
    }
  }
  return { tz, startAt, rrule, extra };
}

/** Keeps handler arg types inferred from the zod shape. */
const tool = <S extends z.ZodRawShape>(t: ToolDef<S>) => t as unknown as ToolDef;

function confirmText(r: { title: string; startAt: Date; rrule: string | null; timeZone: string; dueAt: Date | null }) {
  return {
    parsed: ruleChip(r.rrule, r.startAt, r.timeZone),
    next: r.dueAt ? fmtWhen(r.dueAt, r.timeZone) : null,
    next_iso: r.dueAt?.toISOString() ?? null,
    time_zone: r.timeZone,
    rrule: r.rrule,
  };
}

export const remindersTools: ToolDef[] = [
  tool({
    name: "list_reminders",
    description:
      "List reminders. Filter by status (overdue, today, upcoming, done, active, all), channel, recurring, or a day ('today', 'tomorrow', 'YYYY-MM-DD' in the user's time zone) / from-to range.",
    readOnly: true,
    input: {
      status: z.enum(["overdue", "today", "upcoming", "done", "active", "all"]).optional(),
      channel: channelEnum.optional(),
      recurring: z.boolean().optional(),
      day: z.string().optional().describe("'today', 'tomorrow' or 'YYYY-MM-DD' (user's time zone)"),
      from: z.string().optional().describe("ISO date/time, inclusive"),
      to: z.string().optional().describe("ISO date/time, exclusive"),
      query: z.string().optional(),
    },
    handler: async (a) => {
      const tz = await getTimeZone();
      const now = new Date();
      let from = a.from ? resolveAt(a.from, tz, now) ?? undefined : undefined;
      let to = a.to ? resolveAt(a.to, tz, now) ?? undefined : undefined;
      if (a.day) {
        const d = a.day.trim().toLowerCase();
        let start: Date | null = null;
        if (d === "today") start = startOfLocalDay(now, tz);
        else if (d === "tomorrow") start = startOfLocalDay(now, tz, 1);
        else if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
          const [y, m, dd] = d.split("-").map(Number);
          start = zonedToUtc(y, m, dd, 0, 0, tz);
        }
        if (!start) return { error: "day must be 'today', 'tomorrow' or YYYY-MM-DD." };
        from = start;
        to = startOfLocalDay(new Date(start.getTime() + 12 * 3600000), tz, 1);
      }
      const list = await listReminders({ status: a.status, channel: a.channel, recurring: a.recurring, from, to, q: a.query }, now);
      return {
        data: {
          time_zone: tz,
          count: list.length,
          reminders: list.map((r) => ({
            id: r.id,
            title: r.title,
            when: r.whenText,
            due_at: r.dueAt,
            status: r.group,
            paused: r.paused,
            repeat: r.repeatText,
            channels: r.channels,
            link: `/reminders/${r.id}`,
          })),
        },
        link: "/reminders",
      };
    },
  }),
  tool({
    name: "get_reminder",
    description: "All settings of one reminder, its next 3 occurrences and the last deliveries.",
    readOnly: true,
    input: { id: z.number().int() },
    handler: async ({ id }) => {
      const r = await getReminder(id);
      if (!r) return { error: `Reminder ${id} not found.` };
      return { data: { ...r, deliveries: r.deliveries.slice(0, 10) }, link: `/reminders/${id}` };
    },
  }),
  tool({
    name: "create_reminder",
    description:
      "Create a reminder (use this for any 'remind me' request, also 'message me now'). `at` is ISO (without offset = user's time zone) or natural language ('tomorrow 16:00', 'every Monday at 9'). `repeat` is an RRULE (FREQ=WEEKLY;BYDAY=MO) or plain text ('weekly on Mon', 'every weekday', 'every 2 h 09–19'). `alerts` are minutes before (0 = at time). Returns the parsed time so you can confirm it.",
    input: {
      title: z.string().min(1),
      message: z.string().optional(),
      at: z.string().optional().describe("When. Default: now."),
      time_zone: z.string().optional(),
      repeat: z.string().optional(),
      ends: z
        .object({ on: z.string().optional().describe("YYYY-MM-DD"), after: z.number().int().positive().optional().describe("N times") })
        .optional(),
      channels: z.array(channelEnum).optional().describe("Default from Settings › Notifications"),
      alerts: z.array(z.number().int().min(0)).optional(),
      nag_every_minutes: z.number().int().positive().optional(),
      nag_max: z.number().int().positive().optional(),
      always_send: z.boolean().optional().describe("Ignore quiet hours"),
      link: linkSchema.optional(),
    },
    handler: async (a) => {
      const refused = await requireChannels(a.channels);
      if (refused) return { error: refused };
      const now = new Date();
      const t = await resolveTiming(a, now);
      let rrule = t.rrule ?? null;
      if (rrule && a.ends) {
        rrule = rrule.replace(/;(COUNT|UNTIL)=[^;]+/g, "");
        if (a.ends.after) rrule += `;COUNT=${a.ends.after}`;
        else if (a.ends.on && /^\d{4}-\d{2}-\d{2}$/.test(a.ends.on)) rrule += `;UNTIL=${a.ends.on.replace(/-/g, "")}T235959Z`;
      }
      const channels = a.channels ?? t.extra.channels;
      const refused2 = await requireChannels(channels);
      if (refused2) return { error: refused2 };
      const input: ReminderInput = {
        title: a.title,
        message: a.message,
        startAt: t.startAt ?? new Date(Math.ceil((now.getTime() + 60000) / 60000) * 60000),
        timeZone: t.tz,
        rrule,
        channels,
        alerts: a.alerts ?? t.extra.alerts,
        nagEveryMinutes: a.nag_every_minutes,
        nagMax: a.nag_max,
        alwaysSend: a.always_send,
        link: a.link,
      };
      const r = await createReminder(input, "claude_mcp", now);
      return {
        data: { id: r.id, title: r.title, channels: r.channels, alerts: r.alerts, by: "Claude · MCP", ...confirmText(r) },
        link: `/reminders/${r.id}`,
      };
    },
  }),
  tool({
    name: "update_reminder",
    description: "Change any field of a reminder. Same formats as create_reminder.",
    input: {
      id: z.number().int(),
      title: z.string().optional(),
      message: z.string().optional(),
      at: z.string().optional(),
      time_zone: z.string().optional(),
      repeat: z.string().optional().describe("RRULE, plain text, or 'never'"),
      channels: z.array(channelEnum).optional(),
      alerts: z.array(z.number().int().min(0)).optional(),
      nag_every_minutes: z.number().int().min(0).optional(),
      nag_max: z.number().int().min(0).optional(),
      always_send: z.boolean().optional(),
      link: linkSchema.nullable().optional(),
    },
    handler: async (a) => {
      const refused = await requireChannels(a.channels);
      if (refused) return { error: refused };
      const patch: Partial<ReminderInput> = {};
      if (a.at !== undefined || a.repeat !== undefined || a.time_zone !== undefined) {
        const t = await resolveTiming(a);
        if (t.startAt) patch.startAt = t.startAt;
        if (t.rrule !== undefined) patch.rrule = t.rrule;
        if (a.time_zone) patch.timeZone = t.tz;
      }
      if (a.title !== undefined) patch.title = a.title;
      if (a.message !== undefined) patch.message = a.message;
      if (a.channels !== undefined) patch.channels = a.channels;
      if (a.alerts !== undefined) patch.alerts = a.alerts;
      if (a.nag_every_minutes !== undefined) patch.nagEveryMinutes = a.nag_every_minutes;
      if (a.nag_max !== undefined) patch.nagMax = a.nag_max;
      if (a.always_send !== undefined) patch.alwaysSend = a.always_send;
      if (a.link !== undefined) patch.link = a.link;
      const r = await updateReminder(a.id, patch, "claude_mcp");
      return { data: { id: r.id, title: r.title, channels: r.channels, alerts: r.alerts, by: "Claude · MCP", ...confirmText(r) }, link: `/reminders/${r.id}` };
    },
  }),
  tool({
    name: "complete_reminder",
    description: "Mark a reminder done. Recurring reminders move on to their next occurrence.",
    input: { id: z.number().int() },
    handler: async ({ id }) => {
      const r = await completeReminder(id, "claude_mcp", "mcp");
      return { data: { id, status: r.status, next: r.status === "done" ? null : fmtWhen(r.dueAt!, r.timeZone) }, link: `/reminders/${id}` };
    },
  }),
  tool({
    name: "snooze_reminder",
    description: "Snooze by a duration in minutes, to a time (ISO or 'tomorrow morning'), or 'tomorrow' (09:00).",
    input: {
      id: z.number().int(),
      minutes: z.number().int().positive().optional(),
      until: z.string().optional(),
    },
    handler: async ({ id, minutes, until }) => {
      const tz = await getTimeZone();
      let spec: Parameters<typeof snoozeReminder>[1];
      if (until && /^tomorrow$/i.test(until.trim())) spec = { preset: "tomorrow" };
      else if (until) {
        const d = resolveAt(until, tz);
        if (!d) return { error: `Could not understand "${until}".` };
        spec = { until: d };
      } else spec = { minutes: minutes ?? 60 };
      const r = await snoozeReminder(id, spec, "claude_mcp", "mcp");
      return { data: { id, snoozed_until: r.dueAt?.toISOString(), when: fmtWhen(r.dueAt!, r.timeZone) }, link: `/reminders/${id}` };
    },
  }),
  tool({
    name: "pause_reminder",
    description: "Pause a reminder (no sends until resumed).",
    input: { id: z.number().int() },
    handler: async ({ id }) => {
      await setPaused(id, true, "claude_mcp", "mcp");
      return { data: { id, paused: true }, link: `/reminders/${id}` };
    },
  }),
  tool({
    name: "resume_reminder",
    description: "Resume a paused reminder.",
    input: { id: z.number().int() },
    handler: async ({ id }) => {
      await setPaused(id, false, "claude_mcp", "mcp");
      return { data: { id, paused: false }, link: `/reminders/${id}` };
    },
  }),
  tool({
    name: "delete_reminder",
    description: "Delete a reminder and its delivery log. Needs confirm: true.",
    destructive: true,
    input: { id: z.number().int() },
    preview: async ({ id }) => {
      const r = await getReminder(id);
      if (!r) return { error: `Reminder ${id} not found.` };
      return {
        data: {
          id,
          title: r.reminder.title,
          when: r.reminder.whenText,
          repeats: r.reminder.rrule ? r.reminder.repeatText : null,
          deliveryLogEntries: r.deliveries.length >= 50 ? "50 or more" : r.deliveries.length,
        },
        link: `/reminders/${id}`,
      };
    },
    handler: async ({ id }) => {
      const ok = await deleteReminder(id);
      return ok ? { data: { id, deleted: true }, link: "/reminders" } : { error: `Reminder ${id} not found.` };
    },
  }),
  tool({
    name: "send_test_reminder",
    description: "Send one test message right now on a channel (mail, whatsapp, telegram).",
    input: { channel: channelEnum, reminder_id: z.number().int().optional() },
    handler: async ({ channel, reminder_id }) => {
      const refused = await requireChannels([channel]);
      if (refused) return { error: refused };
      const r = reminder_id ? await getReminder(reminder_id) : null;
      await sendNow(channel, {
        type: "test",
        title: r ? r.reminder.title : "Test from your Command Center",
        body: r ? `Test · due ${r.reminder.whenText}` : `If you can read this, ${CHANNEL_LABEL[channel]} works.`,
        link: r ? `/reminders/${r.reminder.id}` : "/reminders",
        actions: r ? [{ kind: "reminder", id: r.reminder.id }] : undefined,
        reminderId: r?.reminder.id,
      });
      return { data: { sent: true, channel }, link: r ? `/reminders/${r.reminder.id}` : settingsHref("notifications") };
    },
  }),
  tool({
    name: "get_notification_settings",
    description:
      "Channel per notification type (reminder, urgent_news, digest → mail | whatsapp | telegram | off), morning digest time, quiet hours, short content, and which channels are set up. Never returns keys or tokens.",
    readOnly: true,
    input: {},
    handler: async () => {
      const [prefs, status, tz, newsMode] = await Promise.all([getPrefs(), getChannelStatus(), getTimeZone(), getNewsNotifyMode()]);
      return {
        data: {
          time_zone: tz,
          matrix: prefs.matrix,
          types: NOTIFY_TYPES,
          quiet_hours: `${prefs.quietStart}–${prefs.quietEnd}`,
          digest_time: prefs.digestTime,
          urgent_news_mode: newsMode,
          short_content: prefs.shortContent,
          channels: Object.fromEntries(
            (Object.keys(status) as Channel[]).map((c) => [c, { set_up: status[c].configured, enabled: status[c].enabled, ready: status[c].ready }]),
          ),
        },
        link: settingsHref("notifications"),
      };
    },
  }),
  tool({
    name: "update_notification_settings",
    description:
      "Change the channel per type (matrix, e.g. {reminder:'telegram', urgent_news:'off', digest:'mail'}), quiet hours (start/end HH:MM), morning digest time (HH:MM) or short content. When urgent news is sent is set in News settings (update_urgency_settings notifyMode).",
    input: {
      matrix: z.record(z.string(), z.enum(["mail", "whatsapp", "telegram", "off"])).optional(),
      quiet_start: z.string().optional(),
      quiet_end: z.string().optional(),
      digest_time: z.string().optional(),
      short_content: z.boolean().optional(),
    },
    handler: async (a) => {
      if (a.matrix) {
        const status = await getChannelStatus();
        for (const v of Object.values(a.matrix)) if (v !== "off" && !status[v].ready) return { error: channelNotReadyMessage(v, status[v]) };
      }
      const patch: Partial<NotifyPrefs> = {};
      if (a.matrix) patch.matrix = a.matrix as NotifyPrefs["matrix"];
      if (a.quiet_start) patch.quietStart = a.quiet_start;
      if (a.quiet_end) patch.quietEnd = a.quiet_end;
      if (a.digest_time) patch.digestTime = a.digest_time;
      if (a.short_content !== undefined) patch.shortContent = a.short_content;
      let p: NotifyPrefs;
      try {
        p = await updatePrefs(patch);
      } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) };
      }
      return {
        data: {
          matrix: p.matrix,
          quiet_hours: `${p.quietStart}–${p.quietEnd}`,
          digest_time: p.digestTime,
          short_content: p.shortContent,
        },
        link: settingsHref("notifications"),
      };
    },
  }),
  tool({
    name: "list_notifications",
    description: "What was sent (and what is scheduled) in the last N days, newest first.",
    readOnly: true,
    input: { days: z.number().int().min(1).max(60).optional(), status: z.enum(["pending", "sent", "failed"]).optional() },
    handler: async ({ days, status }) => {
      const since = new Date(Date.now() - (days ?? 7) * 86400000);
      const conds = [gte(notifications.createdAt, since)];
      if (status) conds.push(eq(notifications.status, status));
      const rows = await db
        .select({
          id: notifications.id,
          type: notifications.type,
          channel: notifications.channel,
          title: notifications.title,
          status: notifications.status,
          scheduled_for: notifications.scheduledFor,
          sent_at: notifications.sentAt,
          attempts: notifications.attempts,
          error: notifications.error,
          reminder_id: notifications.reminderId,
          task_id: notifications.taskId,
        })
        .from(notifications)
        .where(and(...conds))
        .orderBy(desc(notifications.createdAt))
        .limit(100);
      return { data: { count: rows.length, notifications: rows }, link: settingsHref("notifications") };
    },
  }),
];
