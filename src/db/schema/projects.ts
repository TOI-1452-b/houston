import { sql } from "drizzle-orm";
import { date, index, integer, pgEnum, pgTable, serial, text, timestamp, boolean, uniqueIndex } from "drizzle-orm/pg-core";
import { items } from "./news";
import { books } from "./reading";

export const projectStatus = pgEnum("project_status", ["building", "planning", "daily", "at_risk", "done"]);
export const taskStatus = pgEnum("task_status", ["backlog", "todo", "in_progress", "done"]);
export const taskPriority = pgEnum("task_priority", ["high", "medium", "low"]);
export const actorEnum = pgEnum("actor", ["user", "claude_mcp", "system"]);

export const projects = pgTable(
  "projects",
  {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  status: projectStatus("status").notNull().default("planning"),
  /** Manual progress override 0..100. null = computed from milestones (done / all). */
  progress: integer("progress"),
  /** true = status was set by hand; the at-risk rule leaves it alone. */
  statusManual: boolean("status_manual").notNull().default(false),
  /** Status to restore when an automatic at-risk flag clears. */
  statusBeforeRisk: projectStatus("status_before_risk"),
  archivedAt: timestamp("archived_at"),
  sort: integer("sort").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  createdBy: actorEnum("created_by").notNull().default("user"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  updatedBy: actorEnum("updated_by").notNull().default("user"),
  },
  (t) => [index("projects_status_idx").on(t.status)],
);

export const milestones = pgTable(
  "milestones",
  {
    id: serial("id").primaryKey(),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    startDate: date("start_date"),
    targetDate: date("target_date"),
    completedAt: timestamp("completed_at"),
    reminder: timestamp("reminder"),
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    createdBy: actorEnum("created_by").notNull().default("user"),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    updatedBy: actorEnum("updated_by").notNull().default("user"),
  },
  (t) => [
    index("milestones_target_idx").on(t.targetDate),
    index("milestones_completed_idx").on(t.completedAt),
    index("milestones_project_idx").on(t.projectId),
  ],
);

export const tasks = pgTable(
  "tasks",
  {
    id: serial("id").primaryKey(),
    projectId: integer("project_id").references(() => projects.id, { onDelete: "set null" }),
    milestoneId: integer("milestone_id").references(() => milestones.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    description: text("description"),
    status: taskStatus("status").notNull().default("todo"),
    position: integer("position").notNull().default(0),
    priority: taskPriority("priority").notNull().default("medium"),
    startDate: date("start_date"),
    dueAt: timestamp("due_at", { withTimezone: true }),
    dueHasTime: boolean("due_has_time").notNull().default(false),
    startedAt: timestamp("started_at"),
    completedAt: timestamp("completed_at"),
    estimateMinutes: integer("estimate_minutes"),
    reminder: timestamp("reminder"),
    source: text("source").notNull().default("ui"), // ui | mcp | news | mail
    linkedItemId: integer("linked_item_id").references(() => items.id, { onDelete: "set null" }),
    linkedMailId: integer("linked_mail_id"),
    linkedEventId: integer("linked_event_id"),
    // Mail and calendar tables belong to other modules; their links stay plain ids (no FK).
    linkedBookId: integer("linked_book_id").references(() => books.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    createdBy: actorEnum("created_by").notNull().default("user"),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    updatedBy: actorEnum("updated_by").notNull().default("user"),
  },
  (t) => [
    index("tasks_status_idx").on(t.status),
    index("tasks_due_idx").on(t.dueAt),
    index("tasks_project_idx").on(t.projectId),
    index("tasks_start_idx").on(t.startDate),
    index("tasks_completed_idx").on(t.completedAt),
    index("tasks_milestone_idx").on(t.milestoneId),
  ],
);

export const taskChecklistItems = pgTable("task_checklist_items", {
  id: serial("id").primaryKey(),
  taskId: integer("task_id")
    .notNull()
    .references(() => tasks.id, { onDelete: "cascade" }),
  text: text("text").notNull(),
  done: boolean("done").notNull().default(false),
  position: integer("position").notNull().default(0),
  doneAt: timestamp("done_at"),
});

export const activity = pgTable(
  "activity",
  {
    id: serial("id").primaryKey(),
    projectId: integer("project_id").references(() => projects.id, { onDelete: "cascade" }),
    // No FK on purpose: the log outlives deleted tasks/milestones (and survives undo of a delete).
    taskId: integer("task_id"),
    milestoneId: integer("milestone_id"),
    /** project | task | milestone | checklist */
    entity: text("entity"),
    /** Changed field, e.g. status, due, start, completed, target. */
    field: text("field"),
    oldValue: text("old_value"),
    newValue: text("new_value"),
    text: text("text").notNull(),
    actor: actorEnum("actor").notNull().default("user"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("activity_created_idx").on(t.createdAt), index("activity_project_idx").on(t.projectId), index("activity_task_idx").on(t.taskId)],
);

/**
 * The project as the channel for everything that comes in from outside. One row per inbound
 * thing (today: a mail from a contact assigned to the project). A reference only: the mail stays
 * where it is; `source_ref` points at it. A new source later only needs a new `source` value.
 * `read_at` is the project's own badge state, independent of the source's read state.
 */
export type InboundSource = "mail";

export const projectInboundItems = pgTable(
  "project_inbound_items",
  {
    id: serial("id").primaryKey(),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    source: text("source").$type<InboundSource>().notNull(),
    /** Id in the source, e.g. the mail_messages id as text. */
    sourceRef: text("source_ref").notNull(),
    // Contacts belong to the mail module: plain id, no FK (the item outlives a merged contact).
    contactId: integer("contact_id"),
    title: text("title").notNull(),
    snippet: text("snippet"),
    actorName: text("actor_name"),
    actorAddress: text("actor_address"),
    /** Dashboard path that opens the item where it lives, e.g. `/mail?thread=12`. */
    link: text("link"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    /** null = unread (project badge). */
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("project_inbound_source_uq").on(t.projectId, t.source, t.sourceRef),
    index("project_inbound_project_idx").on(t.projectId, t.occurredAt),
    index("project_inbound_unread_idx").on(t.projectId).where(sql`${t.readAt} is null`),
  ],
);
