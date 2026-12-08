import { describe, it, expect, vi } from "vitest";
import { googleConnector } from "./google";
import { CursorExpiredError, EtagConflictError, type EventInput, type OAuthCredentials } from "./types";

type Req = { method: string; url: URL; headers: Headers; body: unknown };
type Route = [method: string, match: RegExp, reply: (r: Req) => Response | Promise<Response>];

const json = (body: unknown, status = 200) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function setup(routes: Route[]) {
  const reqs: Req[] = [];
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const r: Req = {
      method: init?.method ?? "GET",
      url: new URL(String(input)),
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" && init.body.startsWith("{") ? JSON.parse(init.body) : init?.body,
    };
    reqs.push(r);
    const route = routes.find(([m, re]) => m === r.method && re.test(r.url.toString()));
    if (!route) throw new Error(`unmocked ${r.method} ${r.url}`);
    return route[2](r);
  });
  const creds: OAuthCredentials = { clientId: "c", clientSecret: "s", refreshToken: "rt", accessToken: "at", expiresAt: Date.now() + 3600_000 };
  return { conn: googleConnector(creds, { fetch }), reqs };
}

const CAL = "team#de@group.calendar.google.com";
const EV_URL = /calendar\/v3\/calendars\/team%23de%40group\.calendar\.google\.com\/events/;

const input = (over: Partial<EventInput> = {}): EventInput => ({
  title: "Sync",
  start: new Date("2026-12-10T09:00:00Z"),
  end: new Date("2026-12-10T10:00:00Z"),
  timeZone: "Europe/Berlin",
  allDay: false,
  attendees: [{ email: "a@x.com", name: "A" }],
  ...over,
});

describe("googleConnector", () => {
  it("lists calendars across pages", async () => {
    const { conn } = setup([
      [
        "GET",
        /calendarList/,
        (r) =>
          r.url.searchParams.get("pageToken")
            ? json({ items: [{ id: "ro@x", summary: "Holidays", accessRole: "reader" }] })
            : json({
                items: [{ id: "me@x", summary: "Me", summaryOverride: "Mine", backgroundColor: "#123456", accessRole: "owner", timeZone: "Europe/Berlin", primary: true }],
                nextPageToken: "p2",
              }),
      ],
    ]);
    expect(await conn.listCalendars()).toEqual([
      { remoteId: "me@x", name: "Mine", color: "#123456", canWrite: true, timeZone: "Europe/Berlin", primary: true },
      { remoteId: "ro@x", name: "Holidays", color: null, canWrite: false, timeZone: null, primary: false },
    ]);
  });

  it("full sync: paginates, maps recurrence, exceptions, cancellations, all-day, attendees, video", async () => {
    const { conn, reqs } = setup([
      [
        "GET",
        EV_URL,
        (r) =>
          r.url.searchParams.get("pageToken") === "p2"
            ? json({
                items: [
                  // cancelled occurrence of the series
                  { id: "m1_20261215T080000Z", status: "cancelled", recurringEventId: "m1", originalStartTime: { dateTime: "2026-12-15T09:00:00+01:00", timeZone: "Europe/Berlin" } },
                  // exception instance (moved)
                  { id: "m1_20261222T080000Z", status: "confirmed", recurringEventId: "m1", originalStartTime: { dateTime: "2026-12-22T09:00:00+01:00" }, summary: "Weekly (moved)", start: { dateTime: "2026-12-22T11:00:00+01:00" }, end: { dateTime: "2026-12-22T12:00:00+01:00" } },
                  // cancelled standalone
                  { id: "gone", status: "cancelled" },
                  // all-day
                  { id: "ad", status: "confirmed", summary: "Holiday", start: { date: "2026-12-24" }, end: { date: "2026-12-26" } },
                ],
                nextSyncToken: "sync-1",
              })
            : json({
                items: [
                  {
                    id: "m1",
                    status: "confirmed",
                    etag: '"e1"',
                    iCalUID: "uid1@google.com",
                    summary: "Weekly",
                    description: "Agenda",
                    start: { dateTime: "2026-12-08T09:00:00+01:00", timeZone: "Europe/Berlin" },
                    end: { dateTime: "2026-12-08T10:00:00+01:00", timeZone: "Europe/Berlin" },
                    recurrence: ["RRULE:FREQ=WEEKLY;BYDAY=TU", "EXDATE;TZID=Europe/Berlin:20261229T090000,20270105T090000", "EXDATE:20270112T080000Z"],
                    conferenceData: { entryPoints: [{ entryPointType: "phone", uri: "tel:1" }, { entryPointType: "video", uri: "https://meet.google.com/abc-defg-hij" }] },
                    attendees: [
                      { email: "boss@x.com", displayName: "Boss", responseStatus: "accepted", organizer: true },
                      { email: "me@x.com", responseStatus: "tentative", self: true },
                      { email: "room@resource.calendar.google.com", resource: true },
                    ],
                  },
                ],
                nextPageToken: "p2",
              }),
      ],
    ]);
    const res = await conn.pullChanges(CAL, null);
    expect(res.full).toBe(true);
    expect(res.cursor).toBe("sync-1");
    expect(res.deleted).toEqual(["gone"]);
    expect(reqs[0].url.searchParams.get("timeMin")).toBeTruthy();
    expect(reqs[0].url.searchParams.get("showDeleted")).toBe("true");
    expect(reqs[0].url.searchParams.get("singleEvents")).toBe("false");
    expect(reqs[0].headers.get("Authorization")).toBe("Bearer at");

    const [master, cancelled, exception, allDay] = res.changed;
    expect(master).toMatchObject({
      remoteId: "m1",
      etag: '"e1"',
      icalUid: "uid1@google.com",
      rrule: "FREQ=WEEKLY;BYDAY=TU",
      timeZone: "Europe/Berlin",
      videoLink: "https://meet.google.com/abc-defg-hij",
      myResponse: "tentative",
      notes: "Agenda",
      allDay: false,
    });
    expect(master.start.toISOString()).toBe("2026-12-08T08:00:00.000Z");
    expect(master.exdates?.map((d) => d.toISOString())).toEqual([
      "2026-12-29T08:00:00.000Z",
      "2027-01-05T08:00:00.000Z",
      "2027-01-12T08:00:00.000Z",
    ]);
    expect(master.attendees).toEqual([
      { email: "boss@x.com", name: "Boss", response: "accepted", organizer: true },
      { email: "me@x.com", response: "tentative" },
    ]);
    expect(cancelled).toMatchObject({ remoteId: "m1_20261215T080000Z", status: "cancelled", masterRemoteId: "m1" });
    expect(cancelled.recurrenceId?.toISOString()).toBe("2026-12-15T08:00:00.000Z");
    expect(exception).toMatchObject({ masterRemoteId: "m1", title: "Weekly (moved)", status: "confirmed" });
    expect(exception.recurrenceId?.toISOString()).toBe("2026-12-22T08:00:00.000Z");
    expect(allDay).toMatchObject({ allDay: true, rrule: null });
    expect(allDay.start.toISOString()).toBe("2026-12-24T00:00:00.000Z");
    expect(allDay.end.toISOString()).toBe("2026-12-26T00:00:00.000Z");
  });

  it("incremental sync uses the syncToken; 410 → CursorExpiredError", async () => {
    const { conn, reqs } = setup([
      ["GET", /syncToken=old/, () => json({ error: { message: "gone" } }, 410)],
      ["GET", EV_URL, () => json({ items: [{ id: "x", summary: "Hi", start: { dateTime: "2026-12-10T09:00:00Z" }, end: { dateTime: "2026-12-10T10:00:00Z" }, hangoutLink: "https://meet.google.com/x" }], nextSyncToken: "s2" })],
    ]);
    const res = await conn.pullChanges(CAL, "s1");
    expect(res).toMatchObject({ full: false, cursor: "s2", deleted: [] });
    expect(res.changed[0].videoLink).toBe("https://meet.google.com/x");
    expect(reqs[0].url.searchParams.get("syncToken")).toBe("s1");
    expect(reqs[0].url.searchParams.get("timeMin")).toBeNull();
    await expect(conn.pullChanges(CAL, "old")).rejects.toBeInstanceOf(CursorExpiredError);
  });

  it("create sends the right body; private blocker has no attendees", async () => {
    const { conn, reqs } = setup([["POST", EV_URL, () => json({ id: "new1", etag: '"e"', iCalUID: "u1" })]]);
    const out = await conn.create(
      CAL,
      input({
        rrule: "FREQ=WEEKLY",
        exdates: [new Date("2026-12-17T09:00:00Z")],
        icalUid: "u1",
        notes: "Hello",
        videoLink: "https://zoom.us/j/1",
        notifyAttendees: true,
      }),
    );
    expect(out).toEqual({ remoteId: "new1", etag: '"e"', icalUid: "u1" });
    expect(reqs[0].url.searchParams.get("sendUpdates")).toBe("all");
    expect(reqs[0].body).toMatchObject({
      summary: "Sync",
      description: "Hello\n\nhttps://zoom.us/j/1",
      start: { dateTime: "2026-12-10T09:00:00.000Z", timeZone: "Europe/Berlin" },
      recurrence: ["RRULE:FREQ=WEEKLY", "EXDATE;TZID=Europe/Berlin:20261217T100000"],
      attendees: [{ email: "a@x.com", displayName: "A" }],
      iCalUID: "u1",
    });

    await conn.create(CAL, input({ private: true, allDay: true, start: new Date("2026-12-24T00:00:00Z"), end: new Date("2026-12-25T00:00:00Z") }));
    const b = reqs[1].body as Record<string, unknown>;
    expect(b.attendees).toBeUndefined();
    expect(b).toMatchObject({ visibility: "private", transparency: "opaque", start: { date: "2026-12-24" }, end: { date: "2026-12-25" } });
    expect(reqs[1].url.searchParams.get("sendUpdates")).toBe("none");
  });

  it("update sends If-Match; 412 → EtagConflictError", async () => {
    const { conn, reqs } = setup([
      ["PATCH", /events\/stale/, () => json({}, 412)],
      ["PATCH", /events\/ok/, () => json({ id: "ok", etag: '"e2"' })],
    ]);
    expect(await conn.update(CAL, "ok", '"e1"', input())).toMatchObject({ remoteId: "ok", etag: '"e2"' });
    expect(reqs[0].headers.get("If-Match")).toBe('"e1"');
    expect((reqs[0].body as Record<string, unknown>).iCalUID).toBeUndefined();
    await expect(conn.update(CAL, "stale", '"e0"', input())).rejects.toBeInstanceOf(EtagConflictError);
  });

  it("delete treats 404 as success", async () => {
    const { conn } = setup([["DELETE", EV_URL, () => json({}, 404)]]);
    await expect(conn.delete(CAL, "x", null)).resolves.toBeUndefined();
  });

  it("move uses the native move endpoint", async () => {
    const { conn, reqs } = setup([["POST", /\/move/, () => json({ id: "ev1", etag: '"m"' })]]);
    expect(await conn.move!(CAL, "me@x.com", "ev1", false)).toMatchObject({ remoteId: "ev1" });
    expect(reqs[0].url.pathname).toBe("/calendar/v3/calendars/team%23de%40group.calendar.google.com/events/ev1/move");
    expect(reqs[0].url.searchParams.get("destination")).toBe("me@x.com");
    expect(reqs[0].url.searchParams.get("sendUpdates")).toBe("none");
  });

  it("respond patches the self attendee", async () => {
    const { conn, reqs } = setup([
      ["GET", EV_URL, () => json({ id: "ev1", attendees: [{ email: "o@x.com", organizer: true, responseStatus: "accepted" }, { email: "me@x.com", self: true, responseStatus: "needsAction" }] })],
      ["PATCH", EV_URL, () => json({ id: "ev1" })],
    ]);
    await conn.respond!(CAL, "ev1", "declined");
    expect(reqs[1].body).toEqual({
      attendees: [
        { email: "o@x.com", organizer: true, responseStatus: "accepted" },
        { email: "me@x.com", self: true, responseStatus: "declined" },
      ],
    });
  });
});
