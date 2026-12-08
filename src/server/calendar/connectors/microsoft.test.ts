import { describe, it, expect, vi } from "vitest";
import { microsoftConnector, rruleToGraph } from "./microsoft";
import { ADMIN_CONSENT_MESSAGE } from "./oauth";
import { CursorExpiredError, EtagConflictError, ReconnectError, type EventInput, type OAuthCredentials } from "./types";

type Req = { method: string; url: string; headers: Headers; body: unknown };
type Route = [method: string, match: RegExp, reply: (r: Req) => Response | Promise<Response>];

const json = (body: unknown, status = 200) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function setup(routes: Route[], credsOver: Partial<OAuthCredentials> = {}) {
  const reqs: Req[] = [];
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const r: Req = {
      method: init?.method ?? "GET",
      url: String(input),
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" && init.body.startsWith("{") ? JSON.parse(init.body) : init?.body,
    };
    reqs.push(r);
    const route = routes.find(([m, re]) => m === r.method && re.test(r.url));
    if (!route) throw new Error(`unmocked ${r.method} ${r.url}`);
    return route[2](r);
  });
  const creds: OAuthCredentials = { clientId: "c", clientSecret: "s", refreshToken: "rt", accessToken: "at", expiresAt: Date.now() + 3600_000, ...credsOver };
  const saveCredentials = vi.fn(async () => {});
  return { conn: microsoftConnector(creds, { fetch, saveCredentials }), reqs, saveCredentials };
}

const input = (over: Partial<EventInput> = {}): EventInput => ({
  title: "Sync",
  start: new Date("2026-12-10T09:00:00Z"),
  end: new Date("2026-12-10T10:00:00Z"),
  timeZone: "Europe/Berlin",
  allDay: false,
  attendees: [{ email: "a@x.com", name: "A" }],
  ...over,
});

describe("microsoftConnector", () => {
  it("lists calendars with color fallback", async () => {
    const { conn, reqs } = setup([
      [
        "GET",
        /\/me\/calendars/,
        () =>
          json({
            value: [
              { id: "c1", name: "Calendar", hexColor: "#0078d4", canEdit: true, isDefaultCalendar: true },
              { id: "c2", name: "Birthdays", hexColor: "", color: "lightGreen", canEdit: false },
            ],
          }),
      ],
    ]);
    const cals = await conn.listCalendars();
    expect(cals[0]).toMatchObject({ remoteId: "c1", color: "#0078d4", canWrite: true, primary: true });
    expect(cals[1]).toMatchObject({ remoteId: "c2", color: "#5fb760", canWrite: false, primary: false });
    expect(reqs[0].headers.get("Prefer")).toContain('outlook.timezone="UTC"');
  });

  it("full delta sync follows nextLink and returns the deltaLink", async () => {
    const delta = "https://graph.microsoft.com/v1.0/me/calendars/c1/calendarView/delta?$deltatoken=D1";
    const { conn, reqs } = setup([
      ["GET", /skiptoken=P2/, () => json({ value: [{ id: "gone", "@removed": { reason: "deleted" } }, { id: "partial", subject: "only subject" }], "@odata.deltaLink": delta })],
      [
        "GET",
        /calendarView\/delta\?startDateTime/,
        () =>
          json({
            value: [
              {
                id: "e1",
                changeKey: "ck1",
                iCalUId: "uid1",
                subject: "Review",
                body: { contentType: "html", content: "<p>Agenda&nbsp;&amp; notes</p><p>Join https://teams.microsoft.com/l/meetup-join/abc</p>" },
                start: { dateTime: "2026-12-10T09:00:00.0000000", timeZone: "UTC" },
                end: { dateTime: "2026-12-10T10:00:00.0000000", timeZone: "UTC" },
                originalStartTimeZone: "W. Europe Standard Time",
                isAllDay: false,
                showAs: "busy",
                location: { displayName: "Room 1" },
                onlineMeeting: { joinUrl: "https://teams.microsoft.com/l/meetup-join/real" },
                organizer: { emailAddress: { address: "boss@x.com", name: "Boss" } },
                attendees: [
                  { emailAddress: { address: "me@x.com", name: "Me" }, status: { response: "tentativelyAccepted" }, type: "required" },
                  { emailAddress: { address: "o@x.com" }, status: { response: "none" }, type: "optional" },
                ],
                responseStatus: { response: "tentativelyAccepted" },
              },
              { id: "c", isCancelled: true, subject: "x", start: { dateTime: "2026-12-11T09:00:00" }, end: { dateTime: "2026-12-11T10:00:00" } },
              { id: "ad", subject: "Holiday", isAllDay: true, start: { dateTime: "2026-12-24T00:00:00.0000000" }, end: { dateTime: "2026-12-25T00:00:00.0000000" }, isOrganizer: true },
            ],
            "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/calendars/c1/calendarView/delta?$skiptoken=P2",
          }),
      ],
    ]);
    const res = await conn.pullChanges("c1", null);
    expect(res).toMatchObject({ full: true, cursor: delta, deleted: ["c", "gone"] });
    expect(res.changed.map((e) => e.remoteId)).toEqual(["e1", "ad"]);
    const [e1, ad] = res.changed;
    expect(e1).toMatchObject({
      etag: "ck1",
      icalUid: "uid1",
      title: "Review",
      timeZone: "Europe/Berlin",
      rrule: null,
      location: "Room 1",
      videoLink: "https://teams.microsoft.com/l/meetup-join/real",
      myResponse: "tentative",
      notes: "Agenda & notes\nJoin https://teams.microsoft.com/l/meetup-join/abc",
    });
    expect(e1.start.toISOString()).toBe("2026-12-10T09:00:00.000Z");
    expect(e1.attendees).toEqual([
      { email: "boss@x.com", name: "Boss", response: "accepted", organizer: true },
      { email: "me@x.com", name: "Me", response: "tentative" },
      { email: "o@x.com", response: "needsAction" },
    ]);
    expect(ad).toMatchObject({ allDay: true, myResponse: "accepted" });
    expect(ad.start.toISOString()).toBe("2026-12-24T00:00:00.000Z");
    expect(reqs[0].url).toContain("/me/calendars/c1/calendarView/delta?startDateTime=");
  });

  it("incremental sync GETs the cursor URL; 410 / syncStateNotFound → CursorExpiredError", async () => {
    const cursor = "https://graph.microsoft.com/v1.0/me/calendars/c1/calendarView/delta?$deltatoken=D1";
    const { conn, reqs } = setup([
      ["GET", /deltatoken=D1/, () => json({ value: [], "@odata.deltaLink": "https://graph.microsoft.com/v1.0/x?$deltatoken=D2" })],
      ["GET", /deltatoken=OLD410/, () => json({ error: { code: "x" } }, 410)],
      ["GET", /deltatoken=OLD400/, () => json({ error: { code: "SyncStateNotFound" } }, 400)],
    ]);
    expect(await conn.pullChanges("c1", cursor)).toMatchObject({ full: false, cursor: "https://graph.microsoft.com/v1.0/x?$deltatoken=D2" });
    expect(reqs[0].url).toBe(cursor);
    await expect(conn.pullChanges("c1", "https://graph.microsoft.com/v1.0/d?$deltatoken=OLD410")).rejects.toBeInstanceOf(CursorExpiredError);
    await expect(conn.pullChanges("c1", "https://graph.microsoft.com/v1.0/d?$deltatoken=OLD400")).rejects.toBeInstanceOf(CursorExpiredError);
  });

  it("create body: UTC times, attendees, recurrence; private blocker", async () => {
    const { conn, reqs } = setup([["POST", /\/me\/calendars\/c1\/events$/, () => json({ id: "n1", changeKey: "ck", iCalUId: "u" })]]);
    expect(await conn.create("c1", input({ notes: "Hi" }))).toEqual({ remoteId: "n1", etag: "ck", icalUid: "u" });
    expect(reqs[0].body).toEqual({
      subject: "Sync",
      body: { contentType: "text", content: "Hi" },
      start: { dateTime: "2026-12-10T09:00:00", timeZone: "UTC" },
      end: { dateTime: "2026-12-10T10:00:00", timeZone: "UTC" },
      isAllDay: false,
      location: { displayName: "" },
      attendees: [{ emailAddress: { address: "a@x.com", name: "A" }, type: "required" }],
    });

    await conn.create("c1", input({ private: true }));
    const b = reqs[1].body as Record<string, unknown>;
    expect(b.attendees).toBeUndefined();
    expect(b).toMatchObject({ sensitivity: "private", showAs: "busy" });

    await conn.create("c1", input({ rrule: "FREQ=WEEKLY;INTERVAL=2;BYDAY=TH,FR;COUNT=5" }));
    expect(reqs[2].body).toMatchObject({
      start: { dateTime: "2026-12-10T10:00:00", timeZone: "Europe/Berlin" },
      recurrence: {
        pattern: { type: "weekly", interval: 2, daysOfWeek: ["thursday", "friday"], firstDayOfWeek: "monday" },
        range: { type: "numbered", startDate: "2026-12-10", numberOfOccurrences: 5 },
      },
    });
  });

  it("converts monthly / yearly rules and rejects unsupported ones", () => {
    const start = new Date("2026-12-10T09:00:00Z");
    expect(rruleToGraph("FREQ=MONTHLY;BYDAY=-1FR;UNTIL=20271231T225959Z", start, "Europe/Berlin", false)).toMatchObject({
      pattern: { type: "relativeMonthly", daysOfWeek: ["friday"], index: "last" },
      range: { type: "endDate", endDate: "2027-12-31" },
    });
    expect(rruleToGraph("FREQ=YEARLY", start, "UTC", false)).toMatchObject({ pattern: { type: "absoluteYearly", month: 12, dayOfMonth: 10 } });
    expect(() => rruleToGraph("FREQ=MONTHLY;BYSETPOS=2;BYDAY=MO", start, "UTC", false)).toThrow(/can't be saved to Outlook/);
    expect(() => rruleToGraph("FREQ=HOURLY", start, "UTC", false)).toThrow(/can't be saved to Outlook/);
  });

  it("update sends If-Match; 412 → EtagConflictError; delete 404 ok", async () => {
    const { conn, reqs } = setup([
      ["PATCH", /\/me\/events\/stale/, () => json({}, 412)],
      ["PATCH", /\/me\/events\/ok/, () => json({ id: "ok", changeKey: "ck2" })],
      ["DELETE", /\/me\/events\//, () => json({}, 404)],
    ]);
    expect(await conn.update("c1", "ok", "ck1", input())).toMatchObject({ remoteId: "ok", etag: "ck2" });
    expect(reqs[0].headers.get("If-Match")).toBe('W/"ck1"');
    await expect(conn.update("c1", "stale", "ck0", input())).rejects.toBeInstanceOf(EtagConflictError);
    await expect(conn.delete("c1", "gone", null)).resolves.toBeUndefined();
  });

  it("respond posts to accept / decline / tentativelyAccept", async () => {
    const { conn, reqs } = setup([["POST", /\/me\/events\/e1\//, () => json({}, 202)]]);
    await conn.respond!("c1", "e1", "tentative");
    await conn.respond!("c1", "e1", "declined");
    expect(reqs.map((r) => r.url.split("/").pop())).toEqual(["tentativelyAccept", "decline"]);
    expect(reqs[0].body).toEqual({ sendResponse: true });
  });

  it("creates and renews subscriptions", async () => {
    const { conn, reqs } = setup([
      ["POST", /\/subscriptions$/, (r) => json({ id: "sub1", expirationDateTime: (r.body as { expirationDateTime: string }).expirationDateTime })],
      ["PATCH", /\/subscriptions\/sub1$/, () => json({ id: "sub1", expirationDateTime: "2026-12-11T00:00:00Z" })],
    ]);
    const sub = await conn.subscribe!("c1", "https://app/api/calendar/microsoft/notify", "secret-state");
    expect(sub.id).toBe("sub1");
    const mins = (new Date(sub.expiresAt).getTime() - Date.now()) / 60000;
    expect(mins).toBeGreaterThan(4220);
    expect(mins).toBeLessThanOrEqual(4225);
    expect(reqs[0].body).toMatchObject({
      changeType: "created,updated,deleted",
      notificationUrl: "https://app/api/calendar/microsoft/notify",
      resource: "/me/calendars/c1/events",
      clientState: "secret-state",
    });
    expect(await conn.renew!("sub1")).toEqual({ expiresAt: "2026-12-11T00:00:00Z" });
  });

  it("401 refreshes once and saves tokens; repeated 401 → ReconnectError", async () => {
    let n = 0;
    const { conn, saveCredentials } = setup([
      ["POST", /oauth2\/v2\.0\/token/, () => json({ access_token: `at${++n}`, expires_in: 3600 })],
      ["GET", /\/me\/calendars/, (r) => (r.headers.get("Authorization") === "Bearer at1" ? json({ value: [] }) : json({}, 401))],
    ]);
    expect(await conn.listCalendars()).toEqual([]);
    expect(saveCredentials).toHaveBeenCalledTimes(1);

    const bad = setup([
      ["POST", /oauth2\/v2\.0\/token/, () => json({ access_token: "x", expires_in: 3600 })],
      ["GET", /\/me\/calendars/, () => json({}, 401)],
    ]);
    await expect(bad.conn.listCalendars()).rejects.toBeInstanceOf(ReconnectError);
  });

  it("403 admin consent → readable admin message", async () => {
    const { conn } = setup([
      ["GET", /\/me\/calendars/, () => json({ error: { code: "Authorization_RequestDenied", message: "AADSTS90094: admin approval required" } }, 403)],
    ]);
    await expect(conn.listCalendars()).rejects.toThrow(ADMIN_CONSENT_MESSAGE);
  });
});
