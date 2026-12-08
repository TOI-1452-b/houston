// Proton Calendar via its "Share with anyone" ICS link. Read-only (no API, no CalDAV).
// Polls every 15 min with ETag / If-Modified-Since; every changed download is a full snapshot.
import { parseIcs } from "../ics";
import type { CalendarConnector, ConnectorContext, IcsCredentials, PullResult } from "./types";

type Cursor = { etag?: string | null; lastModified?: string | null };

const READ_ONLY = "Proton calendars are read-only. Pick a Google, Microsoft or iCloud calendar.";

/** Proton share links use https; tolerate webcal:// links copied from other apps. */
export function normalizeIcsUrl(url: string): string {
  return url.trim().replace(/^webcals?:\/\//i, "https://");
}

export function protonConnector(creds: IcsCredentials, ctx: ConnectorContext = {}): CalendarConnector {
  const f = ctx.fetch ?? fetch;
  const url = normalizeIcsUrl(creds.url);

  return {
    capabilities: { write: false, push: false, nativeMove: false, respond: false, pollSeconds: 900 },

    async listCalendars() {
      const res = await f(url, { headers: { Accept: "text/calendar" } });
      if (!res.ok) throw new Error(icsError(res.status));
      const parsed = parseIcs(await res.text());
      return [{ remoteId: "ics", name: parsed.calendarName ?? "Proton", canWrite: false, timeZone: parsed.timeZone }];
    },

    async pullChanges(_cal, cursorRaw): Promise<PullResult> {
      const cursor: Cursor = cursorRaw ? safeJson(cursorRaw) : {};
      const headers: Record<string, string> = { Accept: "text/calendar" };
      if (cursor.etag) headers["If-None-Match"] = cursor.etag;
      if (cursor.lastModified) headers["If-Modified-Since"] = cursor.lastModified;
      const res = await f(url, { headers });
      if (res.status === 304) return { changed: [], deleted: [], cursor: cursorRaw, full: false };
      if (!res.ok) throw new Error(icsError(res.status));
      const parsed = parseIcs(await res.text());
      const next: Cursor = { etag: res.headers.get("etag"), lastModified: res.headers.get("last-modified") };
      return { changed: parsed.events, deleted: [], cursor: JSON.stringify(next), full: true };
    },

    async create() {
      throw new Error(READ_ONLY);
    },
    async update() {
      throw new Error(READ_ONLY);
    },
    async delete() {
      throw new Error(READ_ONLY);
    },
  };
}

function icsError(status: number) {
  if (status === 404 || status === 410) return "The share link no longer works. It may have been revoked in Proton. Create a new link and reconnect.";
  if (status === 401 || status === 403) return "The share link was refused. Create a new “Full view” link in Proton.";
  return `Could not download the calendar (HTTP ${status}).`;
}

function safeJson(s: string): Cursor {
  try {
    return JSON.parse(s) as Cursor;
  } catch {
    return {};
  }
}
