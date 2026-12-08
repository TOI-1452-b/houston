// Apple iCloud (and any CalDAV server) connector, two-way (VITA-122).
// Discovery: /.well-known/caldav → current-user-principal → calendar-home-set.
// Sync: sync-collection (RFC 6578) where supported, else ctag + etag diff.
// Writes: PUT / DELETE with If-Match; a 412 conflict refetches the etag and retries once.
import { XMLParser } from "fast-xml-parser";
import { buildIcs, parseIcs, toIanaZone } from "../ics";
import {
  CursorExpiredError,
  EtagConflictError,
  ReconnectError,
  type CalDavCredentials,
  type CalendarConnector,
  type ConnectorContext,
  type EventInput,
  type FetchFn,
  type PullResult,
  type RemoteCalendar,
  type RemoteEvent,
  type WriteResult,
} from "./types";

export const APP_PASSWORD_HINT =
  "Use an app-specific password: account.apple.com → Sign-In and Security → App-Specific Passwords. Your normal Apple ID password does not work here.";

export const ICLOUD_CALDAV_URL = "https://caldav.icloud.com";

/** How far back the ctag/etag fallback looks (calendar-query time-range). */
const FALLBACK_LOOKBACK_DAYS = 180;
const MULTIGET_BATCH = 50;
const MAX_REDIRECTS = 5;
const MAX_SYNC_PAGES = 50;

/** Cursor stored by the engine (JSON). */
export type CalDavCursor = { syncToken?: string; ctag?: string; etags?: Record<string, string> };

/* ---------- XML helpers ---------- */

type XNode = Record<string, unknown>;

const parser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  htmlEntities: true,
  trimValues: true,
});

function isNode(v: unknown): v is XNode {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function arr(v: unknown): unknown[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

function child(v: unknown, name: string): unknown {
  return isNode(v) ? v[name] : undefined;
}

function text(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return text(v[0]);
  if (isNode(v)) {
    const t = v["#text"];
    if (t !== undefined) return text(t);
    return "";
  }
  return null;
}

function statusCode(s: string | null): number | null {
  if (!s) return null;
  const m = /\s(\d{3})(\s|$)/.exec(s) ?? /(\d{3})/.exec(s);
  return m ? Number(m[1]) : null;
}

function xmlEscape(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Canonical path: each segment decoded and re-encoded, so "@" vs "%40" never produce two ids. */
export function canonicalPath(href: string, base: string): string {
  const u = new URL(href, base);
  return u.pathname
    .split("/")
    .map((seg) => {
      try {
        return encodeURIComponent(decodeURIComponent(seg));
      } catch {
        return seg;
      }
    })
    .join("/");
}

type MsResponse = {
  /** Href as canonical path. */
  path: string;
  /** Href resolved to an absolute URL. */
  url: string;
  /** Top-level <status> of the response (sync-collection deletions, 507 truncation). */
  status: number | null;
  /** Props from 200 propstats. */
  props: XNode;
};

type Multistatus = { responses: MsResponse[]; syncToken: string | null };

function parseMultistatus(xml: string, baseUrl: string): Multistatus {
  const doc = parser.parse(xml) as XNode;
  const ms = doc["multistatus"];
  const responses: MsResponse[] = [];
  for (const r of arr(child(ms, "response"))) {
    const href = text(arr(child(r, "href"))[0]);
    if (!href) continue;
    const props: XNode = {};
    for (const ps of arr(child(r, "propstat"))) {
      const code = statusCode(text(child(ps, "status")));
      if (code !== null && (code < 200 || code >= 300)) continue;
      const p = child(ps, "prop");
      if (isNode(p)) Object.assign(props, p);
    }
    responses.push({
      path: canonicalPath(href, baseUrl),
      url: new URL(href, baseUrl).href,
      status: statusCode(text(child(r, "status"))),
      props,
    });
  }
  return { responses, syncToken: text(child(ms, "sync-token")) || null };
}

function hrefOf(prop: unknown): string | null {
  return text(arr(child(prop, "href"))[0]) || null;
}

/** "#FF2968FF" → "#FF2968". */
export function trimColor(c: string | null | undefined): string | null {
  if (!c) return null;
  const m = /^#?([0-9a-f]{6})/i.exec(c.trim());
  return m ? `#${m[1].toUpperCase()}` : null;
}

const NS = 'xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav" xmlns:CS="http://calendarserver.org/ns/" xmlns:A="http://apple.com/ns/ical/"';
const XML_HEAD = '<?xml version="1.0" encoding="utf-8"?>';

const propfindBody = (props: string) => `${XML_HEAD}<D:propfind ${NS}><D:prop>${props}</D:prop></D:propfind>`;

const multigetBody = (hrefs: string[]) =>
  `${XML_HEAD}<C:calendar-multiget ${NS}><D:prop><D:getetag/><C:calendar-data/></D:prop>${hrefs
    .map((h) => `<D:href>${xmlEscape(h)}</D:href>`)
    .join("")}</C:calendar-multiget>`;

const syncBody = (token: string) =>
  `${XML_HEAD}<D:sync-collection ${NS}><D:sync-token>${xmlEscape(token)}</D:sync-token><D:sync-level>1</D:sync-level><D:prop><D:getetag/></D:prop></D:sync-collection>`;

const pad = (n: number) => String(n).padStart(2, "0");
const utcStamp = (d: Date) =>
  `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;

const calendarQueryBody = (from: Date) =>
  `${XML_HEAD}<C:calendar-query ${NS}><D:prop><D:getetag/></D:prop><C:filter><C:comp-filter name="VCALENDAR"><C:comp-filter name="VEVENT"><C:time-range start="${utcStamp(
    from,
  )}"/></C:comp-filter></C:comp-filter></C:filter></C:calendar-query>`;

/* ---------- Event mapping ---------- */

/** Splice the existing resource's exception VEVENTs and VTIMEZONEs into a freshly built master, so a PUT keeps them. */
function keepOverrides(newIcs: string, existingIcs: string | null): string {
  if (!existingIcs) return newIcs;
  const src = existingIcs.replace(/\r?\n/g, "\r\n");
  const blocks: string[] = [];
  for (const m of src.matchAll(/BEGIN:VEVENT\r\n[\s\S]*?END:VEVENT\r\n?/g)) {
    if (/\r\nRECURRENCE-ID[;:]/.test(m[0])) blocks.push(m[0].endsWith("\r\n") ? m[0] : m[0] + "\r\n");
  }
  if (!blocks.length) return newIcs;
  for (const m of src.matchAll(/BEGIN:VTIMEZONE\r\n[\s\S]*?END:VTIMEZONE\r\n?/g)) {
    blocks.unshift(m[0].endsWith("\r\n") ? m[0] : m[0] + "\r\n");
  }
  return newIcs.replace(/END:VCALENDAR\r\n$/, blocks.join("") + "END:VCALENDAR\r\n");
}

function uidOf(ics: string | null): string | null {
  if (!ics) return null;
  const m = /(?:^|\n)UID:([^\r\n]+)/.exec(ics);
  return m ? m[1].trim() : null;
}

/* ---------- Connector ---------- */

type Resource = { path: string; etag: string | null; ics: string };

export function icloudConnector(creds: CalDavCredentials, ctx: ConnectorContext = {}): CalendarConnector {
  const f: FetchFn = ctx.fetch ?? fetch;
  const server = (creds.serverUrl || ICLOUD_CALDAV_URL).replace(/\/+$/, "");
  const auth = "Basic " + Buffer.from(`${creds.username}:${creds.password}`, "utf8").toString("base64");
  let homeUrl: string | null = null;

  type Req = { headers?: Record<string, string>; body?: string; depth?: "0" | "1" };

  /** Request with Basic auth; follows redirects manually so the Authorization header survives host changes. */
  async function request(method: string, url: string, opts: Req = {}): Promise<{ res: Response; url: string }> {
    let current = url;
    for (let i = 0; i <= MAX_REDIRECTS; i++) {
      const headers: Record<string, string> = { Authorization: auth, ...opts.headers };
      if (opts.depth !== undefined) headers.Depth = opts.depth;
      if (opts.body !== undefined && !headers["Content-Type"]) headers["Content-Type"] = "application/xml; charset=utf-8";
      const res = await f(current, { method, headers, body: opts.body, redirect: "manual" });
      if (res.status === 401) throw new ReconnectError(APP_PASSWORD_HINT);
      const loc = res.headers.get("location");
      if ([301, 302, 303, 307, 308].includes(res.status) && loc) {
        current = new URL(loc, current).href;
        continue;
      }
      return { res, url: current };
    }
    throw new Error(`CalDAV ${method} ${new URL(url).pathname}: too many redirects`);
  }

  function fail(method: string, url: string, status: number): never {
    throw new Error(`CalDAV ${method} ${new URL(url).pathname} failed with HTTP ${status}`);
  }

  async function multistatus(method: "PROPFIND" | "REPORT", url: string, body: string, depth: "0" | "1"): Promise<Multistatus> {
    const { res, url: finalUrl } = await request(method, url, { body, depth });
    if (res.status !== 207) fail(method, url, res.status);
    return parseMultistatus(await res.text(), finalUrl);
  }

  /** Absolute URL for a canonical path on the same host as the calendar. */
  const abs = (path: string, base: string) => new URL(path, base).href;

  async function discover(): Promise<string> {
    if (homeUrl) return homeUrl;
    let principal: string | null = null;
    let principalBase = server;
    for (const start of [`${server}/.well-known/caldav`, `${server}/`]) {
      const { res, url } = await request("PROPFIND", start, { body: propfindBody("<D:current-user-principal/>"), depth: "0" });
      if (res.status !== 207) continue;
      const ms = parseMultistatus(await res.text(), url);
      for (const r of ms.responses) {
        const h = hrefOf(r.props["current-user-principal"]);
        if (h) {
          principal = new URL(h, url).href;
          principalBase = url;
          break;
        }
      }
      if (principal) break;
    }
    if (!principal) throw new Error(`CalDAV discovery failed on ${new URL(server).host}: no current-user-principal`);

    const { res, url } = await request("PROPFIND", new URL(principal, principalBase).href, {
      body: propfindBody("<C:calendar-home-set/>"),
      depth: "0",
    });
    if (res.status !== 207) fail("PROPFIND", principal, res.status);
    const ms = parseMultistatus(await res.text(), url);
    for (const r of ms.responses) {
      const h = hrefOf(r.props["calendar-home-set"]);
      if (h) {
        const u = new URL(h, url).href;
        homeUrl = u.endsWith("/") ? u : u + "/";
        return homeUrl;
      }
    }
    throw new Error(`CalDAV discovery failed on ${new URL(server).host}: no calendar-home-set`);
  }

  async function listCalendars(): Promise<RemoteCalendar[]> {
    const home = await discover();
    const ms = await multistatus(
      "PROPFIND",
      home,
      propfindBody(
        "<D:displayname/><D:resourcetype/><A:calendar-color/><CS:getctag/><D:sync-token/><C:supported-calendar-component-set/><D:current-user-privilege-set/><C:calendar-timezone/>",
      ),
      "1",
    );
    const out: RemoteCalendar[] = [];
    for (const r of ms.responses) {
      const rt = r.props["resourcetype"];
      if (!isNode(rt) || !("calendar" in rt)) continue;
      const compSet = r.props["supported-calendar-component-set"];
      if (isNode(compSet)) {
        const comps = arr(compSet["comp"]).map((c) => (isNode(c) ? String(c["@_name"] ?? "").toUpperCase() : ""));
        if (comps.length && !comps.includes("VEVENT")) continue;
      }
      let canWrite = true;
      const privSet = r.props["current-user-privilege-set"];
      if (isNode(privSet)) {
        const privs = new Set<string>();
        for (const p of arr(privSet["privilege"])) if (isNode(p)) for (const k of Object.keys(p)) privs.add(k);
        if (privs.size) canWrite = ["write", "write-content", "all"].some((k) => privs.has(k));
      }
      const tzText = text(r.props["calendar-timezone"]);
      const tzid = tzText ? /TZID:([^\r\n]+)/.exec(tzText)?.[1]?.trim() : null;
      const url = r.url.endsWith("/") ? r.url : r.url + "/";
      out.push({
        remoteId: url,
        name: text(r.props["displayname"]) || "Calendar",
        color: trimColor(text(r.props["calendar-color"])),
        canWrite,
        timeZone: toIanaZone(tzid),
      });
    }
    return out;
  }

  function toEvents(resources: Resource[]): RemoteEvent[] {
    const out: RemoteEvent[] = [];
    for (const r of resources) {
      let parsed;
      try {
        parsed = parseIcs(r.ics, { ownEmails: [creds.username] });
      } catch {
        continue; // one broken resource must not stop the sync
      }
      for (const ev of parsed.events) {
        const isException = !!ev.recurrenceId;
        out.push({
          ...ev,
          remoteId: isException ? `${r.path}#${ev.recurrenceId!.toISOString()}` : r.path,
          masterRemoteId: isException ? r.path : null,
          etag: r.etag,
        });
      }
    }
    return out;
  }

  async function multiget(calUrl: string, paths: string[]): Promise<{ resources: Resource[]; missing: string[] }> {
    const resources: Resource[] = [];
    const missing: string[] = [];
    for (let i = 0; i < paths.length; i += MULTIGET_BATCH) {
      const batch = paths.slice(i, i + MULTIGET_BATCH);
      const ms = await multistatus("REPORT", calUrl, multigetBody(batch), "1");
      for (const r of ms.responses) {
        const ics = text(r.props["calendar-data"]);
        if (r.status === 404 || !ics) {
          if (r.status === 404) missing.push(r.path);
          continue;
        }
        resources.push({ path: r.path, etag: text(r.props["getetag"]) || null, ics });
      }
    }
    return { resources, missing };
  }

  async function syncCollection(calUrl: string, token: string): Promise<{ changed: string[]; deleted: string[]; token: string }> {
    const calPath = canonicalPath(calUrl, calUrl);
    const state = new Map<string, "changed" | "deleted">();
    let current = token;
    for (let page = 0; page < MAX_SYNC_PAGES; page++) {
      const { res, url } = await request("REPORT", calUrl, { body: syncBody(current), depth: "0" });
      if (res.status !== 207) {
        const body = await res.text().catch(() => "");
        if ([403, 409].includes(res.status) && /valid-sync-token/i.test(body)) throw new CursorExpiredError();
        if (current && [400, 403, 409, 410, 412].includes(res.status)) throw new CursorExpiredError();
        fail("REPORT", calUrl, res.status);
      }
      const ms = parseMultistatus(await res.text(), url);
      let truncated = false;
      for (const r of ms.responses) {
        if (r.path === calPath || r.path + "/" === calPath) {
          if (r.status === 507) truncated = true;
          continue;
        }
        state.set(r.path, r.status === 404 ? "deleted" : "changed");
      }
      if (ms.syncToken) current = ms.syncToken;
      if (!truncated || !ms.syncToken) break;
    }
    const changed: string[] = [];
    const deleted: string[] = [];
    for (const [p, s] of state) (s === "deleted" ? deleted : changed).push(p);
    return { changed, deleted, token: current };
  }

  async function pullChanges(calUrl: string, cursorJson: string | null): Promise<PullResult> {
    let cursor: CalDavCursor | null = null;
    if (cursorJson) {
      try {
        cursor = JSON.parse(cursorJson) as CalDavCursor;
      } catch {
        throw new CursorExpiredError("Unreadable CalDAV cursor");
      }
    }
    const full = !cursor;

    // Sync-token path (cursor already says the server supports it).
    let ctag: string | null = null;
    let useSync = !!cursor?.syncToken;
    if (!useSync) {
      const ms = await multistatus("PROPFIND", calUrl, propfindBody("<CS:getctag/><D:sync-token/>"), "0");
      const p = ms.responses[0]?.props ?? {};
      ctag = text(p["getctag"]) || null;
      useSync = !cursor && !!text(p["sync-token"]);
    }

    if (useSync) {
      const s = await syncCollection(calUrl, cursor?.syncToken ?? "");
      const got = s.changed.length ? await multiget(calUrl, s.changed) : { resources: [], missing: [] };
      return {
        changed: toEvents(got.resources),
        deleted: [...s.deleted, ...got.missing],
        cursor: JSON.stringify({ syncToken: s.token } satisfies CalDavCursor),
        full,
      };
    }

    // Fallback: ctag + etag diff.
    if (cursor && ctag && cursor.ctag === ctag) {
      return { changed: [], deleted: [], cursor: cursorJson, full: false };
    }
    const from = new Date(Date.now() - FALLBACK_LOOKBACK_DAYS * 86400000);
    const ms = await multistatus("REPORT", calUrl, calendarQueryBody(from), "1");
    const calPath = canonicalPath(calUrl, calUrl);
    const etags: Record<string, string> = {};
    for (const r of ms.responses) {
      if (r.path === calPath || r.status === 404) continue;
      etags[r.path] = text(r.props["getetag"]) ?? "";
    }
    const old = cursor?.etags ?? {};
    const changedPaths = Object.keys(etags).filter((p) => full || old[p] !== etags[p]);
    const got = changedPaths.length ? await multiget(calUrl, changedPaths) : { resources: [], missing: [] };
    for (const m of got.missing) delete etags[m];
    for (const r of got.resources) if (r.etag) etags[r.path] = r.etag;
    const deleted = full ? [] : [...Object.keys(old).filter((p) => !(p in etags)), ...got.missing];
    return {
      changed: toEvents(got.resources),
      deleted: [...new Set(deleted)],
      cursor: JSON.stringify({ ctag: ctag ?? undefined, etags } satisfies CalDavCursor),
      full,
    };
  }

  /** PROPFIND getetag for one resource (when a PUT response carries no ETag header). */
  async function fetchEtag(url: string): Promise<string | null> {
    const { res, url: finalUrl } = await request("PROPFIND", url, { body: propfindBody("<D:getetag/>"), depth: "0" });
    if (res.status === 404) return null;
    if (res.status !== 207) fail("PROPFIND", url, res.status);
    const ms = parseMultistatus(await res.text(), finalUrl);
    return text(ms.responses[0]?.props["getetag"]) || null;
  }

  /** GET the current resource: etag + body (null when gone). */
  async function getResource(url: string): Promise<{ etag: string | null; ics: string } | null> {
    const { res } = await request("GET", url);
    if (res.status === 404) return null;
    if (!res.ok) fail("GET", url, res.status);
    const ics = await res.text();
    return { etag: res.headers.get("etag") ?? (await fetchEtag(url)), ics };
  }

  async function put(url: string, ics: string, cond: Record<string, string>) {
    return (await request("PUT", url, { body: ics, headers: { "Content-Type": "text/calendar; charset=utf-8", ...cond } })).res;
  }

  async function create(calUrl: string, ev: EventInput): Promise<WriteResult> {
    const uid = ev.icalUid ?? crypto.randomUUID();
    const base = calUrl.endsWith("/") ? calUrl : calUrl + "/";
    const url = new URL(encodeURIComponent(uid) + ".ics", base).href;
    const res = await put(url, buildIcs({ ...ev, uid }), { "If-None-Match": "*" });
    if (res.status === 412) throw new EtagConflictError("An event with this UID already exists in the calendar");
    if (!res.ok) fail("PUT", url, res.status);
    const etag = res.headers.get("etag") ?? (await fetchEtag(url));
    return { remoteId: canonicalPath(url, url), etag, icalUid: uid };
  }

  function assertNotOccurrence(remoteId: string, action: string) {
    if (remoteId.includes("#")) throw new Error(`${action} a single occurrence of an iCloud series is not supported yet`);
  }

  async function update(calUrl: string, remoteId: string, etag: string | null, ev: EventInput): Promise<WriteResult> {
    assertNotOccurrence(remoteId, "Editing");
    const url = abs(remoteId, calUrl);
    // Read the existing resource when we need its UID, or to keep a series' exception VEVENTs.
    let existing = !ev.icalUid || ev.rrule ? await getResource(url) : null;
    const uid = ev.icalUid ?? uidOf(existing?.ics ?? null) ?? crypto.randomUUID();
    const body = () => keepOverrides(buildIcs({ ...ev, uid }), ev.rrule ? (existing?.ics ?? null) : null);

    let res = await put(url, body(), etag ? { "If-Match": etag } : {});
    if (res.status === 412) {
      existing = await getResource(url);
      if (!existing) throw new EtagConflictError("The event was deleted on the provider");
      res = await put(url, body(), existing.etag ? { "If-Match": existing.etag } : {});
      if (res.status === 412) throw new EtagConflictError();
    }
    if (!res.ok) fail("PUT", url, res.status);
    const newEtag = res.headers.get("etag") ?? (await fetchEtag(url));
    return { remoteId: canonicalPath(url, url), etag: newEtag, icalUid: uid };
  }

  async function del(calUrl: string, remoteId: string, etag: string | null): Promise<void> {
    assertNotOccurrence(remoteId, "Deleting");
    const url = abs(remoteId, calUrl);
    let res = (await request("DELETE", url, { headers: etag ? { "If-Match": etag } : {} })).res;
    if (res.status === 412) {
      const fresh = await fetchEtag(url);
      if (fresh === null) return;
      res = (await request("DELETE", url, { headers: { "If-Match": fresh } })).res;
      if (res.status === 412) throw new EtagConflictError();
    }
    if (res.status === 404 || res.ok) return;
    fail("DELETE", url, res.status);
  }

  return {
    capabilities: { write: true, push: false, nativeMove: false, respond: false, pollSeconds: 300 },
    listCalendars,
    pullChanges,
    create,
    update,
    delete: del,
  };
}

/** Generic CalDAV (any server via creds.serverUrl). */
export const caldavConnector = icloudConnector;
