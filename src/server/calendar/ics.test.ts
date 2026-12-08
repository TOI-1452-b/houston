import { describe, expect, it, vi } from "vitest";
import { buildIcs, findVideoLink, parseIcs, toIanaZone } from "./ics";
import { expandRecurrence } from "./recurrence";
import { protonConnector } from "./connectors/proton";
import { hhmm, parseUserTime, zonedToUtc } from "./time";

const ICS = `BEGIN:VCALENDAR
VERSION:2.0
X-WR-CALNAME:Family
X-WR-TIMEZONE:Europe/Berlin
BEGIN:VEVENT
UID:standup@x
DTSTART;TZID=Europe/Berlin:20261005T090000
DTEND;TZID=Europe/Berlin:20261005T093000
RRULE:FREQ=WEEKLY;BYDAY=MO,WE
EXDATE;TZID=Europe/Berlin:20261207T090000
SUMMARY:Standup
DESCRIPTION:Join https://meet.google.com/abc-defg-hij
ATTENDEE;CN=Me;PARTSTAT=ACCEPTED:mailto:me@x.com
ORGANIZER:mailto:boss@x.com
END:VEVENT
BEGIN:VEVENT
UID:standup@x
RECURRENCE-ID;TZID=Europe/Berlin:20261209T090000
DTSTART;TZID=Europe/Berlin:20261209T100000
DTEND;TZID=Europe/Berlin:20261209T103000
SUMMARY:Standup (moved)
END:VEVENT
BEGIN:VEVENT
UID:holiday@x
DTSTART;VALUE=DATE:20261225
DTEND;VALUE=DATE:20261227
SUMMARY:Christmas
END:VEVENT
BEGIN:VEVENT
UID:utc@x
DTSTART:20261210T140000Z
DURATION:PT1H
SUMMARY:UTC call
LOCATION:Phone
END:VEVENT
END:VCALENDAR`;

describe("parseIcs", () => {
  const { events, calendarName, timeZone } = parseIcs(ICS, { ownEmails: ["me@x.com"] });
  it("reads calendar metadata", () => {
    expect(calendarName).toBe("Family");
    expect(timeZone).toBe("Europe/Berlin");
  });
  it("parses a recurring master with zone, rule, exdates, attendees and video link", () => {
    const m = events.find((e) => e.remoteId === "standup@x")!;
    expect(m.rrule).toBe("FREQ=WEEKLY;BYDAY=MO,WE");
    expect(m.timeZone).toBe("Europe/Berlin");
    expect(m.start.toISOString()).toBe("2026-10-05T07:00:00.000Z"); // CEST
    expect(m.exdates?.[0].toISOString()).toBe("2026-12-07T08:00:00.000Z"); // CET
    expect(m.myResponse).toBe("accepted");
    expect(m.videoLink).toBe("https://meet.google.com/abc-defg-hij");
  });
  it("parses an exception instance", () => {
    const x = events.find((e) => e.masterRemoteId === "standup@x")!;
    expect(x.remoteId).toBe("standup@x#2026-12-09T08:00:00.000Z");
    expect(x.start.toISOString()).toBe("2026-12-09T09:00:00.000Z");
  });
  it("parses all-day (exclusive end) and DURATION", () => {
    const h = events.find((e) => e.remoteId === "holiday@x")!;
    expect(h.allDay).toBe(true);
    expect(h.start.toISOString()).toBe("2026-12-25T00:00:00.000Z");
    expect(h.end.toISOString()).toBe("2026-12-27T00:00:00.000Z");
    const u = events.find((e) => e.remoteId === "utc@x")!;
    expect(u.end.getTime() - u.start.getTime()).toBe(3600_000);
  });
});

describe("expandRecurrence", () => {
  it("keeps the wall time across DST and skips exdates", () => {
    const m = parseIcs(ICS).events.find((e) => e.remoteId === "standup@x")!;
    const occ = expandRecurrence(
      { startsAt: m.start, endsAt: m.end, rrule: m.rrule!, timeZone: m.timeZone, allDay: false, exdates: m.exdates!.map((d) => d.toISOString()) },
      new Date("2026-10-01T00:00:00Z"),
      new Date("2026-12-10T00:00:00Z"),
    );
    // Before and after the 25 Oct DST switch the local time stays 09:00.
    expect(occ.every((d) => hhmm(d, "Europe/Berlin") === "09:00")).toBe(true);
    expect(occ.some((d) => d.toISOString() === "2026-10-05T07:00:00.000Z")).toBe(true);
    expect(occ.some((d) => d.toISOString() === "2026-11-02T08:00:00.000Z")).toBe(true);
    expect(occ.some((d) => d.toISOString() === "2026-12-07T08:00:00.000Z")).toBe(false); // exdate
  });
  it("returns only occurrences overlapping the range", () => {
    const start = zonedToUtc(2026, 1, 1, 8, 0, 0, "Europe/Berlin");
    const occ = expandRecurrence({ startsAt: start, endsAt: new Date(start.getTime() + 3600_000), rrule: "FREQ=DAILY", timeZone: "Europe/Berlin", allDay: false }, new Date("2026-12-07T00:00:00Z"), new Date("2026-12-14T00:00:00Z"));
    expect(occ).toHaveLength(7);
  });
});

describe("buildIcs", () => {
  it("round-trips through parseIcs", () => {
    const text = buildIcs({ uid: "u1", title: "Lunch, with; Jonas", start: new Date("2026-12-10T11:00:00Z"), end: new Date("2026-12-10T12:00:00Z"), timeZone: "Europe/Berlin", allDay: false, notes: "line1\nline2", attendees: [{ email: "a@x.com", name: "A" }] });
    const [e] = parseIcs(text).events;
    expect(e.title).toBe("Lunch, with; Jonas");
    expect(e.notes).toBe("line1\nline2");
    expect(e.start.toISOString()).toBe("2026-12-10T11:00:00.000Z");
    expect(e.attendees?.[0].email).toBe("a@x.com");
  });
  it("private blockers carry no attendees", () => {
    const text = buildIcs({ uid: "b", title: "Busy", start: new Date(), end: new Date(Date.now() + 60000), timeZone: "UTC", allDay: false, private: true, attendees: [{ email: "a@x.com" }] });
    expect(text).toContain("CLASS:PRIVATE");
    expect(text).not.toContain("ATTENDEE");
  });
});

describe("helpers", () => {
  it("maps Windows and vendor zone names", () => {
    expect(toIanaZone("W. Europe Standard Time")).toBe("Europe/Berlin");
    expect(toIanaZone("/citadel.org/20070227_1/Europe/Berlin")).toBe("Europe/Berlin");
    expect(toIanaZone("Nowhere/Land")).toBeNull();
  });
  it("finds Teams / Zoom links", () => {
    expect(findVideoLink(null, "join at https://us02web.zoom.us/j/123?pwd=x now")).toBe("https://us02web.zoom.us/j/123?pwd=x");
  });
  it("reads user times in the user's zone unless an offset is given", () => {
    expect(parseUserTime("2026-12-10T15:00", "Europe/Berlin")!.toISOString()).toBe("2026-12-10T14:00:00.000Z");
    expect(parseUserTime("2026-12-10T15:00Z", "Europe/Berlin")!.toISOString()).toBe("2026-12-10T15:00:00.000Z");
    expect(parseUserTime("2026-07-10 15:00", "Europe/Berlin")!.toISOString()).toBe("2026-07-10T13:00:00.000Z");
  });
});

describe("protonConnector", () => {
  it("is read-only, sends conditional headers and treats 304 as no change", async () => {
    const f = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const h = new Headers(init?.headers);
      if (h.get("if-none-match") === '"v1"') return new Response(null, { status: 304 });
      return new Response(ICS, { status: 200, headers: { etag: '"v1"' } });
    });
    const c = protonConnector({ url: "webcal://calendar.proton.me/x.ics" }, { fetch: f as unknown as typeof fetch });
    expect(c.capabilities.write).toBe(false);
    const first = await c.pullChanges("ics", null);
    expect(first.full).toBe(true);
    expect(first.changed.length).toBe(4);
    expect(String(f.mock.calls[0][0])).toBe("https://calendar.proton.me/x.ics");
    const second = await c.pullChanges("ics", first.cursor);
    expect(second.changed).toHaveLength(0);
    expect(second.full).toBe(false);
    await expect(c.create("ics", {} as never)).rejects.toThrow(/read-only/);
    const [cal] = await c.listCalendars();
    expect(cal.canWrite).toBe(false);
  });
  it("explains a revoked link", async () => {
    const c = protonConnector({ url: "https://x/y.ics" }, { fetch: (async () => new Response("", { status: 404 })) as unknown as typeof fetch });
    await expect(c.pullChanges("ics", null)).rejects.toThrow(/revoked/);
  });
});
