import { describe, expect, it } from "vitest";
import { APP_PASSWORD_HINT, caldavConnector, icloudConnector, trimColor } from "./icloud";
import { CursorExpiredError, EtagConflictError, ReconnectError, type FetchFn } from "./types";

type Call = { method: string; url: string; headers: Record<string, string>; body: string };
type Reply = { status: number; body?: string; headers?: Record<string, string> };
type Route = { method: string; url: string; bodyIncludes?: string; reply: Reply | ((c: Call) => Reply) };

function mockFetch(routes: Route[]) {
  const calls: Call[] = [];
  const fn: FetchFn = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const call: Call = {
      method: init?.method ?? "GET",
      url,
      headers: { ...(init?.headers as Record<string, string>) },
      body: typeof init?.body === "string" ? init.body : "",
    };
    calls.push(call);
    const route = routes.find(
      (r) => r.method === call.method && r.url === url && (!r.bodyIncludes || call.body.includes(r.bodyIncludes)),
    );
    if (!route) throw new Error(`Unmocked ${call.method} ${url}`);
    const reply = typeof route.reply === "function" ? route.reply(call) : route.reply;
    return new Response(reply.body ?? null, { status: reply.status, headers: reply.headers });
  };
  return { fn, calls };
}

const ms = (inner: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><multistatus xmlns="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav" xmlns:CS="http://calendarserver.org/ns/" xmlns:A="http://apple.com/ns/ical/">${inner}</multistatus>`;
const resp = (href: string, props: string, status = "HTTP/1.1 200 OK") =>
  `<response><href>${href}</href><propstat><prop>${props}</prop><status>${status}</status></propstat></response>`;

const SERVER = "https://caldav.icloud.com";
const HOME = "https://p42-caldav.icloud.com/123/calendars/";
const CAL = "https://p42-caldav.icloud.com/123/calendars/home/";
const creds = { username: "me@icloud.com", password: "abcd-efgh-ijkl-mnop" };

const discoveryRoutes: Route[] = [
  { method: "PROPFIND", url: `${SERVER}/.well-known/caldav`, reply: { status: 301, headers: { Location: "/" } } },
  {
    method: "PROPFIND",
    url: `${SERVER}/`,
    bodyIncludes: "current-user-principal",
    reply: { status: 207, body: ms(resp("/", "<current-user-principal><href>/123/principal/</href></current-user-principal>")) },
  },
  {
    method: "PROPFIND",
    url: `${SERVER}/123/principal/`,
    reply: {
      status: 207,
      body: ms(
        resp(
          "/123/principal/",
          `<C:calendar-home-set><href xmlns="DAV:">https://p42-caldav.icloud.com:443/123/calendars/</href></C:calendar-home-set>`,
        ),
      ),
    },
  },
];

const SERIES_ICS = [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "BEGIN:VEVENT",
  "UID:series-1",
  "DTSTART;TZID=Europe/Berlin:20261201T090000",
  "DTEND;TZID=Europe/Berlin:20261201T093000",
  "RRULE:FREQ=WEEKLY;BYDAY=TU",
  "EXDATE;TZID=Europe/Berlin:20261215T090000",
  "SUMMARY:Standup",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:series-1",
  "RECURRENCE-ID;TZID=Europe/Berlin:20261208T090000",
  "DTSTART;TZID=Europe/Berlin:20261208T100000",
  "DTEND;TZID=Europe/Berlin:20261208T103000",
  "SUMMARY:Standup (moved)",
  "END:VEVENT",
  "END:VCALENDAR",
].join("&#13;\n");

const SINGLE_ICS = ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:single-1", "DTSTART:20261210T140000Z", "DTEND:20261210T150000Z", "SUMMARY:Lunch", "END:VEVENT", "END:VCALENDAR"].join("\r\n");

describe("icloud connector", () => {
  it("has the expected capabilities and a generic alias", () => {
    const c = icloudConnector(creds, { fetch: mockFetch([]).fn });
    expect(c.capabilities).toEqual({ write: true, push: false, nativeMove: false, respond: false, pollSeconds: 300 });
    expect(caldavConnector).toBe(icloudConnector);
  });

  it("discovers across a host change, filters calendars, trims colors and reads privileges", async () => {
    const { fn, calls } = mockFetch([
      ...discoveryRoutes,
      {
        method: "PROPFIND",
        url: HOME,
        reply: {
          status: 207,
          body: ms(
            resp("/123/calendars/", "<resourcetype><collection/></resourcetype>") +
              resp(
                "/123/calendars/home/",
                `<displayname>Home</displayname><resourcetype><collection/><C:calendar/></resourcetype><A:calendar-color>#FF2968FF</A:calendar-color><C:supported-calendar-component-set><C:comp name="VEVENT"/></C:supported-calendar-component-set><current-user-privilege-set><privilege><read/></privilege><privilege><write/></privilege></current-user-privilege-set>`,
              ) +
              resp(
                "/123/calendars/shared/",
                `<displayname>Shared</displayname><resourcetype><collection/><C:calendar/></resourcetype><A:calendar-color>#1BADF8</A:calendar-color><current-user-privilege-set><privilege><read/></privilege></current-user-privilege-set>`,
              ) +
              resp(
                "/123/calendars/tasks/",
                `<displayname>Reminders</displayname><resourcetype><collection/><C:calendar/></resourcetype><C:supported-calendar-component-set><C:comp name="VTODO"/></C:supported-calendar-component-set>`,
              ) +
              resp("/123/calendars/inbox/", `<resourcetype><collection/><C:schedule-inbox/></resourcetype>`),
          ),
        },
      },
    ]);
    const c = icloudConnector(creds, { fetch: fn });
    const cals = await c.listCalendars();
    expect(cals).toEqual([
      { remoteId: CAL, name: "Home", color: "#FF2968", canWrite: true, timeZone: null },
      { remoteId: "https://p42-caldav.icloud.com/123/calendars/shared/", name: "Shared", color: "#1BADF8", canWrite: false, timeZone: null },
    ]);
    // Auth header sent everywhere, including the other host; discovery cached.
    expect(calls.every((x) => x.headers.Authorization === "Basic " + Buffer.from("me@icloud.com:abcd-efgh-ijkl-mnop").toString("base64"))).toBe(true);
    await c.listCalendars();
    expect(calls.filter((x) => x.url.includes("principal")).length).toBe(1);
    expect(trimColor("#ff2968ff")).toBe("#FF2968");
  });

  it("initial sync: sync-collection + multiget, series master and exception share one href", async () => {
    const { fn, calls } = mockFetch([
      {
        method: "PROPFIND",
        url: CAL,
        reply: { status: 207, body: ms(resp("/123/calendars/home/", `<CS:getctag>c1</CS:getctag><sync-token>https://x/sync/1</sync-token>`)) },
      },
      {
        method: "REPORT",
        url: CAL,
        bodyIncludes: "sync-collection",
        reply: (c) => {
          expect(c.body).toContain("<D:sync-token></D:sync-token>");
          return {
            status: 207,
            body: ms(
              resp("/123/calendars/home/series-1.ics", `<getetag>"e1"</getetag>`) +
                resp("/123/calendars/home/single%401.ics", `<getetag>"e2"</getetag>`) +
                `<sync-token>https://x/sync/2</sync-token>`,
            ),
          };
        },
      },
      {
        method: "REPORT",
        url: CAL,
        bodyIncludes: "calendar-multiget",
        reply: {
          status: 207,
          body: ms(
            resp("/123/calendars/home/series-1.ics", `<getetag>"e1"</getetag><C:calendar-data>${SERIES_ICS}</C:calendar-data>`) +
              resp("/123/calendars/home/single@1.ics", `<getetag>"e2"</getetag><C:calendar-data>${SINGLE_ICS}</C:calendar-data>`),
          ),
        },
      },
    ]);
    const c = icloudConnector(creds, { fetch: fn });
    const r = await c.pullChanges(CAL, null);
    expect(r.full).toBe(true);
    expect(r.deleted).toEqual([]);
    expect(JSON.parse(r.cursor!)).toEqual({ syncToken: "https://x/sync/2" });
    expect(calls.find((x) => x.body.includes("sync-collection"))?.headers.Depth).toBe("0");

    const href = "/123/calendars/home/series-1.ics";
    const master = r.changed.find((e) => e.remoteId === href)!;
    expect(master.rrule).toBe("FREQ=WEEKLY;BYDAY=TU");
    expect(master.etag).toBe('"e1"');
    expect(master.icalUid).toBe("series-1");
    expect(master.exdates?.map((d) => d.toISOString())).toEqual(["2026-12-15T08:00:00.000Z"]);
    expect(master.start.toISOString()).toBe("2026-12-01T08:00:00.000Z");

    const exc = r.changed.find((e) => e.masterRemoteId === href)!;
    expect(exc.remoteId).toBe(`${href}#2026-12-08T08:00:00.000Z`);
    expect(exc.title).toBe("Standup (moved)");
    expect(exc.etag).toBe('"e1"');
    expect(exc.start.toISOString()).toBe("2026-12-08T09:00:00.000Z");

    // "@" and "%40" normalize to the same id.
    expect(r.changed.find((e) => e.icalUid === "single-1")?.remoteId).toBe("/123/calendars/home/single%401.ics");
  });

  it("incremental sync reports 404 responses as deleted", async () => {
    const { fn, calls } = mockFetch([
      {
        method: "REPORT",
        url: CAL,
        bodyIncludes: "sync-collection",
        reply: {
          status: 207,
          body: ms(
            `<response><href>/123/calendars/home/gone.ics</href><status>HTTP/1.1 404 Not Found</status></response>` +
              `<sync-token>https://x/sync/3</sync-token>`,
          ),
        },
      },
    ]);
    const c = icloudConnector(creds, { fetch: fn });
    const r = await c.pullChanges(CAL, JSON.stringify({ syncToken: "https://x/sync/2" }));
    expect(r).toEqual({ changed: [], deleted: ["/123/calendars/home/gone.ics"], cursor: JSON.stringify({ syncToken: "https://x/sync/3" }), full: false });
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toContain("<D:sync-token>https://x/sync/2</D:sync-token>");
  });

  it("invalid sync token → CursorExpiredError", async () => {
    const { fn } = mockFetch([
      {
        method: "REPORT",
        url: CAL,
        reply: { status: 403, body: `<?xml version="1.0"?><error xmlns="DAV:"><valid-sync-token/></error>` },
      },
    ]);
    const c = icloudConnector(creds, { fetch: fn });
    await expect(c.pullChanges(CAL, JSON.stringify({ syncToken: "old" }))).rejects.toBeInstanceOf(CursorExpiredError);
  });

  it("ctag fallback: unchanged ctag → no further requests; changed ctag → etag diff", async () => {
    let ctag = "c1";
    const { fn, calls } = mockFetch([
      { method: "PROPFIND", url: CAL, reply: () => ({ status: 207, body: ms(resp("/123/calendars/home/", `<CS:getctag>${ctag}</CS:getctag>`)) }) },
      {
        method: "REPORT",
        url: CAL,
        bodyIncludes: "calendar-query",
        reply: {
          status: 207,
          body: ms(resp("/123/calendars/home/a.ics", `<getetag>"a1"</getetag>`) + resp("/123/calendars/home/b.ics", `<getetag>"b2"</getetag>`)),
        },
      },
      {
        method: "REPORT",
        url: CAL,
        bodyIncludes: "calendar-multiget",
        reply: (c) => {
          expect(c.body).toContain("/123/calendars/home/b.ics");
          expect(c.body).not.toContain("/123/calendars/home/a.ics");
          return { status: 207, body: ms(resp("/123/calendars/home/b.ics", `<getetag>"b2"</getetag><C:calendar-data>${SINGLE_ICS}</C:calendar-data>`)) };
        },
      },
    ]);
    const c = icloudConnector(creds, { fetch: fn });
    const cursor = JSON.stringify({ ctag: "c1", etags: { "/123/calendars/home/a.ics": '"a1"', "/123/calendars/home/b.ics": '"b1"', "/123/calendars/home/c.ics": '"c1"' } });
    const same = await c.pullChanges(CAL, cursor);
    expect(same).toEqual({ changed: [], deleted: [], cursor, full: false });
    expect(calls).toHaveLength(1);

    ctag = "c2";
    const r = await c.pullChanges(CAL, cursor);
    expect(r.full).toBe(false);
    expect(r.deleted).toEqual(["/123/calendars/home/c.ics"]);
    expect(r.changed.map((e) => e.remoteId)).toEqual(["/123/calendars/home/b.ics"]);
    expect(JSON.parse(r.cursor!)).toEqual({ ctag: "c2", etags: { "/123/calendars/home/a.ics": '"a1"', "/123/calendars/home/b.ics": '"b2"' } });
  });

  it("create PUTs a new resource with If-None-Match", async () => {
    const { fn, calls } = mockFetch([
      { method: "PUT", url: `${CAL}uid-1.ics`, reply: { status: 201, headers: { ETag: '"new"' } } },
    ]);
    const c = icloudConnector(creds, { fetch: fn });
    const res = await c.create(CAL.slice(0, -1), {
      title: "Dentist",
      start: new Date("2026-12-10T09:00:00Z"),
      end: new Date("2026-12-10T10:00:00Z"),
      timeZone: "Europe/Berlin",
      allDay: false,
      icalUid: "uid-1",
    });
    expect(res).toEqual({ remoteId: "/123/calendars/home/uid-1.ics", etag: '"new"', icalUid: "uid-1" });
    expect(calls[0].headers["If-None-Match"]).toBe("*");
    expect(calls[0].headers["Content-Type"]).toBe("text/calendar; charset=utf-8");
    expect(calls[0].body).toContain("UID:uid-1");
    expect(calls[0].body).toContain("SUMMARY:Dentist");
  });

  it("update: 412 → refetch etag → retry once", async () => {
    let puts = 0;
    const url = `${CAL}single-1.ics`;
    const { fn, calls } = mockFetch([
      {
        method: "PUT",
        url,
        reply: (c) => {
          puts++;
          return c.headers["If-Match"] === '"fresh"' ? { status: 204, headers: { ETag: '"after"' } } : { status: 412 };
        },
      },
      { method: "GET", url, reply: { status: 200, body: SINGLE_ICS, headers: { ETag: '"fresh"' } } },
    ]);
    const c = icloudConnector(creds, { fetch: fn });
    const res = await c.update(CAL, "/123/calendars/home/single-1.ics", '"stale"', {
      title: "Lunch v2",
      start: new Date("2026-12-10T14:00:00Z"),
      end: new Date("2026-12-10T15:00:00Z"),
      timeZone: "UTC",
      allDay: false,
      icalUid: "single-1",
    });
    expect(puts).toBe(2);
    expect(res).toEqual({ remoteId: "/123/calendars/home/single-1.ics", etag: '"after"', icalUid: "single-1" });
    expect(calls.map((x) => x.method)).toEqual(["PUT", "GET", "PUT"]);
  });

  it("update: second 412 → EtagConflictError; occurrence ids are rejected", async () => {
    const url = `${CAL}single-1.ics`;
    const { fn } = mockFetch([
      { method: "PUT", url, reply: { status: 412 } },
      { method: "GET", url, reply: { status: 200, body: SINGLE_ICS, headers: { ETag: '"fresh"' } } },
    ]);
    const c = icloudConnector(creds, { fetch: fn });
    const ev = { title: "x", start: new Date(), end: new Date(), timeZone: "UTC", allDay: false, icalUid: "single-1" };
    await expect(c.update(CAL, "/123/calendars/home/single-1.ics", '"stale"', ev)).rejects.toBeInstanceOf(EtagConflictError);
    await expect(c.update(CAL, "/123/calendars/home/s.ics#2026-12-08T08:00:00.000Z", null, ev)).rejects.toThrow(/single occurrence/);
  });

  it("update of a series keeps the UID and the exception VEVENTs", async () => {
    const url = `${CAL}series-1.ics`;
    const { fn, calls } = mockFetch([
      { method: "GET", url, reply: { status: 200, body: SERIES_ICS.replace(/&#13;/g, "\r"), headers: { ETag: '"e1"' } } },
      { method: "PUT", url, reply: { status: 204, headers: { ETag: '"e2"' } } },
    ]);
    const c = icloudConnector(creds, { fetch: fn });
    const res = await c.update(CAL, "/123/calendars/home/series-1.ics", '"e1"', {
      title: "Standup v2",
      start: new Date("2026-12-01T08:00:00Z"),
      end: new Date("2026-12-01T08:30:00Z"),
      timeZone: "Europe/Berlin",
      allDay: false,
      rrule: "FREQ=WEEKLY;BYDAY=TU",
    });
    expect(res.icalUid).toBe("series-1");
    const put = calls.find((x) => x.method === "PUT")!;
    expect(put.headers["If-Match"]).toBe('"e1"');
    expect(put.body).toContain("SUMMARY:Standup v2");
    expect(put.body).toContain("RECURRENCE-ID;TZID=Europe/Berlin:20261208T090000");
    expect(put.body.match(/BEGIN:VEVENT/g)).toHaveLength(2);
  });

  it("delete: 404 is fine, 412 refetches and retries", async () => {
    const url = `${CAL}a.ics`;
    let n = 0;
    const { fn } = mockFetch([
      { method: "DELETE", url, reply: (c) => (++n === 1 ? { status: 412 } : (expect(c.headers["If-Match"]).toBe('"cur"'), { status: 204 })) },
      { method: "PROPFIND", url, reply: { status: 207, body: ms(resp("/123/calendars/home/a.ics", `<getetag>"cur"</getetag>`)) } },
      { method: "DELETE", url: `${CAL}gone.ics`, reply: { status: 404 } },
    ]);
    const c = icloudConnector(creds, { fetch: fn });
    await c.delete(CAL, "/123/calendars/home/a.ics", '"old"');
    expect(n).toBe(2);
    await c.delete(CAL, "/123/calendars/home/gone.ics", null);
  });

  it("401 → ReconnectError with the app-specific password hint, never leaking the password", async () => {
    const { fn } = mockFetch([{ method: "PROPFIND", url: `${SERVER}/.well-known/caldav`, reply: { status: 401 } }]);
    const c = icloudConnector(creds, { fetch: fn });
    const err = await c.listCalendars().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ReconnectError);
    expect((err as Error).message).toBe(APP_PASSWORD_HINT);
    expect((err as Error).message).not.toContain(creds.password);
  });
});
