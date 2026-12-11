// Calendar service layer: the only API the UI, overview tile, ⌘K and MCP use.
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gt, ilike, inArray, isNotNull, isNull, lt, ne, or } from "drizzle-orm";
import { db } from "@/db";
import { activity, calendarAccounts, calendarEvents, calendars, calendarTargetRules, tasks, type Attendee } from "@/db/schema";
import { PROVIDER_LABEL, PROVIDER_POLL_SECONDS } from "./connectors";
import type { Provider } from "./connectors/types";
import { CONNECTORS } from "./connectors";
import { enqueue } from "./outbox";
import { BLOCKER_MARKER, scheduleBlockers } from "./blockers";
import { getPrefs, getUserTz } from "./config";
import {
  detectConflicts,
  findFreeSlots,
  freeMinutes,
  mergeDuplicates,
  pickTargetCalendar,
  type Conflict,
  type FreeSlot,
  type Occurrence,
} from "./pure";
import { expandRecurrence } from "./recurrence";
import { addDays, startOfDay, startOfWeek, ymd, zonedParts, zonedToUtc } from "./time";

export type Actor = "user" | "claude_mcp" | "system";
type EvRow = typeof calendarEvents.$inferSelect;

/* ---------- Calendars ---------- */

export type CalendarView = {
  id: number;
  accountId: number;
  provider: Provider;
  providerLabel: string;
  accountLabel: string;
  accountName: string | null;
  name: string;
  alias: string | null;
  /** alias ?? name */
  displayName: string;
  /** "Google · Personal" */
  fullName: string;
  color: string;
  visible: boolean;
  enabled: boolean;
  canWrite: boolean;
  isDefaultTarget: boolean;
  accountStatus: string;
  lastSyncAt: string | null;
  lastError: string | null;
  pollSeconds: number;
  live: boolean;
  sample: boolean;
};

export async function listCalendarViews(): Promise<CalendarView[]> {
  const rows = await db
    .select({ c: calendars, a: calendarAccounts })
    .from(calendars)
    .innerJoin(calendarAccounts, eq(calendars.accountId, calendarAccounts.id))
    .orderBy(asc(calendarAccounts.id), desc(calendars.isDefaultTarget), asc(calendars.name));
  const now = Date.now();
  return rows.map(({ c, a }) => {
    const displayName = c.alias || c.name;
    return {
      id: c.id,
      accountId: a.id,
      provider: a.provider,
      providerLabel: PROVIDER_LABEL[a.provider],
      accountLabel: a.label,
      accountName: a.accountName,
      name: c.name,
      alias: c.alias,
      displayName,
      fullName: `${PROVIDER_LABEL[a.provider]} · ${displayName}`,
      color: c.color,
      visible: c.visible,
      enabled: c.enabled,
      canWrite: c.canWrite,
      isDefaultTarget: c.isDefaultTarget,
      accountStatus: a.status,
      lastSyncAt: a.lastSyncAt?.toISOString() ?? null,
      lastError: a.lastError,
      pollSeconds: PROVIDER_POLL_SECONDS[a.provider],
      live: (a.subscriptions ?? []).some((s) => Date.parse(s.expiresAt) > now),
      sample: a.sample,
    };
  });
}

/** Resolve "Work", "Google · Personal", an id, or a name. Ambiguous → options instead of a guess. */
export function resolveCalendar(cals: CalendarView[], ref: string | number): { cal?: CalendarView; options?: CalendarView[]; error?: string } {
  if (typeof ref === "number" || /^\d+$/.test(String(ref))) {
    const c = cals.find((x) => x.id === Number(ref));
    return c ? { cal: c } : { error: `No calendar with id ${ref}.` };
  }
  const q = String(ref).trim().toLowerCase();
  const tiers = [
    (c: CalendarView) => c.fullName.toLowerCase() === q,
    (c: CalendarView) => (c.alias ?? "").toLowerCase() === q,
    (c: CalendarView) => c.name.toLowerCase() === q,
    (c: CalendarView) => `${c.providerLabel} ${c.displayName}`.toLowerCase() === q || c.accountLabel.toLowerCase() === q,
    (c: CalendarView) => c.fullName.toLowerCase().includes(q),
  ];
  for (const t of tiers) {
    const m = cals.filter((c) => c.enabled && t(c));
    if (m.length === 1) return { cal: m[0] };
    if (m.length > 1) return { options: m, error: `"${ref}" matches ${m.length} calendars. Pick one by id.` };
  }
  return { error: `No calendar matches "${ref}".` };
}

export async function updateCalendar(id: number, patch: { alias?: string | null; color?: string; visible?: boolean; enabled?: boolean; isDefaultTarget?: boolean }) {
  const [cal] = await db.select().from(calendars).where(eq(calendars.id, id));
  if (!cal) throw new Error("Calendar not found.");
  const set: Partial<typeof calendars.$inferInsert> = {};
  if (patch.alias !== undefined) set.alias = patch.alias?.trim() || null;
  if (patch.color !== undefined) {
    if (!/^#[0-9a-f]{6}$/i.test(patch.color)) throw new Error("Color must be #RRGGBB.");
    set.color = patch.color;
  }
  if (patch.visible !== undefined) set.visible = patch.visible;
  if (patch.enabled !== undefined) set.enabled = patch.enabled;
  if (patch.isDefaultTarget) {
    if (!cal.canWrite) throw new Error("Read-only calendars can't receive new events.");
    await db.update(calendars).set({ isDefaultTarget: false }).where(eq(calendars.isDefaultTarget, true));
    set.isDefaultTarget = true;
  }
  if (Object.keys(set).length) await db.update(calendars).set(set).where(eq(calendars.id, id));
}

/* ---------- Reading events ---------- */

export type RangeQuery = {
  from: Date;
  to: Date;
  /** Calendar ids; default = visible + enabled calendars. */
  calendarIds?: number[];
  query?: string;
};

export type RangeResult = { occurrences: Occurrence[]; conflicts: Conflict[] };

/** Expanded, duplicate-merged occurrences with conflicts. The one read path for page, tile and MCP. */
export async function getRange(q: RangeQuery, cals?: CalendarView[]): Promise<RangeResult> {
  const all = cals ?? (await listCalendarViews());
  const ids = q.calendarIds ?? all.filter((c) => c.visible && c.enabled).map((c) => c.id);
  if (!ids.length) return { occurrences: [], conflicts: [] };
  const calMap = new Map(all.map((c) => [c.id, c]));
  const text = q.query?.trim();
  const textCond = text ? or(ilike(calendarEvents.title, `%${text}%`), ilike(calendarEvents.location, `%${text}%`), ilike(calendarEvents.notes, `%${text}%`)) : undefined;

  const [singles, masters] = await Promise.all([
    db
      .select()
      .from(calendarEvents)
      .where(and(inArray(calendarEvents.calendarId, ids), isNull(calendarEvents.rrule), lt(calendarEvents.startsAt, q.to), gt(calendarEvents.endsAt, q.from), ne(calendarEvents.status, "cancelled"), textCond)),
    db
      .select()
      .from(calendarEvents)
      .where(and(inArray(calendarEvents.calendarId, ids), isNotNull(calendarEvents.rrule), lt(calendarEvents.startsAt, q.to), ne(calendarEvents.status, "cancelled"), textCond)),
  ]);
  const exc = masters.length
    ? await db
        .select({ masterId: calendarEvents.masterId, recurrenceId: calendarEvents.recurrenceId })
        .from(calendarEvents)
        .where(inArray(calendarEvents.masterId, masters.map((m) => m.id)))
    : [];
  const replaced = new Set(exc.filter((e) => e.recurrenceId).map((e) => `${e.masterId}:${Math.round(e.recurrenceId!.getTime() / 60000)}`));

  const out: Occurrence[] = [];
  for (const e of singles) out.push(toOcc(e, e.startsAt, e.endsAt, calMap));
  for (const m of masters) {
    const dur = m.endsAt.getTime() - m.startsAt.getTime();
    for (const s of expandRecurrence({ ...m, rrule: m.rrule! }, q.from, q.to)) {
      if (replaced.has(`${m.id}:${Math.round(s.getTime() / 60000)}`)) continue;
      out.push(toOcc(m, s, new Date(s.getTime() + dur), calMap));
    }
  }
  // All-day events are stored as UTC midnights (end exclusive), not instants: compare their dates
  // with the local dates of the range, or yesterday's all-day event overlaps today east of UTC.
  const tz = await getUserTz();
  const firstDay = ymd(q.from, tz);
  const lastDay = ymd(new Date(q.to.getTime() - 1), tz);
  const inRange = (o: Occurrence) => !o.allDay || (o.start.slice(0, 10) <= lastDay && o.end.slice(0, 10) > firstDay);
  const occurrences = mergeDuplicates(out.filter(inRange)).sort((a, b) => Date.parse(a.start) - Date.parse(b.start) || Number(b.allDay) - Number(a.allDay));
  const conflicts = detectConflicts(occurrences);
  return { occurrences, conflicts };
}

function toOcc(e: EvRow, start: Date, end: Date, cals: Map<number, CalendarView>): Occurrence {
  const cal = cals.get(e.calendarId);
  return {
    key: `${e.id}:${start.getTime()}`,
    eventId: e.id,
    calendarId: e.calendarId,
    title: e.title,
    start: start.toISOString(),
    end: end.toISOString(),
    allDay: e.allDay,
    status: e.status,
    location: e.location,
    videoLink: e.videoLink,
    attendeeCount: e.attendees?.length ?? 0,
    attendeeNames: (e.attendees ?? []).slice(0, 6).map((a) => a.name || a.email),
    notesPreview: e.notes ? e.notes.replace(BLOCKER_MARKER, "").trim().slice(0, 180) || null : null,
    myResponse: e.myResponse,
    icalUid: e.icalUid,
    busyBlockerOf: e.busyBlockerOf,
    recurring: !!e.rrule || !!e.masterId,
    syncState: e.syncState,
    syncError: e.syncError,
    createdBy: e.createdBy,
    canWrite: !!cal?.canWrite,
    sources: [{ eventId: e.id, calendarId: e.calendarId }],
    conflictWith: [],
  };
}

export type EventDetail = {
  id: number;
  calendarId: number;
  calendar: string;
  title: string;
  start: string;
  end: string;
  timeZone: string | null;
  allDay: boolean;
  recurring: boolean;
  rrule: string | null;
  status: string;
  location: string | null;
  videoLink: string | null;
  attendees: Attendee[];
  myResponse: string | null;
  notes: string | null;
  busyBlockerOf: number | null;
  createdBy: string;
  syncState: string;
  syncError: string | null;
  canWrite: boolean;
  linkedTask: { id: number; title: string; status: string } | null;
};

export async function getEvent(id: number): Promise<EventDetail | null> {
  const [e] = await db.select().from(calendarEvents).where(eq(calendarEvents.id, id));
  if (!e) return null;
  const cals = await listCalendarViews();
  const cal = cals.find((c) => c.id === e.calendarId);
  const master = e.masterId ? (await db.select().from(calendarEvents).where(eq(calendarEvents.id, e.masterId)))[0] : null;
  const [task] = await db.select({ id: tasks.id, title: tasks.title, status: tasks.status }).from(tasks).where(eq(tasks.linkedEventId, e.id)).limit(1);
  return {
    id: e.id,
    calendarId: e.calendarId,
    calendar: cal?.fullName ?? "",
    title: e.title,
    start: e.startsAt.toISOString(),
    end: e.endsAt.toISOString(),
    timeZone: e.timeZone,
    allDay: e.allDay,
    recurring: !!e.rrule || !!master,
    rrule: e.rrule ?? master?.rrule ?? null,
    status: e.status,
    location: e.location,
    videoLink: e.videoLink,
    attendees: e.attendees ?? [],
    myResponse: e.myResponse,
    notes: e.notes,
    busyBlockerOf: e.busyBlockerOf,
    createdBy: e.createdBy,
    syncState: e.syncState,
    syncError: e.syncError,
    canWrite: !!cal?.canWrite,
    linkedTask: task ?? null,
  };
}

/* ---------- Writing events (all through the outbox) ---------- */

export type EventFields = {
  title: string;
  start: Date;
  end: Date;
  allDay?: boolean;
  timeZone?: string;
  location?: string | null;
  notes?: string | null;
  videoLink?: string | null;
  attendees?: Attendee[];
  rrule?: string | null;
};

async function writableCalendar(id: number, cals?: CalendarView[]) {
  const list = cals ?? (await listCalendarViews());
  const cal = list.find((c) => c.id === id);
  if (!cal) throw new Error("Calendar not found.");
  if (!cal.canWrite) {
    const alt = list.find((c) => c.canWrite && c.isDefaultTarget) ?? list.find((c) => c.canWrite);
    throw new Error(`${cal.fullName} is read-only.${alt ? ` Try ${alt.fullName} (id ${alt.id}) instead.` : ""}`);
  }
  return cal;
}

export async function getTargetRules() {
  return db.select().from(calendarTargetRules).orderBy(asc(calendarTargetRules.position), asc(calendarTargetRules.id));
}

/** Smart target calendar for a start time. */
export async function smartTarget(start: Date, cals?: CalendarView[]) {
  const [list, rules, tz] = await Promise.all([cals ?? listCalendarViews(), getTargetRules(), getUserTz()]);
  return pickTargetCalendar(start, tz, rules, list);
}

function validate(f: EventFields) {
  if (!f.title?.trim()) throw new Error("Title is required.");
  if (isNaN(f.start.getTime()) || isNaN(f.end.getTime())) throw new Error("Invalid start or end.");
  if (f.end.getTime() <= f.start.getTime()) throw new Error("End must be after start.");
}

export async function createEvent(f: EventFields & { calendarId?: number | null; notifyAttendees?: boolean }, actor: Actor = "user") {
  validate(f);
  const cals = await listCalendarViews();
  const targetId = f.calendarId ?? (await smartTarget(f.start, cals));
  if (!targetId) throw new Error("No writable calendar connected. Connect Google, Microsoft or iCloud first.");
  const cal = await writableCalendar(targetId, cals);
  const tz = f.timeZone ?? (await getUserTz());
  const allDay = !!f.allDay;
  const [row] = await db
    .insert(calendarEvents)
    .values({
      calendarId: cal.id,
      icalUid: `${randomUUID()}@houston`,
      title: f.title.trim(),
      startsAt: allDay ? utcDate(f.start, tz) : f.start,
      endsAt: allDay ? utcDate(f.end, tz, true) : f.end,
      timeZone: allDay ? null : tz,
      allDay,
      rrule: f.rrule ?? null,
      location: f.location || null,
      notes: f.notes || null,
      videoLink: f.videoLink || null,
      attendees: f.attendees?.length ? f.attendees : null,
      myResponse: f.attendees?.length ? "accepted" : null,
      createdBy: actor,
      syncState: "pending",
    })
    .returning();
  await enqueue("create", cal.id, row.id, { notifyAttendees: f.notifyAttendees ?? true });
  if (actor === "claude_mcp") await logActivity(`Claude created event "${row.title}" in ${cal.fullName}`);
  scheduleBlockers();
  return { event: row, calendar: cal };
}

/** All-day events are stored as UTC midnight of the local date; end exclusive. */
function utcDate(d: Date, tz: string, isEnd = false) {
  const p = zonedParts(d, tz);
  const base = Date.UTC(p.y, p.m - 1, p.d);
  // An end at local midnight already is exclusive; any later time rounds up to the next day.
  return new Date(isEnd && (p.h || p.mi) ? base + 86400000 : base);
}

export async function updateEvent(
  id: number,
  patch: Partial<EventFields> & { occurrenceStart?: Date; notifyAttendees?: boolean },
  actor: Actor = "user",
) {
  const [ev] = await db.select().from(calendarEvents).where(eq(calendarEvents.id, id));
  if (!ev) throw new Error("Event not found.");
  await writableCalendar(ev.calendarId);
  const set: Partial<typeof calendarEvents.$inferInsert> = { updatedAt: new Date(), syncState: "pending", syncError: null };
  if (patch.title !== undefined) set.title = patch.title.trim() || ev.title;
  if (patch.location !== undefined) set.location = patch.location || null;
  if (patch.notes !== undefined) set.notes = patch.notes || null;
  if (patch.videoLink !== undefined) set.videoLink = patch.videoLink || null;
  if (patch.attendees !== undefined) set.attendees = patch.attendees.length ? patch.attendees : null;
  if (patch.allDay !== undefined) set.allDay = patch.allDay;
  if (patch.start || patch.end) {
    let start = patch.start ?? ev.startsAt;
    let end = patch.end ?? ev.endsAt;
    if (ev.rrule && patch.occurrenceStart) {
      // Dragging one occurrence of a series shifts the whole series by the same delta.
      const delta = start.getTime() - patch.occurrenceStart.getTime();
      const len = end.getTime() - start.getTime();
      start = new Date(ev.startsAt.getTime() + delta);
      end = new Date(start.getTime() + len);
    }
    if (end <= start) throw new Error("End must be after start.");
    const allDay = patch.allDay ?? ev.allDay;
    const tz = ev.timeZone ?? (await getUserTz());
    set.startsAt = allDay && patch.start ? utcDate(start, tz) : start;
    set.endsAt = allDay && patch.end ? utcDate(end, tz, true) : end;
    if (!allDay && !ev.timeZone) set.timeZone = tz;
  }
  const [row] = await db.update(calendarEvents).set(set).where(eq(calendarEvents.id, id)).returning();
  await enqueue("update", ev.calendarId, id, { notifyAttendees: patch.notifyAttendees ?? true });
  if (actor === "claude_mcp") await logActivity(`Claude updated event "${row.title}"`);
  scheduleBlockers();
  return row;
}

export async function deleteEvent(id: number, opts: { notifyAttendees?: boolean } = {}, actor: Actor = "user") {
  const [ev] = await db.select().from(calendarEvents).where(eq(calendarEvents.id, id));
  if (!ev) throw new Error("Event not found.");
  await writableCalendar(ev.calendarId);
  const target = ev.masterId ? (await db.select().from(calendarEvents).where(eq(calendarEvents.id, ev.masterId)))[0] ?? ev : ev;
  await db.delete(calendarEvents).where(or(eq(calendarEvents.id, target.id), eq(calendarEvents.masterId, target.id)));
  await db.update(tasks).set({ linkedEventId: null }).where(eq(tasks.linkedEventId, target.id));
  if (target.remoteId) await enqueue("delete", target.calendarId, null, { remoteId: target.remoteId, etag: target.etag, notifyAttendees: !!opts.notifyAttendees });
  if (actor === "claude_mcp") await logActivity(`Claude deleted event "${target.title}"`);
  scheduleBlockers();
  return { deleted: target.id, title: target.title };
}

/**
 * Move to another calendar. Same account with native move → provider move.
 * Otherwise create in target + delete in source, keeping title, time, notes and video link.
 * Attendees are only invited in the new calendar when `notifyAttendees` is confirmed.
 */
export async function moveEvent(id: number, targetCalendarId: number, opts: { notifyAttendees?: boolean } = {}, actor: Actor = "user") {
  const [ev] = await db.select().from(calendarEvents).where(eq(calendarEvents.id, id));
  if (!ev) throw new Error("Event not found.");
  const cals = await listCalendarViews();
  const src = await writableCalendar(ev.calendarId, cals);
  const dst = await writableCalendar(targetCalendarId, cals);
  if (src.id === dst.id) return { event: ev, calendar: dst, mode: "none" as const };
  if (ev.masterId) throw new Error("Move the whole series, not a single occurrence.");

  if (src.accountId === dst.accountId && CONNECTORS[src.provider]({}, {}).capabilities.nativeMove && ev.remoteId) {
    const [row] = await db.update(calendarEvents).set({ calendarId: dst.id, syncState: "pending" }).where(eq(calendarEvents.id, id)).returning();
    const [srcCal] = await db.select({ remoteId: calendars.remoteId }).from(calendars).where(eq(calendars.id, src.id));
    await enqueue("move", dst.id, id, { fromCalendarRemoteId: srcCal.remoteId, notifyAttendees: !!opts.notifyAttendees });
    if (actor === "claude_mcp") await logActivity(`Claude moved "${ev.title}" to ${dst.fullName}`);
    scheduleBlockers();
    return { event: row, calendar: dst, mode: "native" as const };
  }

  const attendees = ev.attendees ?? [];
  const keepAttendees = !!opts.notifyAttendees && attendees.length > 0;
  const notes =
    attendees.length && !keepAttendees
      ? [ev.notes, `Attendees: ${attendees.map((a) => a.name ? `${a.name} <${a.email}>` : a.email).join(", ")}`].filter(Boolean).join("\n\n")
      : ev.notes;
  const [copy] = await db
    .insert(calendarEvents)
    .values({
      calendarId: dst.id,
      icalUid: ev.icalUid ?? `${randomUUID()}@houston`,
      title: ev.title,
      startsAt: ev.startsAt,
      endsAt: ev.endsAt,
      timeZone: ev.timeZone,
      allDay: ev.allDay,
      rrule: ev.rrule,
      exdates: ev.exdates,
      location: ev.location,
      videoLink: ev.videoLink,
      notes,
      attendees: keepAttendees ? attendees : null,
      myResponse: ev.myResponse,
      createdBy: ev.createdBy,
      syncState: "pending",
    })
    .returning();
  await enqueue("create", dst.id, copy.id, { notifyAttendees: keepAttendees });
  await db.update(tasks).set({ linkedEventId: copy.id }).where(eq(tasks.linkedEventId, ev.id));
  await db.delete(calendarEvents).where(or(eq(calendarEvents.id, ev.id), eq(calendarEvents.masterId, ev.id)));
  if (ev.remoteId) await enqueue("delete", src.id, null, { remoteId: ev.remoteId, etag: ev.etag, notifyAttendees: false });
  if (actor === "claude_mcp") await logActivity(`Claude moved "${ev.title}" to ${dst.fullName}`);
  scheduleBlockers();
  return { event: copy, calendar: dst, mode: "copy" as const };
}

export async function respondToEvent(id: number, response: "accepted" | "declined" | "tentative") {
  const [ev] = await db.select().from(calendarEvents).where(eq(calendarEvents.id, id));
  if (!ev) throw new Error("Event not found.");
  const cals = await listCalendarViews();
  const cal = cals.find((c) => c.id === ev.calendarId);
  if (!cal) throw new Error("Calendar not found.");
  if (!CONNECTORS[cal.provider]({}, {}).capabilities.respond) throw new Error(`${cal.providerLabel} doesn't support responding from here.`);
  if (!ev.attendees?.length) throw new Error("This event has no invitation to respond to.");
  await db.update(calendarEvents).set({ myResponse: response, syncState: "pending" }).where(eq(calendarEvents.id, id));
  await enqueue("respond", ev.calendarId, id, { response });
}

async function logActivity(text: string) {
  try {
    await db.insert(activity).values({ text, actor: "claude_mcp" });
  } catch {}
}

/* ---------- Free time, KPIs, tasks ---------- */

/** Same slots for the page "Find time" and MCP find_free_time. */
export async function findFreeTime(opts: { durationMin: number; from: Date; to: Date; workHoursOnly: boolean; calendarIds?: number[]; limit?: number }): Promise<FreeSlot[]> {
  const prefs = await getPrefs();
  const { occurrences } = await getRange({ from: opts.from, to: opts.to, calendarIds: opts.calendarIds });
  const busy = occurrences
    .filter((o) => !o.allDay && o.myResponse !== "declined" && o.status !== "cancelled")
    .map((o) => ({ start: new Date(o.start), end: new Date(o.end) }));
  return findFreeSlots({ busy, from: opts.from, to: opts.to, durationMin: opts.durationMin, workHoursOnly: opts.workHoursOnly, workHours: prefs.workHours, tz: prefs.tz, limit: opts.limit });
}

export function rangeFor(range: "today" | "tomorrow" | "this_week" | "next_week", tz: string, now = new Date()) {
  const today = startOfDay(now, tz);
  switch (range) {
    case "today":
      return { from: now, to: addDays(today, 1, tz) };
    case "tomorrow":
      return { from: addDays(today, 1, tz), to: addDays(today, 2, tz) };
    case "this_week":
      return { from: now, to: addDays(startOfWeek(now, tz), 7, tz) };
    case "next_week": {
      const w = addDays(startOfWeek(now, tz), 7, tz);
      return { from: w, to: addDays(w, 7, tz) };
    }
  }
}

export type DaySummary = {
  tz: string;
  now: string;
  eventsToday: number;
  freeTodayMin: number;
  thisWeek: number;
  nextFree: FreeSlot | null;
  next: (Occurrence & { calendarName: string; color: string }) | null;
  today: (Occurrence & { color: string })[];
  conflictsToday: number;
  calendars: { total: number; needsReconnect: number; errors: number; lastSyncAt: string | null };
  workHours: { start: number; end: number };
};

/** KPIs for page header cards and overview tile. */
export async function getSummary(now = new Date()): Promise<DaySummary> {
  const prefs = await getPrefs();
  const { tz } = prefs;
  const cals = await listCalendarViews();
  const dayStart = startOfDay(now, tz);
  const dayEnd = addDays(dayStart, 1, tz);
  const weekStart = startOfWeek(now, tz);
  const weekEnd = addDays(weekStart, 7, tz);
  const week = await getRange({ from: weekStart, to: weekEnd }, cals);
  const real = week.occurrences.filter((o) => o.busyBlockerOf == null);
  const todayYmd = ymd(now, tz);
  const today = real.filter((o) =>
    o.allDay ? o.start.slice(0, 10) <= todayYmd && o.end.slice(0, 10) > todayYmd : Date.parse(o.start) < dayEnd.getTime() && Date.parse(o.end) > dayStart.getTime(),
  );
  const p = zonedParts(now, tz);
  const whStart = zonedToUtc(p.y, p.m, p.d, 0, prefs.workHours.start, 0, tz);
  const whEnd = zonedToUtc(p.y, p.m, p.d, 0, prefs.workHours.end, 0, tz);
  const from = new Date(Math.max(now.getTime(), whStart.getTime()));
  const busyToday = week.occurrences
    .filter((o) => !o.allDay && o.myResponse !== "declined")
    .map((o) => ({ start: new Date(o.start), end: new Date(o.end) }));
  const freeTodayMin = from < whEnd ? freeMinutes(busyToday, from, whEnd) : 0;
  const nextFree =
    (await findFreeTime({ durationMin: 60, from: now, to: weekEnd, workHoursOnly: true, limit: 1 }))[0] ??
    (await findFreeTime({ durationMin: 60, from: weekEnd, to: addDays(weekEnd, 7, tz), workHoursOnly: true, limit: 1 }))[0] ??
    null;
  const upcoming = today.find((o) => !o.allDay && Date.parse(o.start) > now.getTime()) ?? real.find((o) => !o.allDay && Date.parse(o.start) > now.getTime());
  const color = (id: number) => cals.find((c) => c.id === id)?.color ?? "#9B9890";
  const conflictsToday = week.conflicts.filter((c) => Date.parse(c.start) < dayEnd.getTime() && Date.parse(c.end) > dayStart.getTime()).length;
  const accounts = new Map<number, CalendarView>();
  for (const c of cals) if (c.enabled) accounts.set(c.accountId, c);
  const syncs = [...accounts.values()].map((c) => c.lastSyncAt).filter(Boolean) as string[];
  return {
    tz,
    now: now.toISOString(),
    eventsToday: today.filter((o) => !o.allDay).length,
    freeTodayMin,
    thisWeek: real.filter((o) => !o.allDay).length,
    nextFree,
    next: upcoming ? { ...upcoming, calendarName: cals.find((c) => c.id === upcoming.calendarId)?.fullName ?? "", color: color(upcoming.calendarId) } : null,
    today: today.map((o) => ({ ...o, color: color(o.calendarId) })),
    conflictsToday,
    calendars: {
      total: cals.filter((c) => c.enabled).length,
      needsReconnect: [...accounts.values()].filter((c) => c.accountStatus === "reconnect").length,
      errors: [...accounts.values()].filter((c) => c.accountStatus === "error").length,
      lastSyncAt: syncs.sort().at(0) ?? null,
    },
    workHours: { start: prefs.workHours.start, end: prefs.workHours.end },
  };
}

export type TaskBar = { id: number; title: string; dueAt: string; status: string; linkedEventId: number | null; estimateMinutes: number | null };

/** Tasks with a due time inside the range (thin bars in the grid). Read-only on the tasks table. */
export async function getTaskBars(from: Date, to: Date): Promise<TaskBar[]> {
  const rows = await db
    .select({ id: tasks.id, title: tasks.title, dueAt: tasks.dueAt, status: tasks.status, linkedEventId: tasks.linkedEventId, estimateMinutes: tasks.estimateMinutes })
    .from(tasks)
    .where(and(eq(tasks.dueHasTime, true), isNotNull(tasks.dueAt), gt(tasks.dueAt, from), lt(tasks.dueAt, to), ne(tasks.status, "done")));
  return rows.map((r) => ({ ...r, dueAt: r.dueAt!.toISOString() }));
}

/** Open tasks for the "Tasks" drawer. */
export async function getOpenTasks(limit = 40): Promise<TaskBar[]> {
  const rows = await db
    .select({ id: tasks.id, title: tasks.title, dueAt: tasks.dueAt, status: tasks.status, linkedEventId: tasks.linkedEventId, estimateMinutes: tasks.estimateMinutes })
    .from(tasks)
    .where(ne(tasks.status, "done"))
    .orderBy(asc(tasks.dueAt), asc(tasks.id))
    .limit(limit);
  return rows.map((r) => ({ ...r, dueAt: r.dueAt?.toISOString() ?? "" }));
}

/** Focus block for a task: given start, or the first free slot in the range. Links the task (linkedEventId). */
export async function blockTimeForTask(
  taskId: number,
  opts: { start?: Date; durationMin?: number; from?: Date; to?: Date; workHoursOnly?: boolean; calendarId?: number | null },
  actor: Actor = "user",
) {
  const [task] = await db.select({ id: tasks.id, title: tasks.title, estimate: tasks.estimateMinutes }).from(tasks).where(eq(tasks.id, taskId));
  if (!task) throw new Error("Task not found.");
  const dur = opts.durationMin ?? task.estimate ?? 60;
  let start = opts.start;
  if (!start) {
    const tz = await getUserTz();
    const r = rangeFor("this_week", tz);
    const slot = (await findFreeTime({ durationMin: dur, from: opts.from ?? r.from, to: opts.to ?? r.to, workHoursOnly: opts.workHoursOnly ?? true, limit: 1 }))[0];
    if (!slot) throw new Error(`No free ${dur} min slot found in that range.`);
    start = new Date(slot.start);
  }
  const res = await createEvent({ title: `Focus: ${task.title}`, start, end: new Date(start.getTime() + dur * 60000), calendarId: opts.calendarId ?? null }, actor);
  await db.update(tasks).set({ linkedEventId: res.event.id }).where(eq(tasks.id, task.id));
  return { ...res, task };
}

/** Remove the focus block of a task (e.g. after it is done). */
export async function unblockTask(taskId: number) {
  const [task] = await db.select({ linkedEventId: tasks.linkedEventId }).from(tasks).where(eq(tasks.id, taskId));
  if (!task?.linkedEventId) return;
  await deleteEvent(task.linkedEventId).catch(() => undefined);
  await db.update(tasks).set({ linkedEventId: null }).where(eq(tasks.id, taskId));
}

/* ---------- Search (⌘K, page search) ---------- */

export async function searchEvents(q: string, limit = 8) {
  const text = q.trim();
  if (!text) return [];
  const tz = await getUserTz();
  const rows = await db
    .select({ id: calendarEvents.id, title: calendarEvents.title, startsAt: calendarEvents.startsAt, calendarId: calendarEvents.calendarId, rrule: calendarEvents.rrule })
    .from(calendarEvents)
    .innerJoin(calendars, eq(calendarEvents.calendarId, calendars.id))
    .where(and(eq(calendars.enabled, true), isNull(calendarEvents.busyBlockerOf), or(ilike(calendarEvents.title, `%${text}%`), ilike(calendarEvents.location, `%${text}%`))))
    .orderBy(desc(calendarEvents.startsAt))
    .limit(200);
  const now = Date.now();
  // Upcoming first (soonest), then most recent past.
  rows.sort((a, b) => {
    const fa = a.startsAt.getTime() >= now || !!a.rrule;
    const fb = b.startsAt.getTime() >= now || !!b.rrule;
    if (fa !== fb) return fa ? -1 : 1;
    return fa ? a.startsAt.getTime() - b.startsAt.getTime() : b.startsAt.getTime() - a.startsAt.getTime();
  });
  return rows.slice(0, limit).map((r) => ({ ...r, date: ymd(r.startsAt, tz) }));
}

export const eventLink = (id: number, start: Date | string, tz: string) => `/calendar?date=${ymd(new Date(start), tz)}&event=${id}`;
