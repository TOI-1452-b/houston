// Google Calendar API v3 connector (VITA-120). Plain fetch, OAuth via ./oauth.
import type { Attendee, EventResponse } from "@/db/schema/calendar";
import { findVideoLink } from "../ics";
import { isValidTimeZone, zonedParts, zonedToUtc } from "../time";
import { authedFetch, GOOGLE_TOKEN_URL } from "./oauth";
import {
  CursorExpiredError,
  EtagConflictError,
  type CalendarConnector,
  type ConnectorContext,
  type EventInput,
  type OAuthCredentials,
  type PullResult,
  type RemoteCalendar,
  type RemoteEvent,
  type WriteResult,
} from "./types";

const API = "https://www.googleapis.com/calendar/v3";
const FULL_SYNC_DAYS = 180;

type GTime = { date?: string; dateTime?: string; timeZone?: string };
type GAttendee = {
  email?: string;
  displayName?: string;
  responseStatus?: string;
  organizer?: boolean;
  self?: boolean;
  resource?: boolean;
};
export type GEvent = {
  id: string;
  status?: "confirmed" | "tentative" | "cancelled";
  etag?: string;
  iCalUID?: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: GTime;
  end?: GTime;
  recurrence?: string[];
  recurringEventId?: string;
  originalStartTime?: GTime;
  hangoutLink?: string;
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
  attendees?: GAttendee[];
  organizer?: { email?: string; self?: boolean };
  visibility?: string;
};
type GCalendar = {
  id: string;
  summary?: string;
  summaryOverride?: string;
  backgroundColor?: string;
  accessRole?: string;
  timeZone?: string;
  primary?: boolean;
};

const enc = encodeURIComponent;

async function apiError(res: Response, what: string): Promise<Error> {
  let msg = "";
  try {
    const j = (await res.json()) as { error?: { message?: string } };
    msg = j.error?.message ?? "";
  } catch {
    /* ignore */
  }
  return new Error(`Google Calendar ${what} failed (${res.status})${msg ? `: ${msg}` : ""}`);
}

/** Parse a Google start/end/originalStartTime. All-day dates → UTC midnight. */
function parseGTime(t: GTime | undefined): { at: Date; allDay: boolean } | null {
  if (!t) return null;
  if (t.dateTime) {
    const d = new Date(t.dateTime);
    return isNaN(d.getTime()) ? null : { at: d, allDay: false };
  }
  if (t.date) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t.date);
    if (!m) return null;
    return { at: new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))), allDay: true };
  }
  return null;
}

/** Parse one iCal date(-time) value: 20261208, 20261208T090000, 20261208T080000Z. */
function parseIcalValue(v: string, tz: string | null, isDate: boolean): Date | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(v.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (isDate || m[4] === undefined) return new Date(Date.UTC(y, mo - 1, d));
  const [h, mi, s] = [Number(m[4]), Number(m[5]), Number(m[6])];
  if (m[7]) return new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  return zonedToUtc(y, mo, d, h, mi, s, tz && isValidTimeZone(tz) ? tz : "UTC");
}

/** Split Google's recurrence[] into the RRULE value and EXDATE instants. */
export function parseRecurrence(lines: string[] | undefined, eventTz: string | null): { rrule: string | null; exdates: Date[] } {
  let rrule: string | null = null;
  const exdates: Date[] = [];
  for (const line of lines ?? []) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const head = line.slice(0, colon);
    const value = line.slice(colon + 1);
    const [name, ...params] = head.split(";");
    const upper = name.toUpperCase();
    if (upper === "RRULE" && !rrule) rrule = value;
    else if (upper === "EXDATE") {
      let tz = eventTz;
      let isDate = false;
      for (const p of params) {
        const [k, v] = p.split("=");
        if (k.toUpperCase() === "TZID") tz = v;
        if (k.toUpperCase() === "VALUE" && v.toUpperCase() === "DATE") isDate = true;
      }
      for (const part of value.split(",")) {
        const d = parseIcalValue(part, tz, isDate);
        if (d) exdates.push(d);
      }
    }
  }
  return { rrule, exdates };
}

function mapResponse(s: string | undefined): EventResponse | undefined {
  switch (s) {
    case "accepted":
    case "declined":
    case "tentative":
    case "needsAction":
      return s;
  }
  return undefined;
}

/**
 * Map a Google event. Returns { deleted } for a cancelled standalone event / series master,
 * otherwise a RemoteEvent (cancelled occurrences come back with status "cancelled",
 * masterRemoteId and recurrenceId set). Returns null when the item can't be mapped.
 */
export function mapGoogleEvent(g: GEvent): RemoteEvent | { deleted: string } | null {
  const original = parseGTime(g.originalStartTime);
  if (g.status === "cancelled") {
    if (g.recurringEventId && original) {
      const startParsed = parseGTime(g.start) ?? original;
      const endParsed = parseGTime(g.end) ?? startParsed;
      return {
        remoteId: g.id,
        etag: g.etag ?? null,
        icalUid: g.iCalUID ?? null,
        title: g.summary ?? "",
        start: startParsed.at,
        end: endParsed.at,
        timeZone: g.originalStartTime?.timeZone ?? g.start?.timeZone ?? null,
        allDay: original.allDay,
        masterRemoteId: g.recurringEventId,
        recurrenceId: original.at,
        status: "cancelled",
      };
    }
    return { deleted: g.id };
  }
  const start = parseGTime(g.start);
  const end = parseGTime(g.end) ?? start;
  if (!start || !end) return null;
  const timeZone = g.start?.timeZone ?? g.end?.timeZone ?? null;
  const { rrule, exdates } = parseRecurrence(g.recurrence, timeZone);
  const video =
    g.hangoutLink ??
    g.conferenceData?.entryPoints?.find((e) => e.entryPointType === "video" && e.uri)?.uri ??
    findVideoLink(g.location, g.description);
  const attendees: Attendee[] = (g.attendees ?? [])
    .filter((a) => a.email && !a.resource)
    .map((a) => {
      const out: Attendee = { email: a.email as string };
      if (a.displayName) out.name = a.displayName;
      const r = mapResponse(a.responseStatus);
      if (r) out.response = r;
      if (a.organizer) out.organizer = true;
      return out;
    });
  const self = g.attendees?.find((a) => a.self);
  const myResponse = self ? (mapResponse(self.responseStatus) ?? null) : g.organizer?.self ? "accepted" : null;
  return {
    remoteId: g.id,
    etag: g.etag ?? null,
    icalUid: g.iCalUID ?? null,
    title: g.summary ?? "",
    start: start.at,
    end: end.at,
    timeZone,
    allDay: start.allDay,
    rrule,
    exdates,
    masterRemoteId: g.recurringEventId ?? null,
    recurrenceId: g.recurringEventId && original ? original.at : null,
    status: g.status ?? "confirmed",
    location: g.location ?? null,
    videoLink: video ?? null,
    attendees,
    myResponse,
    notes: g.description ?? null,
  };
}

function pad(n: number) {
  return String(n).padStart(2, "0");
}
function utcDate(d: Date) {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

function exdateLine(d: Date, allDay: boolean, tz: string): string {
  if (allDay) return `EXDATE;VALUE=DATE:${utcDate(d).replace(/-/g, "")}`;
  if (!isValidTimeZone(tz) || tz === "UTC") {
    return `EXDATE:${d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "")}`;
  }
  const p = zonedParts(d, tz);
  return `EXDATE;TZID=${tz}:${p.y}${pad(p.m)}${pad(p.d)}T${pad(p.h)}${pad(p.mi)}${pad(p.s)}`;
}

/** Request body for insert / patch. */
export function googleBody(ev: EventInput, mode: "create" | "update"): Record<string, unknown> {
  const tz = isValidTimeZone(ev.timeZone) ? ev.timeZone : "UTC";
  let description = ev.notes ?? "";
  if (ev.videoLink && !description.includes(ev.videoLink)) {
    description = description ? `${description}\n\n${ev.videoLink}` : ev.videoLink;
  }
  const body: Record<string, unknown> = {
    summary: ev.title,
    description,
    location: ev.location ?? "",
    start: ev.allDay ? { date: utcDate(ev.start) } : { dateTime: ev.start.toISOString(), timeZone: tz },
    end: ev.allDay ? { date: utcDate(ev.end) } : { dateTime: ev.end.toISOString(), timeZone: tz },
  };
  if (ev.rrule) {
    const rule = ev.rrule.replace(/^RRULE:/i, "");
    body.recurrence = [`RRULE:${rule}`, ...(ev.exdates ?? []).map((d) => exdateLine(d, ev.allDay, tz))];
  }
  if (ev.private) {
    body.visibility = "private";
    body.transparency = "opaque";
  } else if (ev.attendees) {
    body.attendees = ev.attendees.map((a) => {
      const o: Record<string, unknown> = { email: a.email };
      if (a.name) o.displayName = a.name;
      if (a.response) o.responseStatus = a.response;
      if (a.organizer) o.organizer = true;
      return o;
    });
  }
  if (mode === "create" && ev.icalUid) body.iCalUID = ev.icalUid;
  return body;
}

function writeResult(g: GEvent): WriteResult {
  return { remoteId: g.id, etag: g.etag ?? null, icalUid: g.iCalUID ?? null };
}

export function googleConnector(creds: OAuthCredentials, ctx: ConnectorContext): CalendarConnector {
  const call = authedFetch(creds, ctx, GOOGLE_TOKEN_URL);
  const json = (body: unknown): RequestInit => ({
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
  const sendUpdates = (notify: boolean | undefined) => `sendUpdates=${notify ? "all" : "none"}`;

  return {
    capabilities: { write: true, push: false, nativeMove: true, respond: true, pollSeconds: 120 },

    async listCalendars(): Promise<RemoteCalendar[]> {
      const out: RemoteCalendar[] = [];
      let pageToken: string | undefined;
      do {
        const q = new URLSearchParams({ maxResults: "250" });
        if (pageToken) q.set("pageToken", pageToken);
        const res = await call(`${API}/users/me/calendarList?${q}`);
        if (!res.ok) throw await apiError(res, "calendar list");
        const j = (await res.json()) as { items?: GCalendar[]; nextPageToken?: string };
        for (const c of j.items ?? []) {
          out.push({
            remoteId: c.id,
            name: c.summaryOverride ?? c.summary ?? c.id,
            color: c.backgroundColor ?? null,
            canWrite: c.accessRole === "owner" || c.accessRole === "writer",
            timeZone: c.timeZone ?? null,
            primary: !!c.primary,
          });
        }
        pageToken = j.nextPageToken;
      } while (pageToken);
      return out;
    },

    async pullChanges(calendarRemoteId, cursor): Promise<PullResult> {
      const changed: RemoteEvent[] = [];
      const deleted: string[] = [];
      let pageToken: string | undefined;
      let nextSyncToken: string | null = null;
      do {
        const q = new URLSearchParams({ showDeleted: "true", singleEvents: "false", maxResults: "2500" });
        if (cursor) q.set("syncToken", cursor);
        else q.set("timeMin", new Date(Date.now() - FULL_SYNC_DAYS * 86400000).toISOString());
        if (pageToken) q.set("pageToken", pageToken);
        const res = await call(`${API}/calendars/${enc(calendarRemoteId)}/events?${q}`);
        if (res.status === 410) throw new CursorExpiredError();
        if (!res.ok) throw await apiError(res, "event sync");
        const j = (await res.json()) as { items?: GEvent[]; nextPageToken?: string; nextSyncToken?: string };
        for (const item of j.items ?? []) {
          const m = mapGoogleEvent(item);
          if (!m) continue;
          if ("deleted" in m) deleted.push(m.deleted);
          else changed.push(m);
        }
        pageToken = j.nextPageToken;
        if (j.nextSyncToken) nextSyncToken = j.nextSyncToken;
      } while (pageToken);
      return { changed, deleted, cursor: nextSyncToken, full: cursor == null };
    },

    async create(calendarRemoteId, ev) {
      const res = await call(`${API}/calendars/${enc(calendarRemoteId)}/events?${sendUpdates(ev.notifyAttendees)}`, {
        method: "POST",
        ...json(googleBody(ev, "create")),
      });
      if (!res.ok) throw await apiError(res, "create");
      return writeResult((await res.json()) as GEvent);
    },

    async update(calendarRemoteId, remoteId, etag, ev) {
      const init = json(googleBody(ev, "update"));
      if (etag) (init.headers as Record<string, string>)["If-Match"] = etag;
      const res = await call(
        `${API}/calendars/${enc(calendarRemoteId)}/events/${enc(remoteId)}?${sendUpdates(ev.notifyAttendees)}`,
        { method: "PATCH", ...init },
      );
      if (res.status === 412) throw new EtagConflictError();
      if (!res.ok) throw await apiError(res, "update");
      return writeResult((await res.json()) as GEvent);
    },

    // Deletes are unconditional (no If-Match): the user asked for it to be gone.
    async delete(calendarRemoteId, remoteId) {
      const res = await call(`${API}/calendars/${enc(calendarRemoteId)}/events/${enc(remoteId)}?sendUpdates=none`, {
        method: "DELETE",
      });
      if (res.status === 404 || res.status === 410) return;
      if (!res.ok) throw await apiError(res, "delete");
    },

    async move(from, to, remoteId, notify) {
      const q = new URLSearchParams({ destination: to, sendUpdates: notify ? "all" : "none" });
      const res = await call(`${API}/calendars/${enc(from)}/events/${enc(remoteId)}/move?${q}`, { method: "POST" });
      if (!res.ok) throw await apiError(res, "move");
      return writeResult((await res.json()) as GEvent);
    },

    async respond(calendarRemoteId, remoteId, response) {
      const url = `${API}/calendars/${enc(calendarRemoteId)}/events/${enc(remoteId)}`;
      const res = await call(url);
      if (!res.ok) throw await apiError(res, "load event");
      const g = (await res.json()) as GEvent;
      const attendees = g.attendees ?? [];
      const self = attendees.find((a) => a.self);
      if (!self) throw new Error("You are not an attendee of this event.");
      self.responseStatus = response;
      const patch = await call(`${url}?sendUpdates=all`, { method: "PATCH", ...json({ attendees }) });
      if (!patch.ok) throw await apiError(patch, "respond");
    },
  };
}
