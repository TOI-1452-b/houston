// Owned by milestone "8 · Calendar" (VITA-125). MCP tools for the Calendar module.
// Tools here are only listed while the module is active (see src/mcp/server.ts).
// Every write goes through the sync engine's outbox, exactly like the UI. No credentials in any response.
import { z } from "zod";
import type { ToolDef, ToolResult } from "../types";
import {
  blockTimeForTask,
  createEvent,
  deleteEvent,
  eventLink,
  findFreeTime,
  getEvent,
  getRange,
  listCalendarViews,
  moveEvent,
  rangeFor,
  resolveCalendar,
  respondToEvent,
  updateCalendar,
  updateEvent,
  type CalendarView,
} from "@/server/calendar/events";
import { createBlocker, listBlockerRules, setBlockerRule } from "@/server/calendar/blockers";
import { getUserTz } from "@/server/calendar/config";
import { addDays, isoInZone, isValidTimeZone, parseUserTime, startOfDay, ymd, zonedParts, zonedToUtc } from "@/server/calendar/time";
import { CALENDAR_COLORS } from "@/server/calendar/accounts";
import { db } from "@/db";
import { calendarEvents } from "@/db/schema";
import { eq } from "drizzle-orm";
import type { Occurrence } from "@/server/calendar/pure";

function tool<S extends z.ZodRawShape>(def: ToolDef<S>): ToolDef {
  return def as unknown as ToolDef;
}

const calRef = z.union([z.string(), z.number()]);
const tzArg = z.string().optional().describe("IANA time zone for the given times. Default: the user's time zone (Settings).");
const RANGE = z.enum(["today", "tomorrow", "this_week", "next_week"]);

async function zone(tz?: string) {
  if (tz && isValidTimeZone(tz)) return tz;
  return getUserTz();
}

function time(input: string, tz: string, what: string): Date {
  const d = parseUserTime(input, tz);
  if (!d) throw new Error(`Can't read ${what} "${input}". Use ISO like 2026-12-10T15:00 (local) or with an offset.`);
  return d;
}

function calOut(c: CalendarView) {
  return {
    id: c.id,
    name: c.displayName,
    full_name: c.fullName,
    alias: c.alias,
    original_name: c.name,
    color: c.color,
    provider: c.provider,
    account: c.accountName ?? c.accountLabel,
    can_write: c.canWrite,
    mode: c.canWrite ? "two-way" : "read-only",
    visible: c.visible,
    synced: c.enabled,
    default_target: c.isDefaultTarget,
    sync_status: c.accountStatus === "ok" ? (c.live ? "live" : "synced") : c.accountStatus,
    last_sync: c.lastSyncAt,
    last_error: c.lastError,
  };
}

function occOut(o: Occurrence, cals: CalendarView[], tz: string) {
  const name = (id: number) => cals.find((c) => c.id === id)?.fullName ?? String(id);
  return {
    id: o.eventId,
    title: o.title,
    start: o.allDay ? o.start.slice(0, 10) : isoInZone(new Date(o.start), tz),
    end: o.allDay ? o.end.slice(0, 10) : isoInZone(new Date(o.end), tz),
    all_day: o.allDay,
    calendar: name(o.calendarId),
    sources: o.sources.map((s) => name(s.calendarId)),
    location: o.location,
    video_link: o.videoLink,
    attendees: o.attendeeCount,
    my_response: o.myResponse,
    recurring: o.recurring,
    busy_blocker: o.busyBlockerOf != null,
    read_only: !o.canWrite,
    sync: o.syncState,
    conflict: o.conflictWith.length > 0,
    link: eventLink(o.eventId, o.start, tz),
  };
}

/** Resolve a calendar reference or return the options / error (ambiguous → no guessing). */
async function pickCalendar(ref: string | number | undefined, needWrite: boolean): Promise<{ cal?: CalendarView; result?: ToolResult }> {
  if (ref === undefined || ref === null || ref === "") return {};
  const cals = await listCalendarViews();
  const r = resolveCalendar(cals, ref);
  if (!r.cal) return { result: { error: r.error, data: { options: (r.options ?? cals.filter((c) => c.enabled)).map(calOut) } } };
  if (needWrite && !r.cal.canWrite) {
    const alt = cals.filter((c) => c.canWrite && c.enabled);
    return {
      result: {
        error: `${r.cal.fullName} is read-only (Proton share link) and can't receive events. Use one of the writable calendars.`,
        data: { suggested: alt.find((c) => c.isDefaultTarget) ? calOut(alt.find((c) => c.isDefaultTarget)!) : alt[0] ? calOut(alt[0]) : null, options: alt.map(calOut) },
      },
    };
  }
  return { cal: r.cal };
}

async function detail(id: number, tz: string) {
  const e = await getEvent(id);
  if (!e) return null;
  return {
    id: e.id,
    title: e.title,
    calendar: e.calendar,
    start: e.allDay ? e.start.slice(0, 10) : isoInZone(new Date(e.start), tz),
    end: e.allDay ? e.end.slice(0, 10) : isoInZone(new Date(e.end), tz),
    time_zone: tz,
    event_time_zone: e.timeZone,
    all_day: e.allDay,
    recurring: e.recurring,
    rrule: e.rrule,
    location: e.location,
    video_link: e.videoLink,
    attendees: e.attendees,
    my_response: e.myResponse,
    notes: e.notes,
    read_only: !e.canWrite,
    busy_blocker: e.busyBlockerOf != null,
    created_by: e.createdBy === "claude_mcp" ? "Claude · MCP" : e.createdBy,
    sync: e.syncState === "pending" ? "saving… (written to the provider within seconds)" : e.syncState,
    sync_error: e.syncError,
    linked_task: e.linkedTask,
  };
}

const attendeesArg = z
  .array(z.object({ email: z.string(), name: z.string().optional() }))
  .optional()
  .describe("People to invite.");

export const calendarTools: ToolDef[] = [
  tool({
    name: "list_calendars",
    description: "Connected calendar accounts and calendars with alias, color, provider, can_write and sync status.",
    input: {},
    readOnly: true,
    handler: async () => {
      const cals = await listCalendarViews();
      return { data: { calendars: cals.map(calOut), palette: CALENDAR_COLORS }, link: "/calendar" };
    },
  }),

  tool({
    name: "list_events",
    description:
      "Events in a range across all visible calendars. Merged duplicates are returned once with all sources. Times are in the user's time zone unless `time_zone` is given.",
    input: {
      range: RANGE.optional().describe("Shortcut range. Ignored when from/to are given. Default: today."),
      from: z.string().optional().describe("Start (ISO date or date-time)."),
      to: z.string().optional().describe("End (exclusive)."),
      calendars: z.array(calRef).optional().describe("Calendar ids / aliases / names. Default: all visible."),
      meetings_only: z.boolean().optional().describe("Only events with attendees."),
      all_day: z.boolean().optional().describe("true = only all-day, false = hide all-day."),
      hide_declined: z.boolean().optional(),
      hide_busy_blockers: z.boolean().optional(),
      query: z.string().optional().describe("Text search in title, location, notes."),
      time_zone: tzArg,
    },
    readOnly: true,
    handler: async (a) => {
      const tz = await zone(a.time_zone);
      const r = rangeFor(a.range ?? "today", tz);
      const from = a.from ? time(a.from, tz, "from") : a.range ? r.from : startOfDay(new Date(), tz);
      const to = a.to ? time(a.to, tz, "to") : a.range ? r.to : addDays(from, 1, tz);
      const cals = await listCalendarViews();
      let ids: number[] | undefined;
      if (a.calendars?.length) {
        ids = [];
        for (const ref of a.calendars) {
          const res = resolveCalendar(cals, ref);
          if (!res.cal) return { error: res.error, data: { options: (res.options ?? cals).map(calOut) } };
          ids.push(res.cal.id);
        }
      }
      const { occurrences, conflicts } = await getRange({ from, to, calendarIds: ids, query: a.query }, cals);
      const list = occurrences.filter(
        (o) =>
          (!a.meetings_only || o.attendeeCount > 0) &&
          (a.all_day === undefined || o.allDay === a.all_day) &&
          (!a.hide_declined || o.myResponse !== "declined") &&
          (!a.hide_busy_blockers || o.busyBlockerOf == null),
      );
      return {
        data: { time_zone: tz, from: isoInZone(from, tz), to: isoInZone(to, tz), count: list.length, conflicts: conflicts.length, events: list.map((o) => occOut(o, cals, tz)) },
        link: `/calendar?date=${ymd(from, tz)}`,
      };
    },
  }),

  tool({
    name: "get_event",
    description: "One event with attendees, location, video link, notes, source calendar and sync state.",
    input: { id: z.number() },
    readOnly: true,
    handler: async ({ id }) => {
      const tz = await getUserTz();
      const d = await detail(id, tz);
      if (!d) return { error: `Event ${id} not found.` };
      return { data: d, link: eventLink(id, d.start, tz) };
    },
  }),

  tool({
    name: "create_event",
    description:
      "Create an event. It shows in the dashboard at once and is written to Google / Microsoft / iCloud by the sync engine. `calendar` is optional (alias, name or id); without it the smart target rule picks one. `block_in` adds private 'Busy' blockers in other calendars. Read-only calendars (Proton) are rejected.",
    input: {
      title: z.string(),
      start: z.string().describe("ISO date-time, e.g. 2026-12-10T15:00 (local) or with offset. Date only for all-day."),
      end: z.string().optional(),
      duration_minutes: z.number().int().positive().optional().describe("Used when `end` is missing. Default 60."),
      all_day: z.boolean().optional(),
      location: z.string().optional(),
      notes: z.string().optional(),
      video_link: z.string().optional(),
      attendees: attendeesArg,
      calendar: calRef.optional(),
      block_in: z.array(calRef).optional().describe("Calendars that get a private 'Busy' blocker for this event."),
      time_zone: tzArg,
    },
    handler: async (a) => {
      const tz = await zone(a.time_zone);
      const start = time(a.start, tz, "start");
      const end = a.end ? time(a.end, tz, "end") : new Date(start.getTime() + (a.all_day ? 1440 : (a.duration_minutes ?? 60)) * 60000);
      const target = await pickCalendar(a.calendar, true);
      if (target.result) return target.result;
      const blockCals: CalendarView[] = [];
      for (const ref of a.block_in ?? []) {
        const b = await pickCalendar(ref, true);
        if (b.result) return b.result;
        blockCals.push(b.cal!);
      }
      const { event, calendar } = await createEvent(
        {
          title: a.title,
          start,
          end,
          allDay: a.all_day,
          timeZone: tz,
          location: a.location,
          notes: a.notes,
          videoLink: a.video_link,
          attendees: a.attendees?.map((x) => ({ email: x.email, name: x.name, response: "needsAction" as const })),
          calendarId: target.cal?.id ?? null,
        },
        "claude_mcp",
      );
      const blockers = [];
      for (const c of blockCals) {
        if (c.id === calendar.id) continue;
        const b = await createBlocker(event, c.id, null);
        blockers.push({ id: b.id, calendar: c.fullName });
      }
      return {
        data: {
          event: await detail(event.id, tz),
          target_calendar: calOut(calendar),
          picked_by: target.cal ? "requested" : "smart target rule",
          busy_blockers: blockers,
          sync_state: "saving… the event is in the dashboard now and is written to the provider within seconds.",
        },
        link: eventLink(event.id, event.startsAt, tz),
      };
    },
  }),

  tool({
    name: "update_event",
    description:
      "Change time, title, location, notes or attendees of an event. For recurring events the whole series changes: a new start shifts every occurrence by the same amount. Pass occurrence_start (the start of the occurrence you mean, from list_events) to say which occurrence the new start refers to; without it only the time of day changes and the series keeps its dates.",
    input: {
      id: z.number(),
      title: z.string().optional(),
      start: z.string().optional(),
      end: z.string().optional(),
      duration_minutes: z.number().int().positive().optional(),
      location: z.string().optional(),
      notes: z.string().optional(),
      video_link: z.string().optional(),
      attendees: attendeesArg,
      calendar: calRef.optional().describe("Move to this calendar (same as move_event)."),
      notify_attendees: z.boolean().optional().describe("Send updates to attendees. Default true."),
      time_zone: tzArg,
      occurrence_start: z
        .string()
        .optional()
        .describe("Recurring events only: start of the occurrence that `start` refers to (ISO, from list_events)."),
    },
    handler: async (a) => {
      const tz = await zone(a.time_zone);
      const cur = await getEvent(a.id);
      if (!cur) return { error: `Event ${a.id} not found.` };
      if (!cur.canWrite) return { error: `"${cur.title}" is in a read-only calendar (${cur.calendar}). It can't be edited here.` };
      const start = a.start ? time(a.start, tz, "start") : undefined;
      let end = a.end ? time(a.end, tz, "end") : undefined;
      if (!end && a.duration_minutes) end = new Date((start ?? new Date(cur.start)).getTime() + a.duration_minutes * 60000);
      if (start && !end) end = new Date(start.getTime() + (Date.parse(cur.end) - Date.parse(cur.start)));
      // A series master: never set its first date to the requested day (that would drop every
      // earlier occurrence). Shift relative to the given occurrence, or by time of day only.
      let occurrenceStart: Date | undefined;
      if (cur.rrule && (start || end)) {
        // The occurrence the new times refer to: given, or the one on the same local day.
        let occ: Date;
        if (a.occurrence_start) occ = time(a.occurrence_start, tz, "occurrence_start");
        else {
          const day = zonedParts(start ?? end!, tz);
          const first = zonedParts(new Date(cur.start), tz);
          occ = zonedToUtc(day.y, day.m, day.d, first.h, first.mi, 0, tz);
        }
        if (start) occurrenceStart = occ;
        // Only the end moved: keep the series start, change the length.
        else end = new Date(Date.parse(cur.start) + (end!.getTime() - occ.getTime()));
      }
      await updateEvent(
        a.id,
        {
          title: a.title,
          start,
          end,
          location: a.location,
          notes: a.notes,
          videoLink: a.video_link,
          attendees: a.attendees?.map((x) => ({ email: x.email, name: x.name, response: "needsAction" as const })),
          notifyAttendees: a.notify_attendees,
          occurrenceStart,
        },
        "claude_mcp",
      );
      if (a.calendar !== undefined) {
        const t = await pickCalendar(a.calendar, true);
        if (t.result) return t.result;
        await moveEvent(a.id, t.cal!.id, { notifyAttendees: a.notify_attendees }, "claude_mcp");
      }
      const d = await detail(a.id, tz);
      return { data: d ?? { moved: true }, link: d ? eventLink(a.id, d.start, tz) : "/calendar" };
    },
  }),

  tool({
    name: "move_event",
    description:
      "Move an event to another calendar. Same provider: native move. Different providers: created in the target and deleted in the source (title, time, notes, video link kept). If the event has attendees, set notify_attendees after asking the user.",
    input: { id: z.number(), calendar: calRef, notify_attendees: z.boolean().optional().describe("Invite attendees from the new calendar. Ask the user first.") },
    handler: async (a) => {
      const tz = await getUserTz();
      const cur = await getEvent(a.id);
      if (!cur) return { error: `Event ${a.id} not found.` };
      const t = await pickCalendar(a.calendar, true);
      if (t.result) return t.result;
      if (cur.attendees.length && a.notify_attendees === undefined) {
        return {
          error: `"${cur.title}" has ${cur.attendees.length} attendees. Ask the user whether they should be informed, then call again with notify_attendees true or false.`,
          data: { attendees: cur.attendees.map((x) => x.email) },
        };
      }
      const r = await moveEvent(a.id, t.cal!.id, { notifyAttendees: a.notify_attendees }, "claude_mcp");
      return { data: { event: await detail(r.event.id, tz), mode: r.mode, calendar: calOut(r.calendar) }, link: eventLink(r.event.id, r.event.startsAt, tz) };
    },
  }),

  tool({
    name: "delete_event",
    description: "Delete an event (whole series for recurring). Needs confirm: true. With attendees, ask whether to notify them and pass notify_attendees.",
    input: { id: z.number(), notify_attendees: z.boolean().optional() },
    destructive: true,
    preview: async (a) => {
      const tz = await getUserTz();
      const d = await detail(a.id, tz);
      if (!d) return { error: `Event ${a.id} not found.` };
      const cur = await getEvent(a.id);
      return {
        data: {
          id: d.id,
          title: d.title,
          calendar: d.calendar,
          start: d.start,
          end: d.end,
          recurring: d.recurring ? "the whole series is deleted" : false,
          attendees: cur?.attendees.map((x) => x.email) ?? [],
          readOnly: cur ? !cur.canWrite : false,
        },
        link: eventLink(d.id, d.start, tz),
      };
    },
    handler: async (a) => {
      const cur = await getEvent(a.id);
      if (!cur) return { error: `Event ${a.id} not found.` };
      if (!cur.canWrite) return { error: `"${cur.title}" is in a read-only calendar (${cur.calendar}).` };
      if (cur.attendees.length > 1 && a.notify_attendees === undefined) {
        return { error: `"${cur.title}" has attendees. Ask the user whether to notify them, then call again with notify_attendees.`, data: { attendees: cur.attendees.map((x) => x.email) } };
      }
      const r = await deleteEvent(a.id, { notifyAttendees: a.notify_attendees }, "claude_mcp");
      return { data: r, link: "/calendar" };
    },
  }),

  tool({
    name: "respond_to_event",
    description: "Accept, decline or tentatively accept an invitation (Google and Microsoft).",
    input: { id: z.number(), response: z.enum(["accepted", "declined", "tentative"]) },
    handler: async (a) => {
      await respondToEvent(a.id, a.response);
      const tz = await getUserTz();
      const d = await detail(a.id, tz);
      return { data: d, link: d ? eventLink(a.id, d.start, tz) : "/calendar" };
    },
  }),

  tool({
    name: "find_free_time",
    description: "Free slots across all visible calendars. Same result as the Calendar page 'Find time'.",
    input: {
      duration_minutes: z.number().int().positive(),
      range: RANGE.optional().describe("Default this_week."),
      from: z.string().optional(),
      to: z.string().optional(),
      work_hours_only: z.boolean().optional().describe("Default true."),
      limit: z.number().int().positive().optional(),
      time_zone: tzArg,
    },
    readOnly: true,
    handler: async (a) => {
      const tz = await zone(a.time_zone);
      const r = rangeFor(a.range ?? "this_week", tz);
      const from = a.from ? time(a.from, tz, "from") : r.from;
      const to = a.to ? time(a.to, tz, "to") : r.to;
      const slots = await findFreeTime({ durationMin: a.duration_minutes, from, to, workHoursOnly: a.work_hours_only ?? true, limit: a.limit ?? 10 });
      return {
        data: {
          time_zone: tz,
          slots: slots.map((s) => ({ start: isoInZone(new Date(s.start), tz), end: isoInZone(new Date(s.end), tz), free_until: isoInZone(new Date(s.gapEnd), tz) })),
        },
        link: `/calendar?date=${ymd(from, tz)}&find=${a.duration_minutes}`,
      };
    },
  }),

  tool({
    name: "get_conflicts",
    description: "Overlapping events from different calendars in a range (excludes all-day, declined and busy blockers).",
    input: { range: RANGE.optional().describe("Default this_week."), from: z.string().optional(), to: z.string().optional(), time_zone: tzArg },
    readOnly: true,
    handler: async (a) => {
      const tz = await zone(a.time_zone);
      const r = rangeFor(a.range ?? "this_week", tz);
      const from = a.from ? time(a.from, tz, "from") : r.from;
      const to = a.to ? time(a.to, tz, "to") : r.to;
      const cals = await listCalendarViews();
      const { occurrences, conflicts } = await getRange({ from, to }, cals);
      const byKey = new Map(occurrences.map((o) => [o.key, o]));
      return {
        data: {
          time_zone: tz,
          conflicts: conflicts.map((c) => ({
            overlap_start: isoInZone(new Date(c.start), tz),
            overlap_end: isoInZone(new Date(c.end), tz),
            events: [byKey.get(c.a)!, byKey.get(c.b)!].map((o) => occOut(o, cals, tz)),
          })),
        },
        link: `/calendar?date=${ymd(from, tz)}`,
      };
    },
  }),

  tool({
    name: "block_time_for_task",
    description: "Find a free slot (or use `start`) and create a linked focus event 'Focus: {task}' in the smart target calendar.",
    input: {
      task_id: z.number(),
      duration_minutes: z.number().int().positive().optional().describe("Default: task estimate or 60."),
      start: z.string().optional(),
      range: RANGE.optional().describe("Where to search. Default this_week."),
      calendar: calRef.optional(),
      time_zone: tzArg,
    },
    handler: async (a) => {
      const tz = await zone(a.time_zone);
      const target = await pickCalendar(a.calendar, true);
      if (target.result) return target.result;
      const r = rangeFor(a.range ?? "this_week", tz);
      const res = await blockTimeForTask(
        a.task_id,
        { start: a.start ? time(a.start, tz, "start") : undefined, durationMin: a.duration_minutes, from: r.from, to: r.to, calendarId: target.cal?.id ?? null },
        "claude_mcp",
      );
      return { data: { task: res.task, event: await detail(res.event.id, tz), calendar: calOut(res.calendar) }, link: eventLink(res.event.id, res.event.startsAt, tz) };
    },
  }),

  tool({
    name: "update_calendar",
    description: "Change a calendar's alias, color (#RRGGBB, see list_calendars palette), visibility or make it the default target. No credentials.",
    input: {
      calendar: calRef,
      alias: z.string().optional().describe("Empty string clears the alias."),
      color: z.string().optional(),
      visible: z.boolean().optional(),
      default_target: z.boolean().optional(),
    },
    handler: async (a) => {
      const t = await pickCalendar(a.calendar, false);
      if (t.result) return t.result;
      await updateCalendar(t.cal!.id, { alias: a.alias, color: a.color, visible: a.visible, isDefaultTarget: a.default_target || undefined });
      const c = (await listCalendarViews()).find((x) => x.id === t.cal!.id)!;
      return { data: calOut(c), link: "/calendar" };
    },
  }),

  tool({
    name: "list_busy_blocker_rules",
    description: "Busy blocker rules: events in the source calendar are mirrored as private 'Busy' blocks in the target.",
    input: {},
    readOnly: true,
    handler: async () => {
      const cals = await listCalendarViews();
      const name = (id: number) => cals.find((c) => c.id === id)?.fullName ?? String(id);
      const rules = await listBlockerRules();
      return {
        data: rules.map((r) => ({ id: r.id, source: name(r.sourceCalendarId), target: name(r.targetCalendarId), enabled: r.enabled, work_hours_only: r.workHoursOnly, skip_all_day: r.skipAllDay })),
        link: "/calendar#blockers",
      };
    },
  }),

  tool({
    name: "set_busy_blocker_rule",
    description: "Create or update a busy blocker rule (source → target). Proton can be a source, never a target.",
    input: {
      id: z.number().optional().describe("Existing rule id to update."),
      source: calRef,
      target: calRef,
      enabled: z.boolean().optional(),
      work_hours_only: z.boolean().optional(),
      skip_all_day: z.boolean().optional(),
    },
    handler: async (a) => {
      const s = await pickCalendar(a.source, false);
      if (s.result) return s.result;
      const t = await pickCalendar(a.target, true);
      if (t.result) return t.result;
      const r = await setBlockerRule({ id: a.id, sourceCalendarId: s.cal!.id, targetCalendarId: t.cal!.id, enabled: a.enabled, workHoursOnly: a.work_hours_only, skipAllDay: a.skip_all_day });
      const blockers = await db.select({ id: calendarEvents.id }).from(calendarEvents).where(eq(calendarEvents.blockerRuleId, r.id));
      return { data: { id: r.id, source: s.cal!.fullName, target: t.cal!.fullName, enabled: r.enabled, blockers: blockers.length }, link: "/calendar#blockers" };
    },
  }),
];
