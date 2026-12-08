// The one interface every calendar provider implements (VITA-119).
// Adding a provider = implementing CalendarConnector + registering it in ./index.ts.
import type { Attendee, EventResponse } from "@/db/schema/calendar";

export type Provider = "google" | "microsoft" | "icloud" | "proton";

export type Capabilities = {
  /** Calendars of this provider can receive writes. */
  write: boolean;
  /** Provider pushes change notifications (webhooks). */
  push: boolean;
  /** Move between two calendars of the same account natively. */
  nativeMove: boolean;
  /** Accept / decline / tentative. */
  respond: boolean;
  /** Polling interval in seconds. */
  pollSeconds: number;
};

export type RemoteCalendar = {
  remoteId: string;
  name: string;
  color?: string | null;
  canWrite: boolean;
  timeZone?: string | null;
  primary?: boolean;
};

/** Provider-neutral event. Times are absolute instants; `timeZone` is the original IANA zone. */
export type RemoteEvent = {
  remoteId: string;
  etag?: string | null;
  icalUid?: string | null;
  title: string;
  start: Date;
  end: Date;
  timeZone?: string | null;
  allDay: boolean;
  /** RRULE value without "RRULE:" prefix. */
  rrule?: string | null;
  /** Cancelled occurrences (original start instants). */
  exdates?: Date[];
  /** Set on an exception instance of a recurring series. */
  masterRemoteId?: string | null;
  recurrenceId?: Date | null;
  status?: "confirmed" | "tentative" | "cancelled";
  location?: string | null;
  videoLink?: string | null;
  attendees?: Attendee[];
  myResponse?: EventResponse | null;
  notes?: string | null;
};

/** What the engine writes. */
export type EventInput = {
  title: string;
  start: Date;
  end: Date;
  timeZone: string;
  allDay: boolean;
  rrule?: string | null;
  exdates?: Date[];
  location?: string | null;
  videoLink?: string | null;
  notes?: string | null;
  attendees?: Attendee[];
  icalUid?: string | null;
  /** Private "Busy" blocker: no attendees, private visibility. */
  private?: boolean;
  /** Notify attendees of the change (moves across providers only after confirmation). */
  notifyAttendees?: boolean;
};

export type PullResult = {
  changed: RemoteEvent[];
  /** remoteIds removed since the cursor. */
  deleted: string[];
  cursor: string | null;
  /** `changed` is the complete set: anything not in it is gone. */
  full: boolean;
};

export type WriteResult = { remoteId: string; etag?: string | null; icalUid?: string | null };

export interface CalendarConnector {
  capabilities: Capabilities;
  listCalendars(): Promise<RemoteCalendar[]>;
  pullChanges(calendarRemoteId: string, cursor: string | null): Promise<PullResult>;
  create(calendarRemoteId: string, ev: EventInput): Promise<WriteResult>;
  update(calendarRemoteId: string, remoteId: string, etag: string | null, ev: EventInput): Promise<WriteResult>;
  delete(calendarRemoteId: string, remoteId: string, etag: string | null): Promise<void>;
  move?(fromCalendarRemoteId: string, toCalendarRemoteId: string, remoteId: string, notify: boolean): Promise<WriteResult>;
  respond?(calendarRemoteId: string, remoteId: string, response: Exclude<EventResponse, "needsAction">): Promise<void>;
  /** Microsoft: create / renew webhook subscriptions. */
  subscribe?(calendarRemoteId: string, notificationUrl: string, clientState: string): Promise<{ id: string; expiresAt: string }>;
  renew?(subscriptionId: string): Promise<{ expiresAt: string }>;
}

/** Token expired or revoked: the account shows "Reconnect", events stay as last known. */
export class ReconnectError extends Error {
  constructor(message = "Access expired or revoked. Reconnect the account.") {
    super(message);
    this.name = "ReconnectError";
  }
}

/** Provider cursor no longer valid (Google 410, Graph 410 / syncStateNotFound, CalDAV invalid sync-token). */
export class CursorExpiredError extends Error {
  constructor(message = "Sync cursor expired") {
    super(message);
    this.name = "CursorExpiredError";
  }
}

/** Write rejected because the remote copy changed (etag mismatch). */
export class EtagConflictError extends Error {
  constructor(message = "The event changed on the provider") {
    super(message);
    this.name = "EtagConflictError";
  }
}

/** Fetch with injectable implementation (tests pass a mock). */
export type FetchFn = typeof fetch;

/** OAuth credentials stored encrypted on the account. */
export type OAuthCredentials = {
  clientId: string;
  clientSecret: string;
  refreshToken?: string;
  accessToken?: string;
  /** epoch ms */
  expiresAt?: number;
  /** CSRF state while the OAuth round-trip is in flight. */
  state?: string;
};

export type CalDavCredentials = { username: string; password: string; serverUrl?: string };
export type IcsCredentials = { url: string };

export type ConnectorContext = {
  fetch?: FetchFn;
  /** Called after an OAuth token refresh so the new tokens get stored (encrypted). */
  saveCredentials?: (c: OAuthCredentials) => Promise<void>;
  /** Base URL of this app for redirect URIs. */
  appUrl?: string;
};
