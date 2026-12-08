// iCalendar (RFC 5545) parsing and writing, shared by the iCloud CalDAV and Proton ICS connectors.
import ICAL from "ical.js";
import type { Attendee, EventResponse } from "@/db/schema/calendar";
import type { EventInput, RemoteEvent } from "./connectors/types";
import { isValidTimeZone, zonedParts, zonedToUtc } from "./time";

const VIDEO_RE = /https:\/\/(?:[\w-]+\.)?(?:meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|zoom\.us|[\w-]+\.zoom\.us|whereby\.com|meet\.jit\.si)\/[^\s"<>)]+/i;

/** First Meet / Teams / Zoom / Whereby / Jitsi link found in the given texts. */
export function findVideoLink(...texts: (string | null | undefined)[]): string | null {
  for (const t of texts) {
    if (!t) continue;
    const m = VIDEO_RE.exec(t);
    if (m) return m[0];
  }
  return null;
}

/** Common Windows zone names (Outlook / Exchange ICS) → IANA. */
const WINDOWS_TZ: Record<string, string> = {
  "W. Europe Standard Time": "Europe/Berlin",
  "Central Europe Standard Time": "Europe/Budapest",
  "Romance Standard Time": "Europe/Paris",
  "Central European Standard Time": "Europe/Warsaw",
  "GMT Standard Time": "Europe/London",
  "Greenwich Standard Time": "Atlantic/Reykjavik",
  "E. Europe Standard Time": "Europe/Chisinau",
  "FLE Standard Time": "Europe/Kiev",
  "GTB Standard Time": "Europe/Bucharest",
  "Russian Standard Time": "Europe/Moscow",
  "Eastern Standard Time": "America/New_York",
  "Central Standard Time": "America/Chicago",
  "Mountain Standard Time": "America/Denver",
  "Pacific Standard Time": "America/Los_Angeles",
  "Tokyo Standard Time": "Asia/Tokyo",
  "China Standard Time": "Asia/Shanghai",
  "India Standard Time": "Asia/Kolkata",
  "Singapore Standard Time": "Asia/Singapore",
  "AUS Eastern Standard Time": "Australia/Sydney",
  UTC: "UTC",
  "Coordinated Universal Time": "UTC",
};

/** Map a provider zone name (IANA, Windows, or "/vendor/Europe/Berlin") to IANA, or null. */
export function toIanaZone(name: string | null | undefined): string | null {
  if (!name) return null;
  if (WINDOWS_TZ[name]) return WINDOWS_TZ[name];
  if (isValidTimeZone(name)) return name;
  const m = /([A-Za-z]+\/[A-Za-z_]+(?:\/[A-Za-z_]+)?)$/.exec(name);
  if (m && isValidTimeZone(m[1])) return m[1];
  return null;
}

type IcalTime = InstanceType<typeof ICAL.Time>;

/** Convert an ICAL.Time to an instant, using IANA zone, registered VTIMEZONE, or fallback zone for floating times. */
function toInstant(t: IcalTime, fallbackTz: string): { at: Date; tz: string | null } {
  if (t.isDate) return { at: new Date(Date.UTC(t.year, t.month - 1, t.day)), tz: null };
  const tzid = (t as unknown as { timezone?: string }).timezone;
  if (t.zone?.tzid === "UTC" || tzid === "UTC" || tzid === "Z") {
    return { at: new Date(Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second)), tz: "UTC" };
  }
  const iana = toIanaZone(tzid ?? t.zone?.tzid);
  if (iana) return { at: zonedToUtc(t.year, t.month, t.day, t.hour, t.minute, t.second, iana), tz: iana };
  if (t.zone && t.zone.tzid !== "floating") {
    return { at: new Date(t.toUnixTime() * 1000), tz: null };
  }
  return { at: zonedToUtc(t.year, t.month, t.day, t.hour, t.minute, t.second, fallbackTz), tz: fallbackTz };
}

function partstat(v: unknown): EventResponse | undefined {
  switch (String(v ?? "").toUpperCase()) {
    case "ACCEPTED":
      return "accepted";
    case "DECLINED":
      return "declined";
    case "TENTATIVE":
      return "tentative";
    case "NEEDS-ACTION":
      return "needsAction";
  }
  return undefined;
}

export type ParsedIcs = { events: RemoteEvent[]; calendarName: string | null; timeZone: string | null };

/**
 * Parse an iCalendar document. remoteId = UID for masters / single events,
 * `UID#<recurrence-id ISO>` for exception instances (masterRemoteId = UID).
 * `ownEmails` decides which attendee is "me" (for my response).
 */
export function parseIcs(text: string, opts: { defaultTz?: string; ownEmails?: string[] } = {}): ParsedIcs {
  const jcal = ICAL.parse(text);
  const root = new ICAL.Component(jcal);
  const calName = (root.getFirstPropertyValue("x-wr-calname") as string | null) ?? null;
  const calTz = toIanaZone(root.getFirstPropertyValue("x-wr-timezone") as string | null);
  const fallbackTz = calTz ?? opts.defaultTz ?? "UTC";

  for (const vtz of root.getAllSubcomponents("vtimezone")) {
    try {
      const tz = new ICAL.Timezone(vtz);
      if (tz.tzid && !ICAL.TimezoneService.has(tz.tzid)) ICAL.TimezoneService.register(tz);
    } catch {}
  }

  const own = (opts.ownEmails ?? []).map((e) => e.toLowerCase());
  const events: RemoteEvent[] = [];
  for (const v of root.getAllSubcomponents("vevent")) {
    const uid = String(v.getFirstPropertyValue("uid") ?? "");
    const dtstart = v.getFirstPropertyValue("dtstart") as IcalTime | null;
    if (!uid || !dtstart) continue;
    const start = toInstant(dtstart, fallbackTz);
    let end: Date;
    const dtend = v.getFirstPropertyValue("dtend") as IcalTime | null;
    const duration = v.getFirstPropertyValue("duration") as InstanceType<typeof ICAL.Duration> | null;
    if (dtend) end = toInstant(dtend, fallbackTz).at;
    else if (duration) end = new Date(start.at.getTime() + duration.toSeconds() * 1000);
    else end = new Date(start.at.getTime() + (dtstart.isDate ? 86400000 : 0));

    const rruleVal = v.getFirstPropertyValue("rrule") as InstanceType<typeof ICAL.Recur> | null;
    const exdates: Date[] = [];
    for (const p of v.getAllProperties("exdate")) {
      for (const val of p.getValues() as IcalTime[]) exdates.push(toInstant(val, start.tz ?? fallbackTz).at);
    }
    const rid = v.getFirstPropertyValue("recurrence-id") as IcalTime | null;
    const ridAt = rid ? toInstant(rid, start.tz ?? fallbackTz).at : null;

    const attendees: Attendee[] = [];
    let myResponse: EventResponse | null = null;
    const organizer = v.getFirstProperty("organizer");
    const orgEmail = organizer ? String(organizer.getFirstValue() ?? "").replace(/^mailto:/i, "") : "";
    for (const a of v.getAllProperties("attendee")) {
      const email = String(a.getFirstValue() ?? "").replace(/^mailto:/i, "");
      if (!email) continue;
      const response = partstat(a.getParameter("partstat"));
      const cn = a.getParameter("cn");
      attendees.push({
        email,
        name: typeof cn === "string" ? cn : undefined,
        response,
        organizer: email.toLowerCase() === orgEmail.toLowerCase() || undefined,
      });
      if (own.includes(email.toLowerCase())) myResponse = response ?? null;
    }

    const status = String(v.getFirstPropertyValue("status") ?? "").toUpperCase();
    const description = (v.getFirstPropertyValue("description") as string | null) ?? null;
    const location = (v.getFirstPropertyValue("location") as string | null) ?? null;
    const url = (v.getFirstPropertyValue("url") as string | null) ?? null;
    const conf = (v.getFirstPropertyValue("x-google-conference") as string | null) ?? null;

    events.push({
      remoteId: ridAt ? `${uid}#${ridAt.toISOString()}` : uid,
      icalUid: uid,
      etag: (v.getFirstPropertyValue("sequence") ?? "").toString() || null,
      title: String(v.getFirstPropertyValue("summary") ?? "(no title)"),
      start: start.at,
      end,
      timeZone: dtstart.isDate ? null : start.tz,
      allDay: dtstart.isDate,
      rrule: rruleVal && !ridAt ? rruleVal.toString() : null,
      exdates,
      masterRemoteId: ridAt ? uid : null,
      recurrenceId: ridAt,
      status: status === "CANCELLED" ? "cancelled" : status === "TENTATIVE" ? "tentative" : "confirmed",
      location,
      videoLink: findVideoLink(conf, url, location, description),
      attendees,
      myResponse,
      notes: description,
    });
  }
  return { events, calendarName: calName, timeZone: calTz };
}

/* ---------- Writing ---------- */

function esc(s: string) {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

function fold(line: string) {
  if (line.length <= 74) return line;
  const out: string[] = [];
  let rest = line;
  out.push(rest.slice(0, 74));
  rest = rest.slice(74);
  while (rest.length) {
    out.push(" " + rest.slice(0, 73));
    rest = rest.slice(73);
  }
  return out.join("\r\n");
}

const pad = (n: number) => String(n).padStart(2, "0");
const utcStamp = (d: Date) =>
  `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
const dateStamp = (d: Date) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
function localStamp(d: Date, tz: string) {
  const p = zonedParts(d, tz);
  return `${p.y}${pad(p.m)}${pad(p.d)}T${pad(p.h)}${pad(p.mi)}${pad(p.s)}`;
}

function timeProp(name: string, d: Date, ev: EventInput) {
  if (ev.allDay) return `${name};VALUE=DATE:${dateStamp(d)}`;
  // Recurring events keep their zone so DST follows the rule; single events are written in UTC.
  if (ev.rrule && isValidTimeZone(ev.timeZone) && ev.timeZone !== "UTC") return `${name};TZID=${ev.timeZone}:${localStamp(d, ev.timeZone)}`;
  return `${name}:${utcStamp(d)}`;
}

/** Build a VCALENDAR with one VEVENT (CalDAV PUT body). */
export function buildIcs(ev: EventInput & { uid: string }, now = new Date()): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//houston//Command Center//EN",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${ev.uid}`,
    `DTSTAMP:${utcStamp(now)}`,
    timeProp("DTSTART", ev.start, ev),
    timeProp("DTEND", ev.end, ev),
    `SUMMARY:${esc(ev.title)}`,
  ];
  if (ev.rrule) lines.push(`RRULE:${ev.rrule.replace(/^RRULE:/i, "")}`);
  for (const x of ev.exdates ?? []) lines.push(timeProp("EXDATE", x, ev));
  if (ev.location) lines.push(`LOCATION:${esc(ev.location)}`);
  if (ev.videoLink) lines.push(`URL:${ev.videoLink}`);
  if (ev.notes) lines.push(`DESCRIPTION:${esc(ev.notes)}`);
  if (ev.private) lines.push("CLASS:PRIVATE", "TRANSP:OPAQUE");
  if (!ev.private) {
    for (const a of ev.attendees ?? []) {
      const cn = a.name ? `;CN=${esc(a.name)}` : "";
      lines.push(`ATTENDEE${cn};PARTSTAT=${(a.response ?? "needsAction").replace("needsAction", "NEEDS-ACTION").toUpperCase()}:mailto:${a.email}`);
    }
  }
  lines.push("END:VEVENT", "END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
