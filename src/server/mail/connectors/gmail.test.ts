import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/settings", () => ({
  getSetting: vi.fn(async (k: string, fb?: unknown) =>
    ({ "mail.google.clientId": "gid", "mail.google.clientSecret": "gsecret" })[k] ?? fb,
  ),
  setSetting: vi.fn(),
}));

import { GmailConnector, GMAIL_HINTS, UnitBucket, folderFromLabels } from "./gmail";
import { retryEnv } from "./oauth";
import { MailConnectError, type MailCredentials, type OAuthCredentials } from "./types";

type Call = { method: string; url: URL; body: unknown; auth: string | null };
type Route = (c: Call) => Response | undefined;
let calls: Call[];
let routes: Route[];

const API = "https://gmail.googleapis.com/gmail/v1/users/me";
const b64 = (s: string) => Buffer.from(s).toString("base64url");
const raw = (id: string) => `Message-ID: <${id}@x>\r\nSubject: ${id}\r\n\r\nbody ${id}`;

function route(method: string, path: string | RegExp, fn: (c: Call) => Response): Route {
  return (c) => {
    if (c.method !== method) return undefined;
    const p = c.url.toString().startsWith(API) ? c.url.pathname.replace("/gmail/v1/users/me", "") : c.url.toString();
    const ok = typeof path === "string" ? p === path : path.test(p);
    return ok ? fn(c) : undefined;
  };
}

function rawMessage(id: string, labelIds: string[], threadId = `t-${id}`) {
  return route("GET", `/messages/${id}`, (c) =>
    c.url.searchParams.get("format") === "raw"
      ? Response.json({ id, threadId, labelIds, raw: b64(raw(id)) })
      : Response.json({ id, threadId, labelIds }),
  );
}

beforeEach(() => {
  calls = [];
  routes = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      const call: Call = {
        method: init.method ?? "GET",
        url: new URL(input),
        body:
          typeof init.body === "string" && headers.get("content-type")?.includes("json")
            ? JSON.parse(init.body)
            : init.body,
        auth: headers.get("authorization"),
      };
      calls.push(call);
      for (const r of routes) {
        const res = r(call);
        if (res) return res;
      }
      return Response.json({ error: { message: `no route ${call.method} ${input}` } }, { status: 404 });
    }),
  );
});
// Fake clock: the quota bucket and retry sleeps advance it instead of waiting.
let clock = 0;
let slept: number[] = [];
const realEnv = { ...retryEnv };
beforeEach(() => {
  clock = 1_000_000;
  slept = [];
  retryEnv.now = () => clock;
  retryEnv.sleep = async (ms: number) => {
    slept.push(ms);
    clock += ms;
  };
  retryEnv.random = () => 0.5;
});
afterEach(() => {
  vi.unstubAllGlobals();
  Object.assign(retryEnv, realEnv);
});

const fresh = (): OAuthCredentials => ({
  kind: "oauth",
  accessToken: "at1",
  refreshToken: "rt1",
  expiresAt: Date.now() + 3600_000,
});

function connector(creds = fresh()) {
  const saved: MailCredentials[] = [];
  const c = new GmailConnector(creds, {
    bucket: new UnitBucket(),
    accountId: 1,
    address: "me@gmail.com",
    onCredentials: async (x) => {
      saved.push(x);
    },
  });
  return { c, saved };
}

const opts = { since: new Date("2026-09-01T00:00:00Z"), maxMessages: 100 };

describe("folder mapping", () => {
  it("maps labels to folders", () => {
    expect(folderFromLabels(["INBOX", "UNREAD"])).toBe("inbox");
    expect(folderFromLabels(["SENT"])).toBe("sent");
    expect(folderFromLabels(["SENT", "INBOX"])).toBe("inbox");
    expect(folderFromLabels(["SPAM", "INBOX"])).toBe("spam");
    expect(folderFromLabels(["TRASH", "INBOX"])).toBe("trash");
    expect(folderFromLabels(["DRAFT"])).toBe("drafts");
    expect(folderFromLabels(["Label_1", "IMPORTANT"])).toBe("archive");
  });
});

describe("first sync", () => {
  it("lists after:<since>, pages, records the start historyId", async () => {
    routes.push(
      route("GET", "/profile", () => Response.json({ emailAddress: "me@gmail.com", historyId: "500" })),
      route("GET", "/messages", (c) =>
        c.url.searchParams.get("pageToken") === "p2"
          ? Response.json({ messages: [{ id: "m3" }] })
          : Response.json({ messages: [{ id: "m1" }, { id: "m2" }], nextPageToken: "p2" }),
      ),
      rawMessage("m1", ["INBOX", "UNREAD"]),
      rawMessage("m2", ["SENT", "STARRED"]),
      rawMessage("m3", ["Label_9"]),
    );
    const { c } = connector();

    const r1 = await c.pullChanges({}, { ...opts, maxMessages: 2 });
    const list = calls.find((x) => x.url.pathname.endsWith("/messages"))!;
    expect(list.url.searchParams.get("q")).toBe(`after:${Math.floor(opts.since.getTime() / 1000)}`);
    expect(r1.more).toBe(true);
    const after = Math.floor(opts.since.getTime() / 1000);
    expect(r1.state).toEqual({ pendingHistoryId: "500", backfill: { after, next: "p2", ids: [] } });
    expect(r1.added.map((m) => m.remoteId)).toEqual(["m1", "m2"]);
    expect(r1.added[0]).toMatchObject({
      folder: "inbox",
      providerThreadId: "t-m1",
      labels: ["INBOX", "UNREAD"],
      flags: { seen: false, flagged: false, answered: false },
    });
    expect(r1.added[0].raw.toString()).toBe(raw("m1"));
    expect(r1.added[1]).toMatchObject({ folder: "sent", flags: { seen: true, flagged: true } });

    calls = [];
    const r2 = await c.pullChanges(r1.state, { ...opts, maxMessages: 2 });
    expect(calls.some((x) => x.url.pathname.endsWith("/profile"))).toBe(false); // kept the start id
    expect(r2.added.map((m) => [m.remoteId, m.folder])).toEqual([["m3", "archive"]]);
    expect(r2.more).toBe(false);
    expect(r2.state).toEqual({ historyId: "500", coveredAfter: after });
  });
});

describe("incremental sync", () => {
  it("turns history into added / removed / changed", async () => {
    routes.push(
      route("GET", "/history", (c) => {
        expect(c.url.searchParams.get("startHistoryId")).toBe("500");
        expect(c.url.searchParams.getAll("historyTypes")).toEqual([
          "messageAdded",
          "messageDeleted",
          "labelAdded",
          "labelRemoved",
        ]);
        if (c.url.searchParams.get("pageToken") === "h2") {
          return Response.json({
            historyId: "620",
            history: [{ id: "610", messagesDeleted: [{ message: { id: "gone" } }] }],
          });
        }
        return Response.json({
          historyId: "600",
          nextPageToken: "h2",
          history: [
            { id: "501", messagesAdded: [{ message: { id: "new1" } }] },
            { id: "502", labelsRemoved: [{ message: { id: "old1" }, labelIds: ["UNREAD"] }] },
            { id: "503", labelsAdded: [{ message: { id: "new1" }, labelIds: ["STARRED"] }] },
            { id: "504", labelsAdded: [{ message: { id: "gone" }, labelIds: ["STARRED"] }] },
          ],
        });
      }),
      rawMessage("new1", ["INBOX", "STARRED", "UNREAD"]),
      rawMessage("old1", ["INBOX"]),
    );
    const { c } = connector();
    const r = await c.pullChanges({ historyId: "500" }, opts);
    expect(r.added.map((m) => m.remoteId)).toEqual(["new1"]);
    expect(r.added[0].flags).toEqual({ seen: false, flagged: true, answered: false });
    expect(r.removed).toEqual(["gone"]);
    expect(r.changed).toEqual([
      { remoteId: "old1", seen: true, flagged: false, folder: "inbox", labels: ["INBOX"] },
    ]);
    expect(r.state).toEqual({ historyId: "620", coveredAfter: Math.floor(opts.since.getTime() / 1000) });
    expect(r.more).toBe(false);
    const minimal = calls.find((x) => x.url.pathname.endsWith("/messages/old1"));
    expect(minimal?.url.searchParams.get("format")).toBe("minimal");
  });

  it("archive shows up as a folder change", async () => {
    routes.push(
      route("GET", "/history", () =>
        Response.json({ historyId: "700", history: [{ id: "1", labelsRemoved: [{ message: { id: "a" } }] }] }),
      ),
      rawMessage("a", ["CATEGORY_UPDATES"]),
    );
    const r = await connector().c.pullChanges({ historyId: "600" }, opts);
    expect(r.changed[0]).toMatchObject({ remoteId: "a", folder: "archive", seen: true });
  });

  it("keeps added ids beyond maxMessages for the next call", async () => {
    routes.push(
      route("GET", "/history", () =>
        Response.json({
          historyId: "9",
          history: [{ id: "1", messagesAdded: [{ message: { id: "x1" } }, { message: { id: "x2" } }] }],
        }),
      ),
      rawMessage("x1", ["INBOX"]),
      rawMessage("x2", ["INBOX"]),
    );
    const { c } = connector();
    const r = await c.pullChanges({ historyId: "8" }, { ...opts, maxMessages: 1 });
    expect(r.added.map((m) => m.remoteId)).toEqual(["x1"]);
    expect(r.more).toBe(true);
    expect(r.state).toEqual({ historyId: "9", coveredAfter: Math.floor(opts.since.getTime() / 1000), pendingAdds: ["x2"] });
  });

  it("404 (history too old) resets to a full resync", async () => {
    routes.push(route("GET", "/history", () => Response.json({ error: { message: "not found" } }, { status: 404 })));
    const r = await connector().c.pullChanges({ historyId: "1" }, opts);
    expect(r).toEqual({ added: [], changed: [], removed: [], state: {}, more: true });
  });
});

describe("tokens", () => {
  it("refreshes an expired token before calling and persists it", async () => {
    routes.push(
      route("POST", "https://oauth2.googleapis.com/token", () =>
        Response.json({ access_token: "at2", expires_in: 3600 }),
      ),
      route("GET", "/profile", () => Response.json({ emailAddress: "Me@Gmail.com" })),
      route("GET", "/settings/sendAs", () => Response.json({ sendAs: [{ sendAsEmail: "me@gmail.com" }, { sendAsEmail: "alias@me.de" }] })),
    );
    const { c, saved } = connector({ ...fresh(), expiresAt: Date.now() + 30_000 });
    expect(await c.verify()).toEqual({ address: "me@gmail.com", aliases: ["alias@me.de"] });
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ accessToken: "at2", refreshToken: "rt1" });
    expect(calls.find((x) => x.url.pathname.endsWith("/profile"))?.auth).toBe("Bearer at2");
  });

  it("refreshes once on 401 and retries", async () => {
    let n = 0;
    routes.push(
      route("POST", "https://oauth2.googleapis.com/token", () =>
        Response.json({ access_token: "at2", refresh_token: "rt2", expires_in: 3600 }),
      ),
      route("GET", "/profile", (c) =>
        c.auth === "Bearer at1" ? (n++, Response.json({}, { status: 401 })) : Response.json({ emailAddress: "a@b.c" }),
      ),
    );
    const { c, saved } = connector();
    expect((await c.verify()).address).toBe("a@b.c");
    expect(n).toBe(1);
    expect(saved[0]).toMatchObject({ accessToken: "at2", refreshToken: "rt2" });
  });

  it("verify: Gmail API not enabled is a setup error, not a reconnect", async () => {
    routes.push(
      route("GET", "/profile", () =>
        Response.json({ error: { message: "Gmail API has not been used in project" } }, { status: 403 }),
      ),
    );
    const err = await connector().c.verify().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MailConnectError);
    expect((err as MailConnectError).code).toBe("setup");
    expect((err as MailConnectError).hint).toMatch(/Enable the Gmail API/);
    expect((err as MailConnectError).hint).toMatch(/no reconnect needed/);
  });
});

describe("actions", () => {
  it("send posts base64url raw with threadId", async () => {
    routes.push(route("POST", "/messages/send", () => Response.json({ id: "sent1", threadId: "t9" })));
    const mime = Buffer.from("Subject: ü?>>\r\n\r\nhi");
    const r = await connector().c.send(mime, { from: "me@gmail.com", recipients: ["x@y.z"], providerThreadId: "t9" });
    expect(r).toEqual({ remoteId: "sent1" });
    expect(calls[0].body).toEqual({ raw: mime.toString("base64url"), threadId: "t9" });
    expect(String((calls[0].body as { raw: string }).raw)).not.toMatch(/[+/=]/);
  });

  it("setFlags uses batchModify", async () => {
    routes.push(route("POST", "/messages/batchModify", () => new Response(null, { status: 204 })));
    await connector().c.setFlags(["a", "b"], { seen: true, flagged: true });
    expect(calls[0].body).toEqual({ ids: ["a", "b"], addLabelIds: ["STARRED"], removeLabelIds: ["UNREAD"] });
  });

  it("move maps folders to label changes; trash uses messages.trash", async () => {
    routes.push(
      route("POST", "/messages/batchModify", () => new Response(null, { status: 204 })),
      route("POST", /^\/messages\/[^/]+\/trash$/, () => Response.json({})),
    );
    const { c } = connector();
    await c.move(["a"], "archive");
    await c.move(["a"], "spam");
    await c.move(["a"], "inbox");
    await c.move(["a", "b"], "trash");
    expect(calls.slice(0, 3).map((x) => x.body)).toEqual([
      { ids: ["a"], addLabelIds: [], removeLabelIds: ["INBOX", "SPAM", "TRASH"] },
      { ids: ["a"], addLabelIds: ["SPAM"], removeLabelIds: ["INBOX"] },
      { ids: ["a"], addLabelIds: ["INBOX"], removeLabelIds: ["SPAM", "TRASH"] },
    ]);
    expect(calls.slice(3).map((x) => x.url.pathname.split("/").slice(-2).join("/")).sort()).toEqual(["a/trash", "b/trash"]);
  });

  it("saveDraft creates, updates with PUT, falls back to create on 404; deleteDraft", async () => {
    routes.push(
      route("POST", "/drafts", () => Response.json({ id: "d-new" })),
      route("PUT", "/drafts/d1", () => Response.json({ id: "d1" })),
      route("DELETE", "/drafts/d1", () => new Response(null, { status: 204 })),
    );
    const { c } = connector();
    const mime = Buffer.from("Subject: x\r\n\r\ny");
    expect(await c.saveDraft(mime)).toEqual({ draftId: "d-new" });
    expect(calls[0].body).toEqual({ message: { raw: mime.toString("base64url") } });
    expect(await c.saveDraft(mime, "d1")).toEqual({ draftId: "d1" });
    expect(await c.saveDraft(mime, "missing")).toEqual({ draftId: "d-new" });
    await c.deleteDraft("d1");
    await c.deleteDraft("missing"); // 404 ignored
  });

  it("listFolders maps system and user labels", async () => {
    routes.push(
      route("GET", "/labels", () =>
        Response.json({
          labels: [
            { id: "INBOX", name: "INBOX", type: "system" },
            { id: "UNREAD", name: "UNREAD", type: "system" },
            { id: "SPAM", name: "SPAM", type: "system" },
            { id: "Label_1", name: "Receipts", type: "user" },
          ],
        }),
      ),
    );
    expect(await connector().c.listFolders()).toEqual([
      { path: "INBOX", folder: "inbox", name: "INBOX" },
      { path: "SPAM", folder: "spam", name: "SPAM" },
      { path: "Label_1", folder: "other", name: "Receipts" },
      { path: "ARCHIVE", folder: "archive", name: "Archive" },
    ]);
  });

  it("fetchRaw decodes base64url", async () => {
    routes.push(rawMessage("m1", ["INBOX"]));
    expect((await connector().c.fetchRaw("m1")).toString()).toBe(raw("m1"));
  });
});

// ------------------------------------------------------------ rate limits (quota)

/** The exact 403 the user's first import got. */
const QUOTA_403 = () =>
  Response.json(
    {
      error: {
        code: 403,
        message:
          "Quota exceeded for quota metric 'Total Query Cost' and limit 'Units per minute per user' of service 'gmail.googleapis.com' for consumer 'project_number:1'.",
        errors: [{ message: "Quota exceeded", domain: "usageLimits", reason: "rateLimitExceeded" }],
        status: "PERMISSION_DENIED",
      },
    },
    { status: 403 },
  );

const gErr = (status: number, reason: string, message = reason) =>
  Response.json({ error: { code: status, message, errors: [{ reason, message }] } }, { status });

async function profileError(make: () => Response) {
  routes.push(route("GET", "/profile", make));
  return (await connector().c.verify().catch((e: unknown) => e)) as MailConnectError & { retryAfterMs?: number | null };
}

describe("error classification", () => {
  it("403 'Quota exceeded … Units per minute per user' is a rate limit, not an auth error", async () => {
    const err = await profileError(QUOTA_403);
    expect(err.code).toBe("quota");
    expect(err.hint).toBe(GMAIL_HINTS.quota);
    expect(err.hint).not.toMatch(/Reconnect/);
    expect(calls).toHaveLength(3); // retried inside the request first
  });

  it("403 userRateLimitExceeded and 429 are rate limits; Retry-After is kept", async () => {
    expect((await profileError(() => gErr(403, "userRateLimitExceeded"))).code).toBe("quota");
    calls = [];
    routes = [];
    const err = await profileError(
      () => new Response(JSON.stringify({ error: { code: 429, message: "Too many" } }), { status: 429, headers: { "Retry-After": "120" } }),
    );
    expect(err.code).toBe("quota");
    expect(err.retryAfterMs).toBe(120_000);
    expect(calls).toHaveLength(1); // Retry-After longer than 30 s: handed to the engine, no inline wait
  });

  it("only 401 / insufficient scopes are reconnects; API disabled and admin policy are setup errors", async () => {
    let n = 0;
    routes.push(route("POST", "https://oauth2.googleapis.com/token", () => Response.json({ access_token: "at2", expires_in: 3600 })));
    const e401 = await profileError(() => (n++, Response.json({ error: { message: "Invalid Credentials" } }, { status: 401 })));
    expect(e401.code).toBe("auth");
    expect(e401.hint).toBe(GMAIL_HINTS.revoked);
    expect(n).toBe(2); // refreshed once in between

    const cases: [Response, string, string][] = [
      [gErr(403, "insufficientPermissions", "Request had insufficient authentication scopes."), "auth", GMAIL_HINTS.scopes],
      [gErr(403, "accessNotConfigured", "Gmail API has not been used in project 1 before or it is disabled."), "setup", GMAIL_HINTS.apiDisabled],
      [gErr(403, "domainPolicy"), "setup", GMAIL_HINTS.policy],
      [gErr(403, "forbidden", "Delegation denied"), "unknown", "The Gmail API rejected the request"],
      [gErr(500, "backendError"), "network", "Gmail is temporarily unavailable; sync retries on its own"],
    ];
    for (const [res, code, hint] of cases) {
      calls = [];
      routes = [];
      const e = await profileError(() => res.clone());
      expect([e.code, e.hint]).toEqual([code, hint]);
    }
  });

  it("dailyLimitExceeded waits an hour", async () => {
    const e = await profileError(() => gErr(403, "dailyLimitExceeded"));
    expect(e.code).toBe("quota");
    expect(e.retryAfterMs).toBe(3600_000);
  });
});

describe("retries inside one request", () => {
  it("backs off exponentially with jitter on a 403 rate limit, then succeeds", async () => {
    let n = 0;
    routes.push(route("GET", "/profile", () => (++n < 3 ? QUOTA_403() : Response.json({ emailAddress: "a@b.c" }))));
    expect((await connector().c.verify()).address).toBe("a@b.c");
    expect(n).toBe(3);
    // random 0.5 → 75 % of 2 s, then of 4 s
    expect(slept).toEqual([1500, 3000]);
  });
});

describe("gentle, resumable first import", () => {
  const ids = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `m${from + i}`);
  const after = Math.floor(opts.since.getTime() / 1000);

  it("a rate limit mid-page keeps what was fetched and resumes at the exact message", async () => {
    let throttle = true;
    let lists = 0;
    routes.push(
      route("GET", "/profile", () => Response.json({ historyId: "900" })),
      route("GET", "/messages", (c) => {
        lists++;
        expect(c.url.searchParams.get("q")).toBe(`after:${after}`); // pinned for the whole walk
        return c.url.searchParams.get("pageToken") === "p2"
          ? Response.json({ messages: [{ id: "m26" }] })
          : Response.json({ messages: ids(1, 25).map((id) => ({ id })), nextPageToken: "p2" });
      }),
      route("GET", /^\/messages\/m\d+$/, (c) => {
        const id = c.url.pathname.split("/").pop()!;
        if (id === "m15" && throttle) return QUOTA_403();
        return Response.json({ id, labelIds: ["INBOX"], raw: b64(raw(id)) });
      }),
    );
    const { c } = connector();

    const r1 = await c.pullChanges({}, opts);
    // Batches of 10: m1–m10 done; the batch with m15 is retried later.
    expect(r1.added.map((m) => m.remoteId)).toEqual(ids(1, 10));
    expect(r1.throttled?.message).toMatch(/Quota exceeded/);
    expect(r1.more).toBe(true);
    expect(r1.state).toEqual({ pendingHistoryId: "900", backfill: { after, next: "p2", ids: ids(11, 25) } });

    // Next tick, an hour later (since moved on): same query, no re-list, starts at m11.
    throttle = false;
    calls = [];
    const r2 = await c.pullChanges(r1.state, { ...opts, since: new Date(opts.since.getTime() + 3600_000) });
    expect(lists).toBe(1);
    expect(calls.some((x) => x.url.pathname.endsWith("/profile"))).toBe(false);
    expect(r2.added.map((m) => m.remoteId)).toEqual(ids(11, 25));
    expect(r2.throttled).toBeUndefined();
    expect(r2.state).toEqual({ pendingHistoryId: "900", backfill: { after, next: "p2", ids: [] } });

    const r3 = await c.pullChanges(r2.state, opts);
    expect(r3.added.map((m) => m.remoteId)).toEqual(["m26"]);
    expect(r3.more).toBe(false);
    expect(r3.state).toEqual({ historyId: "900", coveredAfter: after }); // incremental from now on
  });

  it("one list page per call, at most 100 ids, newest first as Gmail returns them", async () => {
    routes.push(
      route("GET", "/profile", () => Response.json({ historyId: "1" })),
      route("GET", "/messages", () => Response.json({ messages: ids(1, 100).map((id) => ({ id })), nextPageToken: "n" })),
      route("GET", /^\/messages\/m\d+$/, (c) => {
        const id = c.url.pathname.split("/").pop()!;
        return Response.json({ id, labelIds: ["INBOX"], raw: b64(raw(id)) });
      }),
    );
    const r = await connector().c.pullChanges({}, { ...opts, maxMessages: 200 });
    const list = calls.filter((x) => x.url.pathname.endsWith("/messages"));
    expect(list).toHaveLength(1);
    expect(list[0].url.searchParams.get("maxResults")).toBe("100");
    expect(r.added[0].remoteId).toBe("m1");
    expect(r.state).toMatchObject({ backfill: { next: "n", ids: [] } });
  });

  it("stays under Gmail's per-user quota: ≤100 units/s after a 200-unit burst", async () => {
    routes.push(
      route("GET", "/profile", () => Response.json({ historyId: "1" })),
      route("GET", "/messages", () => Response.json({ messages: ids(1, 100).map((id) => ({ id })) })),
      route("GET", /^\/messages\/m\d+$/, (c) => {
        const id = c.url.pathname.split("/").pop()!;
        return Response.json({ id, labelIds: ["INBOX"], raw: b64(raw(id)) });
      }),
    );
    const start = clock;
    await connector().c.pullChanges({}, opts);
    // profile 1 + list 5 + 100 × get 5 = 506 units: 200 burst, 306 at 100/s ≈ 3.06 s.
    expect(clock - start).toBeGreaterThanOrEqual(3000);
    expect(clock - start).toBeLessThan(4000);
  });
});

describe("incremental under rate limits", () => {
  it("keeps unfetched adds and label changes for the next call", async () => {
    routes.push(
      route("GET", "/history", () =>
        Response.json({
          historyId: "50",
          history: [
            { id: "1", messagesAdded: [{ message: { id: "a1" } }, { message: { id: "a2" } }] },
            { id: "2", labelsAdded: [{ message: { id: "c1" } }] },
          ],
        }),
      ),
      route("GET", /^\/messages\/(a1|a2|c1)$/, () => QUOTA_403()),
    );
    const r = await connector().c.pullChanges({ historyId: "40", coveredAfter: 1 }, opts);
    expect(r.added).toEqual([]);
    expect(r.throttled).toBeDefined();
    expect(r.more).toBe(true);
    expect(r.state).toEqual({ historyId: "50", coveredAfter: 1, pendingAdds: ["a1", "a2"], pendingChanges: ["c1"] });
  });
});

describe("older mail on demand", () => {
  it("raising the window imports the missing range after the incremental pass", async () => {
    const covered = Math.floor(opts.since.getTime() / 1000);
    const older = new Date(opts.since.getTime() - 180 * 86_400_000);
    routes.push(
      route("GET", "/history", () => Response.json({ historyId: "60" })),
      route("GET", "/messages", (c) => {
        expect(c.url.searchParams.get("q")).toBe(`after:${Math.floor(older.getTime() / 1000)} before:${covered}`);
        return Response.json({ messages: [{ id: "old1" }] });
      }),
      rawMessage("old1", ["INBOX"]),
    );
    const r = await connector().c.pullChanges({ historyId: "59", coveredAfter: covered }, { ...opts, since: older });
    expect(r.added.map((m) => m.remoteId)).toEqual(["old1"]);
    expect(r.state).toEqual({ historyId: "60", coveredAfter: Math.floor(older.getTime() / 1000) });
    expect(r.more).toBe(false);
  });

  it("an unchanged window does not list anything", async () => {
    routes.push(route("GET", "/history", () => Response.json({ historyId: "60" })));
    await connector().c.pullChanges({ historyId: "59", coveredAfter: Math.floor(opts.since.getTime() / 1000) }, opts);
    expect(calls.map((x) => x.url.pathname.split("/").pop())).toEqual(["history"]);
  });
});
