// Owned by the Reminders module (milestone 11): reminders, their delivery log and the
// shared outbound notification queue (VITA-117/136/137). Notification preferences live in
// `settings` under `notify.prefs` (see src/server/notify/prefs.ts).
import { boolean, index, integer, jsonb, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { actorEnum } from "./projects";

export type ReminderChannel = "mail" | "whatsapp" | "telegram";
/** occ = series occurrence the message is about; due = effective due time when queued (differs when snoozed). */
export type NotifyAction = { kind: "reminder" | "task"; id: number; occ?: string; due?: string };
export type ReminderLink = { type: "task" | "note" | "event" | "mail" | "project"; id: number; label: string };

export const reminders = pgTable(
  "reminders",
  {
    id: serial("id").primaryKey(),
    title: text("title").notNull(),
    message: text("message"),
    /** DTSTART of the series (first occurrence), UTC instant. */
    startAt: timestamp("start_at", { withTimezone: true }).notNull(),
    timeZone: text("time_zone").notNull().default("Europe/Berlin"),
    /** RFC 5545 RRULE body without DTSTART, e.g. "FREQ=WEEKLY;BYDAY=MO". null = once. */
    rrule: text("rrule"),
    /** Current series occurrence that has not been completed yet. null = nothing left. */
    occurrenceAt: timestamp("occurrence_at", { withTimezone: true }),
    /** Effective due time: occurrenceAt, or later when snoozed. */
    dueAt: timestamp("due_at", { withTimezone: true }),
    /** How many occurrences of the series have passed (for COUNT). */
    occurrenceIndex: integer("occurrence_index").notNull().default(0),
    channels: jsonb("channels").$type<ReminderChannel[]>().notNull().default([]),
    /** Minutes before the due time; 0 = at time. */
    alerts: jsonb("alerts").$type<number[]>().notNull().default([0]),
    nagEveryMinutes: integer("nag_every_minutes"),
    nagMax: integer("nag_max"),
    /** Ignore quiet hours. */
    alwaysSend: boolean("always_send").notNull().default(false),
    link: jsonb("link").$type<ReminderLink | null>(),
    status: text("status").notNull().default("active"), // active | done
    paused: boolean("paused").notNull().default(false),
    lastDoneAt: timestamp("last_done_at", { withTimezone: true }),
    /** Set when someone replied (Telegram/link/page) to the current occurrence; stops nagging. */
    reactedAt: timestamp("reacted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: actorEnum("created_by").notNull().default("user"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    updatedBy: actorEnum("updated_by").notNull().default("user"),
  },
  (t) => [index("reminders_due_idx").on(t.status, t.dueAt)],
);

/**
 * Outbound notification queue + log, one row per message per channel.
 * `key` makes sends idempotent ("never send the same notification twice").
 */
export const notifications = pgTable(
  "notifications",
  {
    id: serial("id").primaryKey(),
    key: text("key").notNull().unique(),
    type: text("type").notNull(), // digest | due_soon | overdue | project_at_risk | task_by_claude | urgent_news | reminder | test | message
    channel: text("channel").notNull(), // mail | whatsapp | telegram
    title: text("title").notNull(),
    body: text("body"),
    /** Privacy version for WhatsApp/Telegram when "Short content" is on (no titles). */
    shortText: text("short_text"),
    link: text("link"),
    taskId: integer("task_id"),
    projectId: integer("project_id"),
    reminderId: integer("reminder_id"),
    /** Telegram inline buttons for this message. */
    actions: jsonb("actions").$type<NotifyAction[]>(),
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }).notNull().defaultNow(),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    attempts: integer("attempts").notNull().default(0),
    status: text("status").notNull().default("pending"), // pending | sending (claimed) | sent | failed | skipped
    /** Row this one was batched into. */
    batchId: integer("batch_id"),
    error: text("error"),
    externalId: text("external_id"), // e.g. telegram chat:message id
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("notifications_pending_idx").on(t.status, t.nextAttemptAt), index("notifications_created_idx").on(t.createdAt)],
);

/** Per-reminder delivery log: every send, retry, fallback and action taken. */
export const reminderDeliveries = pgTable(
  "reminder_deliveries",
  {
    id: serial("id").primaryKey(),
    reminderId: integer("reminder_id")
      .notNull()
      .references(() => reminders.id, { onDelete: "cascade" }),
    notificationId: integer("notification_id"),
    occurrenceAt: timestamp("occurrence_at", { withTimezone: true }),
    kind: text("kind").notNull(), // alert | nag | action | test
    /** Minutes before due for alerts, nag number for nags. */
    offset: integer("offset"),
    channel: text("channel"),
    status: text("status").notNull().default("queued"), // queued | sent | failed | fallback | done | snoozed | ...
    attempts: integer("attempts").notNull().default(0),
    text: text("text"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("reminder_deliveries_reminder_idx").on(t.reminderId, t.createdAt)],
);
