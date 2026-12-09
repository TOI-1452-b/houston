import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const settings: Record<string, unknown> = {
  "mail.microsoft.clientId": "mid",
  "mail.microsoft.clientSecret": "msecret",
};
vi.mock("@/lib/settings", () => ({
  getSetting: vi.fn(async (k: string, fb?: unknown) => (k in settings ? settings[k] : fb)),
  setSetting: vi.fn(async (k: string, v: unknown) => {
    settings[k] = v;
  }),
}));

import { GRAPH, GRAPH_THROTTLE_HINT, GraphConnector, classifyGraphError, createGraphSubscription } from "./graph";
import { readApiError } from "./oauth";
import { MailConnectError, type MailCredentials, type OAuthCredentials } from "./types";

type Call = { method: string; url: string; body: unknown; headers: Headers };
type Route = (c: Call) => Response | undefined;
let calls: Call[];
let routes: Route[];

function route(method: string, match: string | RegExp, fn: (c: Call) => Response): Route {
  return (c) => {
    if (c.method !== method) return undefined;
    const p = c.url.startsWith(GRAPH) ? c.url.slice(GRAPH.length) : c.url;
    const path = p.split("?")[0];
    return (typeof match === "string" ? path === match : match.test(p)) ? fn(c) : undefined;
  };
}

beforeEach(() => {
  calls = [];
  routes = [];
  delete settings["mail.graph.clientState"];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      const body =
        typeof init.body === "string" && headers.get("content-type")?.includes("json") ? JSON.parse(init.body) : init.body;
      const call: Call = { method: init.method ?? "GET", url, body, headers };
      calls.push(call);
      for (const r of routes) {
        const res = r(call);
        if (res) return res;
      }
      return Response.json({ error: { code: "ErrorItemNotFound", message: `no route ${url}` } }, { status: 404 });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const fresh = (): OAuthCredentials => ({
  kind: "oauth",
  accessToken: "at1",
  refreshToken: "rt1",
  expiresAt: Date.now() + 3600_000,
});

function connector(creds = fresh()) {
  const saved: MailCredentials[] = [];
  const c = new GraphConnector(creds, {
    accountId: 2,
    address: "me@outlook.com",
    onCredentials: async (x) => {
      saved.push(x);
    },
  });
  return { c, saved };
}

const mime = (id: string) => `Message-ID: <${id}@x>\r\nSubject: ${id}\r\n\r\nhello`;
const mimeRoute = route("GET", /^\/me\/messages\/[^/]+\/\$value$/, (c) => {
  const id = decodeURIComponent(c.url.split("/messages/")[1].split("/")[0]);
  return new Response(mime(id), { headers: { "Content-Type": "message/rfc822" } });
});
const emptyDelta = (wk: string) => ({ value: [], "@odata.deltaLink": `${GRAPH}/me/mailFolders/${wk}/messages/delta?$deltatoken=${wk}-1` });

const opts = { since: new Date("2026-09-01T00:00:00Z"), maxMessages: 100 };

describe("delta sync", () => {
  it("first round: every item is added, MIME from $value, deltaLink per folder", async () => {
    routes.push(
      mimeRoute,
      route("GET", /^\/me\/mailFolders\/inbox\/messages\/delta/, (c) => {
        if (c.url.includes("skiptoken=p2")) {
          return Response.json({
            value: [{ id: "m2", isRead: false, flag: { flagStatus: "notFlagged" }, conversationId: "c2" }],
            "@odata.deltaLink": `${GRAPH}/me/mailFolders/inbox/messages/delta?$deltatoken=inbox-1`,
          });
        }
        const u = new URL(c.url);
        expect(u.searchParams.get("$filter")).toBe("receivedDateTime ge 2026-09-01T00:00:00.000Z");
        expect(u.searchParams.get("$select")).toContain("isRead");
        return Response.json({
          value: [{ id: "m1", isRead: true, flag: { flagStatus: "flagged" }, conversationId: "c1" }],
          "@odata.nextLink": `${GRAPH}/me/mailFolders/inbox/messages/delta?$skiptoken=p2`,
        });
      }),
      route("GET", /^\/me\/mailFolders\/(\w+)\/messages\/delta/, (c) =>
        Response.json(emptyDelta(c.url.split("/mailFolders/")[1].split("/")[0])),
      ),
    );
    const r = await connector().c.pullChanges({}, opts);
    expect(r.added.map((m) => [m.remoteId, m.folder, m.providerThreadId])).toEqual([
      ["m1", "inbox", "c1"],
      ["m2", "inbox", "c2"],
    ]);
    expect(r.added[0].flags).toEqual({ seen: true, flagged: true, answered: false });
    expect(r.added[0].labels).toEqual(["inbox"]);
    expect(r.added[1].raw.toString()).toBe(mime("m2"));
    expect(r.more).toBe(false);
    const folders = r.state.folders as Record<string, { link: string; prevSyncAt?: number; initial?: boolean }>;
    expect(Object.keys(folders).sort()).toEqual(["archive", "deleteditems", "drafts", "inbox", "junkemail", "sentitems"]);
    expect(folders.inbox.link).toContain("deltatoken=inbox-1");
    expect(folders.inbox.initial).toBe(false);
    expect(typeof folders.inbox.prevSyncAt).toBe("number");
    // Every call asks for immutable ids.
    expect(calls.every((c) => c.headers.get("prefer")?.includes('IdType="ImmutableId"'))).toBe(true);
  });

  it("later rounds: old items are changes, new ones added; @removed + move across folders", async () => {
    const prevSyncAt = Date.parse("2026-12-01T10:00:00Z");
    const state = {
      folders: Object.fromEntries(
        ["inbox", "sentitems", "drafts", "archive", "junkemail", "deleteditems"].map((wk) => [
          wk,
          { link: `${GRAPH}/me/mailFolders/${wk}/messages/delta?$deltatoken=${wk}-1`, prevSyncAt },
        ]),
      ),
    };
    routes.push(
      mimeRoute,
      route("GET", /^\/me\/mailFolders\/inbox\/messages\/delta\?\$deltatoken=inbox-1/, () =>
        Response.json({
          value: [
            { id: "read", isRead: true, flag: { flagStatus: "flagged" }, createdDateTime: "2026-11-01T00:00:00Z" },
            { id: "fresh", isRead: false, createdDateTime: "2026-12-02T00:00:00Z", conversationId: "cf" },
            { id: "moved", "@removed": { reason: "changed" } },
            { id: "deleted", "@removed": { reason: "deleted" } },
          ],
          "@odata.deltaLink": `${GRAPH}/me/mailFolders/inbox/messages/delta?$deltatoken=inbox-2`,
        }),
      ),
      route("GET", /^\/me\/mailFolders\/archive\/messages\/delta\?\$deltatoken=archive-1/, () =>
        Response.json({
          value: [{ id: "moved", isRead: true, createdDateTime: "2026-10-01T00:00:00Z" }],
          "@odata.deltaLink": `${GRAPH}/me/mailFolders/archive/messages/delta?$deltatoken=archive-2`,
        }),
      ),
      route("GET", /^\/me\/mailFolders\/(\w+)\/messages\/delta/, (c) =>
        Response.json(emptyDelta(c.url.split("/mailFolders/")[1].split("/")[0])),
      ),
    );
    const r = await connector().c.pullChanges(state, opts);
    expect(r.added.map((m) => m.remoteId)).toEqual(["fresh"]);
    expect(r.changed).toEqual([
      { remoteId: "read", seen: true, flagged: true, folder: "inbox", labels: ["inbox"] },
      { remoteId: "moved", seen: true, flagged: false, folder: "archive", labels: ["archive"] },
    ]);
    expect(r.removed).toEqual(["deleted"]);
    // Only the new message is downloaded.
    expect(calls.filter((c) => c.url.endsWith("/$value")).map((c) => c.url)).toEqual([`${GRAPH}/me/messages/fresh/$value`]);
    // No $filter after the first round.
    expect(calls.some((c) => c.url.includes("filter"))).toBe(false);
  });

  it("respects maxMessages and resumes from the nextLink", async () => {
    routes.push(
      mimeRoute,
      route("GET", /^\/me\/mailFolders\/inbox\/messages\/delta/, () =>
        Response.json({
          value: [{ id: "a" }, { id: "b" }],
          "@odata.nextLink": `${GRAPH}/me/mailFolders/inbox/messages/delta?$skiptoken=next`,
        }),
      ),
    );
    const r = await connector().c.pullChanges({}, { ...opts, maxMessages: 2 });
    expect(r.added).toHaveLength(2);
    expect(r.more).toBe(true);
    const folders = r.state.folders as Record<string, { link?: string; initial?: boolean }>;
    expect(folders.inbox).toMatchObject({ link: `${GRAPH}/me/mailFolders/inbox/messages/delta?$skiptoken=next`, initial: true });
    expect(folders.sentitems).toBeUndefined(); // not started yet
  });

  it("refuses to follow non-Graph links from state", async () => {
    const state = { folders: { inbox: { link: "https://evil.example.com/steal" } } };
    await expect(connector().c.pullChanges(state, opts)).rejects.toBeInstanceOf(MailConnectError);
    expect(calls).toHaveLength(0);
  });
});

describe("actions", () => {
  it("sendMail posts base64 MIME as text/plain", async () => {
    routes.push(route("POST", "/me/sendMail", () => new Response(null, { status: 202 })));
    const raw = Buffer.from("Subject: hi\r\nBcc: x@y.z\r\n\r\nbody");
    const r = await connector().c.send(raw, { from: "me@outlook.com", recipients: ["x@y.z"] });
    expect(r).toEqual({ remoteId: null });
    expect(calls[0].headers.get("content-type")).toBe("text/plain");
    expect(calls[0].body).toBe(raw.toString("base64"));
  });

  it("saveDraft creates via MIME and deletes the previous draft", async () => {
    routes.push(
      route("POST", "/me/messages", () => Response.json({ id: "d2" }, { status: 201 })),
      route("DELETE", "/me/messages/d1", () => new Response(null, { status: 204 })),
    );
    const { c } = connector();
    expect(await c.saveDraft(Buffer.from("x"), "d1")).toEqual({ draftId: "d2" });
    expect(calls.map((x) => `${x.method} ${x.url.slice(GRAPH.length)}`)).toEqual(["POST /me/messages", "DELETE /me/messages/d1"]);
    expect(calls[0].headers.get("content-type")).toBe("text/plain");
    await c.deleteDraft("gone"); // 404 ignored
  });

  it("move posts the well-known destination and returns the id map", async () => {
    routes.push(
      route("POST", /^\/me\/messages\/[^/]+\/move$/, (c) => {
        const id = c.url.split("/messages/")[1].split("/")[0];
        return Response.json({ id: `${id}-new` }, { status: 201 });
      }),
    );
    const { c } = connector();
    expect(await c.move(["a", "b"], "archive")).toEqual({ a: "a-new", b: "b-new" });
    expect(calls[0].body).toEqual({ destinationId: "archive" });
    await c.trash(["a"]);
    expect(calls[2].body).toEqual({ destinationId: "deleteditems" });
    await c.move(["a"], "spam");
    expect(calls[3].body).toEqual({ destinationId: "junkemail" });
  });

  it("setFlags: PATCH for one id, $batch (max 20) for many", async () => {
    routes.push(
      route("PATCH", /^\/me\/messages\/[^/]+$/, () => Response.json({})),
      route("POST", "/$batch", (c) => {
        const reqs = (c.body as { requests: { id: string }[] }).requests;
        return Response.json({ responses: reqs.map((r) => ({ id: r.id, status: 200 })) });
      }),
    );
    const { c } = connector();
    await c.setFlags(["one"], { seen: true });
    expect(calls[0]).toMatchObject({ method: "PATCH", body: { isRead: true } });
    const ids = Array.from({ length: 25 }, (_, i) => `id${i}`);
    await c.setFlags(ids, { flagged: true });
    const batches = calls.slice(1);
    expect(batches).toHaveLength(2);
    const first = (batches[0].body as { requests: { method: string; url: string; body: unknown }[] }).requests;
    expect(first).toHaveLength(20);
    expect(first[0]).toMatchObject({ method: "PATCH", url: "/me/messages/id0", body: { flag: { flagStatus: "flagged" } } });
  });

  it("setFlags $batch surfaces failed inner requests", async () => {
    routes.push(
      route("POST", "/$batch", () => Response.json({ responses: [{ id: "0", status: 200 }, { id: "1", status: 403 }] })),
    );
    await expect(connector().c.setFlags(["a", "b"], { seen: false })).rejects.toMatchObject({ code: "auth" });
  });
});

describe("tokens and verify", () => {
  it("refreshes on 401 against the tenant endpoint and persists", async () => {
    settings["mail.microsoft.tenant"] = "contoso";
    routes.push(
      route("POST", "https://login.microsoftonline.com/contoso/oauth2/v2.0/token", () =>
        Response.json({ access_token: "at2", refresh_token: "rt2", expires_in: 3600 }),
      ),
      route("GET", "/me", (c) =>
        c.headers.get("authorization") === "Bearer at1"
          ? Response.json({ error: { message: "expired" } }, { status: 401 })
          : Response.json({ mail: null, userPrincipalName: "Me@Contoso.com" }),
      ),
    );
    const { c, saved } = connector();
    expect(await c.verify()).toEqual({ address: "me@contoso.com" });
    expect(saved[0]).toMatchObject({ accessToken: "at2", refreshToken: "rt2" });
    delete settings["mail.microsoft.tenant"];
  });

  it("verify gives the Outlook hint when access is denied", async () => {
    routes.push(
      route("POST", /login\.microsoftonline\.com/, () => Response.json({ access_token: "at2", expires_in: 3600 })),
      route("GET", "/me", () => Response.json({ error: { message: "denied" } }, { status: 401 })),
    );
    const err = await connector().c.verify().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MailConnectError);
    expect((err as MailConnectError).hint).toMatch(/Reconnect Outlook.*Mail\.ReadWrite and Mail\.Send/);
    expect((err as MailConnectError).code).toBe("auth");
  });
});

describe("createGraphSubscription", () => {
  it("subscribes to inbox messages with a stored clientState", async () => {
    routes.push(
      route("POST", "/subscriptions", () => Response.json({ id: "sub1", expirationDateTime: "2026-12-10T00:00:00Z" }, { status: 201 })),
    );
    const r = await createGraphSubscription("tok", "https://houston.example.com/api/mail/graph/notify");
    expect(r.id).toBe("sub1");
    const body = calls[0].body as Record<string, string>;
    expect(body).toMatchObject({
      changeType: "created,updated",
      resource: "me/mailFolders('inbox')/messages",
      notificationUrl: "https://houston.example.com/api/mail/graph/notify",
    });
    expect(body.clientState).toBe(settings["mail.graph.clientState"]);
    const days = (Date.parse(body.expirationDateTime) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(1.9);
    expect(days).toBeLessThan(2.1);
  });
});

describe("throttling", () => {
  const info = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    readApiError(new Response(JSON.stringify(body), { status, headers }));

  it("429 with Retry-After is a pause (quota) that keeps the wait, not an auth error", async () => {
    const e = classifyGraphError(await info(429, { error: { code: "TooManyRequests", message: "Too many requests" } }, { "Retry-After": "90" }));
    expect(e.code).toBe("quota");
    expect(e.hint).toBe(GRAPH_THROTTLE_HINT);
    expect(e.retryAfterMs).toBe(90_000);
  });

  it("503 with Retry-After is throttling too; 403 ErrorAccessDenied stays a reconnect", async () => {
    expect(classifyGraphError(await info(503, { error: { code: "ServiceUnavailable", message: "x" } }, { "Retry-After": "10" })).code).toBe("quota");
    expect(classifyGraphError(await info(503, { error: { message: "x" } })).code).toBe("network");
    expect(classifyGraphError(await info(403, { error: { code: "ErrorAccessDenied", message: "Access is denied" } })).code).toBe("auth");
  });
});
