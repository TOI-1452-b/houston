// Owned by the Calendar module (milestone 8, VITA-119..125).
// One event model for every provider. Credentials are encrypted (src/lib/crypto.ts)
// and never leave the service layer.
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  serial,
  smallint,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const calendarProvider = pgEnum("calendar_provider", ["google", "microsoft", "icloud", "proton"]);

export const calendarAccounts = pgTable("calendar_accounts", {
  id: serial("id").primaryKey(),
  provider: calendarProvider("provider").notNull(),
  label: text("label").notNull(),
  /** Display identity, e.g. the account email. Not a secret. */
  accountName: text("account_name"),
  /** encrypt(JSON) of tokens / app password / ICS link / OAuth client. Never returned by MCP. */
  credentials: text("credentials"),
  /** pending (OAuth not finished) | ok | error | reconnect | disconnected (VITA-153: data kept, no sync) */
  status: text("status").notNull().default("pending"),
  lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
  lastError: text("last_error"),
  /** Set by webhooks / "Sync now" so the worker syncs on its next tick. */
  syncRequestedAt: timestamp("sync_requested_at", { withTimezone: true }),
  /** Microsoft change-notification subscriptions: [{ calendarId, id, expiresAt }]. */
  subscriptions: jsonb("subscriptions").$type<{ calendarId: number; id: string; expiresAt: string }[]>(),
  /** Seeded sample account: no provider behind it, outbox writes complete locally. */
  sample: boolean("sample").notNull().default(false),
  /** Google / Microsoft sign-in this account borrows its tokens from (VITA-153). Null = own credentials. */
  connectionId: integer("connection_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const calendars = pgTable(
  "calendars",
  {
    id: serial("id").primaryKey(),
    accountId: integer("account_id")
      .notNull()
      .references(() => calendarAccounts.id, { onDelete: "cascade" }),
    remoteId: text("remote_id").notNull(),
    name: text("name").notNull(),
    alias: text("alias"),
    color: text("color").notNull().default("#7FA6D9"),
    visible: boolean("visible").notNull().default(true),
    /** The user picked this calendar to sync (connect step "pick calendars"). */
    enabled: boolean("enabled").notNull().default(true),
    canWrite: boolean("can_write").notNull().default(true),
    isDefaultTarget: boolean("is_default_target").notNull().default(false),
    timeZone: text("time_zone"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("calendars_account_remote_uq").on(t.accountId, t.remoteId)],
);

export type Attendee = { email: string; name?: string; response?: EventResponse; organizer?: boolean };
export type EventResponse = "accepted" | "declined" | "tentative" | "needsAction";

export const calendarEvents = pgTable(
  "calendar_events",
  {
    id: serial("id").primaryKey(),
    calendarId: integer("calendar_id")
      .notNull()
      .references(() => calendars.id, { onDelete: "cascade" }),
    /** Provider id (Google event id, Graph id, CalDAV href, ICS UID[+RECURRENCE-ID]). Null until the outbox wrote it. */
    remoteId: text("remote_id"),
    etag: text("etag"),
    icalUid: text("ical_uid"),
    title: text("title").notNull().default(""),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    /** Original IANA time zone of the event (recurrences expand in this zone). */
    timeZone: text("time_zone"),
    allDay: boolean("all_day").notNull().default(false),
    /** RRULE value without the "RRULE:" prefix. Stored once, expanded on read. */
    rrule: text("rrule"),
    /** Cancelled instances of a recurring master, as ISO UTC instants of the original start. */
    exdates: jsonb("exdates").$type<string[]>(),
    /** Exception instance: points at its master and the original start it replaces. */
    masterId: integer("master_id"),
    recurrenceId: timestamp("recurrence_id", { withTimezone: true }),
    /** confirmed | tentative | cancelled */
    status: text("status").notNull().default("confirmed"),
    location: text("location"),
    videoLink: text("video_link"),
    attendees: jsonb("attendees").$type<Attendee[]>(),
    myResponse: text("my_response").$type<EventResponse>(),
    notes: text("notes"),
    /** Event id this "Busy" block mirrors (busy blocker feature). Blockers are never mirrored again. */
    busyBlockerOf: integer("busy_blocker_of"),
    blockerRuleId: integer("blocker_rule_id"),
    /** user | claude_mcp | system | sync */
    createdBy: text("created_by").notNull().default("sync"),
    /** synced | pending | error */
    syncState: text("sync_state").notNull().default("synced"),
    syncError: text("sync_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("calendar_events_range_idx").on(t.startsAt, t.endsAt),
    index("calendar_events_cal_idx").on(t.calendarId),
    index("calendar_events_remote_idx").on(t.calendarId, t.remoteId),
    index("calendar_events_master_idx").on(t.masterId),
    index("calendar_events_blocker_idx").on(t.busyBlockerOf),
  ],
);

/** Provider cursor per calendar: Google sync token, Graph delta link, CalDAV sync-token/ctag, ICS ETag. */
export const calendarSyncState = pgTable("calendar_sync_state", {
  calendarId: integer("calendar_id")
    .primaryKey()
    .references(() => calendars.id, { onDelete: "cascade" }),
  cursor: text("cursor"),
  lastFullSyncAt: timestamp("last_full_sync_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Pending writes to providers. The UI shows the local row at once ("saving…"). */
export const calendarOutbox = pgTable(
  "calendar_outbox",
  {
    id: serial("id").primaryKey(),
    /** create | update | delete | move | respond */
    op: text("op").notNull(),
    eventId: integer("event_id"),
    calendarId: integer("calendar_id").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>(),
    attempts: smallint("attempts").notNull().default(0),
    /** pending | done | failed */
    status: text("status").notNull().default("pending"),
    lastError: text("last_error"),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("calendar_outbox_pending_idx").on(t.status, t.nextAttemptAt)],
);

/** Smart target calendar: "weekdays 09–18 → Work". First match wins, fallback = default calendar. */
export const calendarTargetRules = pgTable("calendar_target_rules", {
  id: serial("id").primaryKey(),
  position: integer("position").notNull().default(0),
  /** ISO weekdays 1 (Mon) .. 7 (Sun). */
  days: jsonb("days").$type<number[]>().notNull(),
  startMinute: integer("start_minute").notNull(),
  endMinute: integer("end_minute").notNull(),
  calendarId: integer("calendar_id")
    .notNull()
    .references(() => calendars.id, { onDelete: "cascade" }),
});

/** Busy blockers (v2): every event in source creates a private "Busy" block in target. */
export const calendarBlockerRules = pgTable("calendar_blocker_rules", {
  id: serial("id").primaryKey(),
  sourceCalendarId: integer("source_calendar_id")
    .notNull()
    .references(() => calendars.id, { onDelete: "cascade" }),
  targetCalendarId: integer("target_calendar_id")
    .notNull()
    .references(() => calendars.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(true),
  workHoursOnly: boolean("work_hours_only").notNull().default(false),
  skipAllDay: boolean("skip_all_day").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
