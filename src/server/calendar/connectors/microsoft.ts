// Microsoft Graph v1.0 connector (VITA-121): calendarView delta sync, writes, change-notification subscriptions.
import type { Attendee, EventResponse } from "@/db/schema/calendar";
import { findVideoLink, toIanaZone } from "../ics";
import { isValidTimeZone, zonedParts } from "../time";
import { ADMIN_CONSENT_MESSAGE, authedFetch, isAdminConsentError, MICROSOFT_SCOPES, MICROSOFT_TOKEN_URL } from "./oauth";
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

const GRAPH = "https://graph.microsoft.com/v1.0";
const PREFER = 'outlook.timezone="UTC", odata.maxpagesize=200';
const PAST_DAYS = 180;
const FUTURE_DAYS = 400;
/** Max lifetime of an Outlook event subscription is 4230 minutes; renew 5 minutes early. */
const SUBSCRIPTION_MINUTES = 4230 - 5;

type GDateTime = { dateTime?: string; timeZone?: string };
type GEmail = { address?: string; name?: string };
export type MsEvent = {
  id: string;
  "@removed"?: { reason?: string };
  changeKey?: string;
  iCalUId?: string;
  subject?: string;
  body?: { contentType?: string; content?: string };
  start?: GDateTime;
  end?: GDateTime;
  originalStartTimeZone?: string;
  isAllDay?: boolean;
  isCancelled?: boolean;
  isOrganizer?: boolean;
  showAs?: string;
  location?: { displayName?: string };
  onlineMeeting?: { joinUrl?: string } | null;
  onlineMeetingUrl?: string | null;
  attendees?: { emailAddress?: GEmail; status?: { response?: string }; type?: string }[];
  organizer?: { emailAddress?: GEmail };
  responseStatus?: { response?: string };
};
type MsCalendar = {
  id: string;
  name?: string;
  color?: string;
  hexColor?: string;
  canEdit?: boolean;
  isDefaultCalendar?: boolean;
};

const COLOR_MAP: Record<string, string> = {
  lightBlue: "#4f9be0",
  lightGreen: "#5fb760",
  lightOrange: "#f0a04b",
  lightGray: "#9e9e9e",
  lightYellow: "#e6c84a",
  lightTeal: "#3fb3b0",
  lightPink: "#e57ea8",
  lightBrown: "#a8775a",
  lightRed: "#e0605a",
  maxColor: "#7e6bd6",
};

const enc = encodeURIComponent;

/** Graph dateTime without offset, interpreted as UTC (Prefer: outlook.timezone="UTC"). */
function parseUtc(s: string | undefined): Date | null {
  if (!s) return null;
  const iso = /[zZ]|[+-]\d{2}:\d{2}$/.test(s) ? s : `${s}Z`;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d;
}

function mapResponse(s: string | undefined): EventResponse | undefined {
  switch (s) {
    case "accepted":
    case "organizer":
      return "accepted";
    case "declined":
      return "declined";
    case "tentativelyAccepted":
      return "tentative";
    case "none":
    case "notResponded":
      return "needsAction";
  }
  return undefined;
}

/** HTML body → plain text. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\r/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Map a Graph event (delta item). Returns { deleted } for removed / cancelled items,
 * null for partial items without start/end (skip, don't delete), else a standalone RemoteEvent.
 */
export function mapMsEvent(m: MsEvent): RemoteEvent | { deleted: string } | null {
  if (m["@removed"] || m.isCancelled) return { deleted: m.id };
  const start = parseUtc(m.start?.dateTime);
  const end = parseUtc(m.end?.dateTime);
  if (!start || !end) return null;
  const rawBody = m.body?.content ?? "";
  const notes = m.body?.contentType?.toLowerCase() === "html" ? htmlToText(rawBody) : rawBody;
  const location = m.location?.displayName || null;
  const organizerEmail = m.organizer?.emailAddress?.address?.toLowerCase();
  const attendees: Attendee[] = [];
  for (const a of m.attendees ?? []) {
    const email = a.emailAddress?.address;
    if (!email || a.type === "resource") continue;
    const out: Attendee = { email };
    if (a.emailAddress?.name) out.name = a.emailAddress.name;
    const r = mapResponse(a.status?.response);
    if (r) out.response = r;
    if (organizerEmail && email.toLowerCase() === organizerEmail) out.organizer = true;
    attendees.push(out);
  }
  if (attendees.length && organizerEmail && !attendees.some((a) => a.organizer)) {
    const o = m.organizer?.emailAddress;
    attendees.unshift({ email: o?.address as string, ...(o?.name ? { name: o.name } : {}), response: "accepted", organizer: true });
  }
  const myResponse = m.isOrganizer ? "accepted" : (mapResponse(m.responseStatus?.response) ?? null);
  return {
    remoteId: m.id,
    etag: m.changeKey ?? null,
    icalUid: m.iCalUId ?? null,
    title: m.subject ?? "",
    start,
    end,
    timeZone: toIanaZone(m.originalStartTimeZone),
    allDay: !!m.isAllDay,
    rrule: null,
    exdates: [],
    masterRemoteId: null,
    recurrenceId: null,
    status: m.showAs === "tentative" ? "tentative" : "confirmed",
    location,
    videoLink: m.onlineMeeting?.joinUrl ?? m.onlineMeetingUrl ?? findVideoLink(rawBody, location),
    attendees,
    myResponse,
    notes: notes || null,
  };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** 'YYYY-MM-DDTHH:mm:ss' wall time of `d` in `tz`. */
function wall(d: Date, tz: string): string {
  if (tz === "UTC") return d.toISOString().slice(0, 19);
  const p = zonedParts(d, tz);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}:${pad(p.s)}`;
}

const DAY: Record<string, string> = {
  MO: "monday",
  TU: "tuesday",
  WE: "wednesday",
  TH: "thursday",
  FR: "friday",
  SA: "saturday",
  SU: "sunday",
};
const ISO_DAY = ["", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const INDEX: Record<string, string> = { "1": "first", "2": "second", "3": "third", "4": "fourth", "-1": "last" };

/**
 * Convert a simple RRULE (FREQ=DAILY|WEEKLY|MONTHLY|YEARLY with INTERVAL, BYDAY, BYMONTHDAY, BYMONTH,
 * COUNT, UNTIL, WKST) into a Graph patternedRecurrence. Anything else throws a readable Error.
 * `start` is the first occurrence; dates are taken in `tz` (the recurrence zone).
 */
export function rruleToGraph(rrule: string, start: Date, tz: string, allDay: boolean): Record<string, unknown> {
  const parts: Record<string, string> = {};
  for (const kv of rrule.replace(/^RRULE:/i, "").split(";")) {
    if (!kv) continue;
    const [k, v] = kv.split("=");
    parts[k.toUpperCase()] = (v ?? "").toUpperCase();
  }
  const unsupported = (why: string) =>
    new Error(`This repeat rule can't be saved to Outlook (${why}). Use a simpler daily, weekly, monthly or yearly repeat.`);
  const allowed = new Set(["FREQ", "INTERVAL", "BYDAY", "BYMONTHDAY", "BYMONTH", "COUNT", "UNTIL", "WKST"]);
  for (const k of Object.keys(parts)) if (!allowed.has(k)) throw unsupported(k);

  const zone = allDay ? "UTC" : tz;
  const sp = allDay
    ? { y: start.getUTCFullYear(), m: start.getUTCMonth() + 1, d: start.getUTCDate(), weekday: ((start.getUTCDay() + 6) % 7) + 1 }
    : zonedParts(start, zone);
  const interval = Number(parts.INTERVAL || 1);
  if (!Number.isInteger(interval) || interval < 1) throw unsupported("INTERVAL");

  const byday = parts.BYDAY ? parts.BYDAY.split(",") : [];
  const parsedDays = byday.map((b) => {
    const m = /^([+-]?\d)?(MO|TU|WE|TH|FR|SA|SU)$/.exec(b);
    if (!m) throw unsupported(`BYDAY=${b}`);
    return { ord: m[1] ? String(Number(m[1])) : null, day: DAY[m[2]] };
  });
  const ordinal = parsedDays.find((d) => d.ord);
  if (ordinal && (parsedDays.some((d) => d.ord !== ordinal.ord) || !INDEX[ordinal.ord as string])) throw unsupported("BYDAY ordinal");
  if (parts.BYMONTHDAY && !/^\d{1,2}$/.test(parts.BYMONTHDAY)) throw unsupported("BYMONTHDAY");

  let pattern: Record<string, unknown>;
  switch (parts.FREQ) {
    case "DAILY":
      if (byday.length || parts.BYMONTHDAY || parts.BYMONTH) throw unsupported("DAILY with BY rules");
      pattern = { type: "daily", interval };
      break;
    case "WEEKLY":
      if (ordinal || parts.BYMONTHDAY || parts.BYMONTH) throw unsupported("WEEKLY with BY rules");
      pattern = {
        type: "weekly",
        interval,
        daysOfWeek: parsedDays.length ? parsedDays.map((d) => d.day) : [ISO_DAY[sp.weekday]],
        firstDayOfWeek: DAY[parts.WKST || "MO"] ?? "monday",
      };
      break;
    case "MONTHLY":
      if (parts.BYMONTH) throw unsupported("MONTHLY with BYMONTH");
      if (ordinal) {
        pattern = { type: "relativeMonthly", interval, daysOfWeek: parsedDays.map((d) => d.day), index: INDEX[ordinal.ord as string] };
      } else if (byday.length) {
        throw unsupported("MONTHLY with BYDAY");
      } else {
        pattern = { type: "absoluteMonthly", interval, dayOfMonth: Number(parts.BYMONTHDAY || sp.d) };
      }
      break;
    case "YEARLY": {
      const month = Number(parts.BYMONTH || sp.m);
      if (!Number.isInteger(month) || month < 1 || month > 12) throw unsupported("BYMONTH");
      if (ordinal) {
        pattern = { type: "relativeYearly", interval, month, daysOfWeek: parsedDays.map((d) => d.day), index: INDEX[ordinal.ord as string] };
      } else if (byday.length) {
        throw unsupported("YEARLY with BYDAY");
      } else {
        pattern = { type: "absoluteYearly", interval, month, dayOfMonth: Number(parts.BYMONTHDAY || sp.d) };
      }
      break;
    }
    default:
      throw unsupported(`FREQ=${parts.FREQ || "?"}`);
  }

  const startDate = `${sp.y}-${pad(sp.m)}-${pad(sp.d)}`;
  let range: Record<string, unknown> = { type: "noEnd", startDate, recurrenceTimeZone: zone };
  if (parts.COUNT) {
    const n = Number(parts.COUNT);
    if (!Number.isInteger(n) || n < 1) throw unsupported("COUNT");
    range = { type: "numbered", startDate, numberOfOccurrences: n, recurrenceTimeZone: zone };
  } else if (parts.UNTIL) {
    const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(parts.UNTIL);
    if (!m) throw unsupported("UNTIL");
    let endDate = `${m[1]}-${m[2]}-${m[3]}`;
    if (m[4] !== undefined && m[7]) {
      const u = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])));
      const p = zonedParts(u, zone);
      endDate = `${p.y}-${pad(p.m)}-${pad(p.d)}`;
    }
    range = { type: "endDate", startDate, endDate, recurrenceTimeZone: zone };
  }
  return { pattern, range };
}

/** Request body for create / update. */
export function graphBody(ev: EventInput): Record<string, unknown> {
  // Single events are sent in UTC. Recurring series use the event's zone so occurrences follow DST.
  const tz = ev.allDay ? "UTC" : ev.rrule && isValidTimeZone(ev.timeZone) ? ev.timeZone : "UTC";
  const dt = (d: Date) =>
    ev.allDay ? { dateTime: `${d.toISOString().slice(0, 10)}T00:00:00`, timeZone: "UTC" } : { dateTime: wall(d, tz), timeZone: tz };
  let content = ev.notes ?? "";
  if (ev.videoLink && !content.includes(ev.videoLink)) content = content ? `${content}\n\n${ev.videoLink}` : ev.videoLink;
  const body: Record<string, unknown> = {
    subject: ev.title,
    body: { contentType: "text", content },
    start: dt(ev.start),
    end: dt(ev.end),
    isAllDay: ev.allDay,
    location: { displayName: ev.location ?? "" },
  };
  if (ev.private) {
    body.sensitivity = "private";
    body.showAs = "busy";
  } else if (ev.attendees) {
    body.attendees = ev.attendees
      .filter((a) => !a.organizer)
      .map((a) => ({ emailAddress: { address: a.email, ...(a.name ? { name: a.name } : {}) }, type: "required" }));
  }
  if (ev.rrule) body.recurrence = rruleToGraph(ev.rrule, ev.start, tz, ev.allDay);
  return body;
}

type GraphError = { error?: { code?: string; message?: string } };

async function readError(res: Response): Promise<GraphError["error"]> {
  try {
    return ((await res.json()) as GraphError).error ?? {};
  } catch {
    return {};
  }
}

async function apiError(res: Response, what: string): Promise<Error> {
  const e = await readError(res);
  if (res.status === 403 && isAdminConsentError(e?.code, e?.message)) return new Error(ADMIN_CONSENT_MESSAGE);
  return new Error(`Microsoft Graph ${what} failed (${res.status})${e?.message ? `: ${e.message}` : ""}`);
}

function writeResult(m: MsEvent): WriteResult {
  return { remoteId: m.id, etag: m.changeKey ?? null, icalUid: m.iCalUId ?? null };
}

function ifMatch(etag: string): string {
  return etag.startsWith("W/") || etag.startsWith('"') ? etag : `W/"${etag}"`;
}

export function microsoftConnector(creds: OAuthCredentials, ctx: ConnectorContext): CalendarConnector {
  const authed = authedFetch(creds, ctx, MICROSOFT_TOKEN_URL, { scope: MICROSOFT_SCOPES });
  const call = (url: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set("Prefer", PREFER);
    if (init.body) headers.set("Content-Type", "application/json");
    return authed(url.startsWith("http") ? url : `${GRAPH}${url}`, { ...init, headers });
  };

  return {
    capabilities: { write: true, push: true, nativeMove: false, respond: true, pollSeconds: 120 },

    async listCalendars(): Promise<RemoteCalendar[]> {
      const out: RemoteCalendar[] = [];
      let url: string | undefined = "/me/calendars?$top=100";
      while (url) {
        const res = await call(url);
        if (!res.ok) throw await apiError(res, "calendar list");
        const j = (await res.json()) as { value?: MsCalendar[]; "@odata.nextLink"?: string };
        for (const c of j.value ?? []) {
          const hex = c.hexColor && c.hexColor !== "" ? c.hexColor : c.color ? (COLOR_MAP[c.color] ?? null) : null;
          out.push({
            remoteId: c.id,
            name: c.name ?? c.id,
            color: hex,
            canWrite: !!c.canEdit,
            timeZone: null,
            primary: !!c.isDefaultCalendar,
          });
        }
        url = j["@odata.nextLink"];
      }
      return out;
    },

    async pullChanges(calendarRemoteId, cursor): Promise<PullResult> {
      const changed: RemoteEvent[] = [];
      const deleted: string[] = [];
      let url: string | undefined;
      if (cursor) url = cursor;
      else {
        const now = Date.now();
        const q = new URLSearchParams({
          startDateTime: new Date(now - PAST_DAYS * 86400000).toISOString(),
          endDateTime: new Date(now + FUTURE_DAYS * 86400000).toISOString(),
        });
        url = `/me/calendars/${enc(calendarRemoteId)}/calendarView/delta?${q}`;
      }
      let deltaLink: string | null = null;
      while (url) {
        const res = await call(url);
        if (!res.ok) {
          const e = await readError(res);
          if (res.status === 410 || /syncStateNotFound|resyncRequired|syncStateInvalid/i.test(e?.code ?? "")) {
            throw new CursorExpiredError();
          }
          if (res.status === 403 && isAdminConsentError(e?.code, e?.message)) throw new Error(ADMIN_CONSENT_MESSAGE);
          throw new Error(`Microsoft Graph event sync failed (${res.status})${e?.message ? `: ${e.message}` : ""}`);
        }
        const j = (await res.json()) as { value?: MsEvent[]; "@odata.nextLink"?: string; "@odata.deltaLink"?: string };
        for (const item of j.value ?? []) {
          const m = mapMsEvent(item);
          if (!m) continue;
          if ("deleted" in m) deleted.push(m.deleted);
          else changed.push(m);
        }
        url = j["@odata.nextLink"];
        if (j["@odata.deltaLink"]) deltaLink = j["@odata.deltaLink"];
      }
      return { changed, deleted, cursor: deltaLink, full: cursor == null };
    },

    async create(calendarRemoteId, ev) {
      const res = await call(`/me/calendars/${enc(calendarRemoteId)}/events`, { method: "POST", body: JSON.stringify(graphBody(ev)) });
      if (!res.ok) throw await apiError(res, "create");
      return writeResult((await res.json()) as MsEvent);
    },

    async update(_calendarRemoteId, remoteId, etag, ev) {
      const headers: Record<string, string> = {};
      if (etag) headers["If-Match"] = ifMatch(etag);
      const res = await call(`/me/events/${enc(remoteId)}`, { method: "PATCH", headers, body: JSON.stringify(graphBody(ev)) });
      if (res.status === 412) throw new EtagConflictError();
      if (!res.ok) throw await apiError(res, "update");
      return writeResult((await res.json()) as MsEvent);
    },

    async delete(_calendarRemoteId, remoteId) {
      const res = await call(`/me/events/${enc(remoteId)}`, { method: "DELETE" });
      if (res.status === 404 || res.status === 410) return;
      if (!res.ok) throw await apiError(res, "delete");
    },

    async respond(_calendarRemoteId, remoteId, response) {
      const action = response === "accepted" ? "accept" : response === "declined" ? "decline" : "tentativelyAccept";
      const res = await call(`/me/events/${enc(remoteId)}/${action}`, {
        method: "POST",
        body: JSON.stringify({ sendResponse: true }),
      });
      if (!res.ok) throw await apiError(res, "respond");
    },

    async subscribe(calendarRemoteId, notificationUrl, clientState) {
      const expirationDateTime = new Date(Date.now() + SUBSCRIPTION_MINUTES * 60000).toISOString();
      const res = await call("/subscriptions", {
        method: "POST",
        body: JSON.stringify({
          changeType: "created,updated,deleted",
          notificationUrl,
          resource: `/me/calendars/${calendarRemoteId}/events`,
          expirationDateTime,
          clientState,
        }),
      });
      if (!res.ok) throw await apiError(res, "subscription");
      const j = (await res.json()) as { id: string; expirationDateTime?: string };
      return { id: j.id, expiresAt: j.expirationDateTime ?? expirationDateTime };
    },

    async renew(subscriptionId) {
      const expirationDateTime = new Date(Date.now() + SUBSCRIPTION_MINUTES * 60000).toISOString();
      const res = await call(`/subscriptions/${enc(subscriptionId)}`, {
        method: "PATCH",
        body: JSON.stringify({ expirationDateTime }),
      });
      if (!res.ok) throw await apiError(res, "subscription renewal");
      const j = (await res.json()) as { expirationDateTime?: string };
      return { expiresAt: j.expirationDateTime ?? expirationDateTime };
    },
  };
}
