CREATE TYPE "public"."calendar_provider" AS ENUM('google', 'microsoft', 'icloud', 'proton');--> statement-breakpoint
CREATE TABLE "passkey" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text,
	"public_key" text NOT NULL,
	"user_id" text NOT NULL,
	"credential_id" text NOT NULL,
	"counter" integer NOT NULL,
	"device_type" text NOT NULL,
	"backed_up" boolean NOT NULL,
	"transports" text,
	"created_at" timestamp DEFAULT now(),
	"aaguid" text
);
--> statement-breakpoint
CREATE TABLE "two_factor" (
	"id" text PRIMARY KEY NOT NULL,
	"secret" text NOT NULL,
	"backup_codes" text NOT NULL,
	"user_id" text NOT NULL,
	"verified" boolean DEFAULT true,
	"failed_verification_count" integer DEFAULT 0,
	"locked_until" timestamp
);
--> statement-breakpoint
CREATE TABLE "item_sources" (
	"item_id" integer NOT NULL,
	"source_id" integer NOT NULL,
	"url" text,
	"seen_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "item_sources_item_id_source_id_pk" PRIMARY KEY("item_id","source_id")
);
--> statement-breakpoint
CREATE TABLE "reading_page_views" (
	"book_id" integer NOT NULL,
	"date" date NOT NULL,
	"page" integer NOT NULL,
	CONSTRAINT "reading_page_views_book_id_date_page_pk" PRIMARY KEY("book_id","date","page")
);
--> statement-breakpoint
CREATE TABLE "summary_jobs" (
	"id" serial PRIMARY KEY NOT NULL,
	"book_id" integer NOT NULL,
	"hash" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"done_chunks" integer DEFAULT 0 NOT NULL,
	"total_chunks" integer DEFAULT 0 NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cost_usd" real DEFAULT 0 NOT NULL,
	"usage_logged" boolean DEFAULT false NOT NULL,
	"error" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"finished_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "calendar_accounts" (
	"id" serial PRIMARY KEY NOT NULL,
	"provider" "calendar_provider" NOT NULL,
	"label" text NOT NULL,
	"account_name" text,
	"credentials" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"last_sync_at" timestamp with time zone,
	"last_error" text,
	"sync_requested_at" timestamp with time zone,
	"subscriptions" jsonb,
	"sample" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "calendar_blocker_rules" (
	"id" serial PRIMARY KEY NOT NULL,
	"source_calendar_id" integer NOT NULL,
	"target_calendar_id" integer NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"work_hours_only" boolean DEFAULT false NOT NULL,
	"skip_all_day" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "calendar_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"calendar_id" integer NOT NULL,
	"remote_id" text,
	"etag" text,
	"ical_uid" text,
	"title" text DEFAULT '' NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"time_zone" text,
	"all_day" boolean DEFAULT false NOT NULL,
	"rrule" text,
	"exdates" jsonb,
	"master_id" integer,
	"recurrence_id" timestamp with time zone,
	"status" text DEFAULT 'confirmed' NOT NULL,
	"location" text,
	"video_link" text,
	"attendees" jsonb,
	"my_response" text,
	"notes" text,
	"busy_blocker_of" integer,
	"blocker_rule_id" integer,
	"created_by" text DEFAULT 'sync' NOT NULL,
	"sync_state" text DEFAULT 'synced' NOT NULL,
	"sync_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "calendar_outbox" (
	"id" serial PRIMARY KEY NOT NULL,
	"op" text NOT NULL,
	"event_id" integer,
	"calendar_id" integer NOT NULL,
	"payload" jsonb,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"last_error" text,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "calendar_sync_state" (
	"calendar_id" integer PRIMARY KEY NOT NULL,
	"cursor" text,
	"last_full_sync_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "calendar_target_rules" (
	"id" serial PRIMARY KEY NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"days" jsonb NOT NULL,
	"start_minute" integer NOT NULL,
	"end_minute" integer NOT NULL,
	"calendar_id" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "calendars" (
	"id" serial PRIMARY KEY NOT NULL,
	"account_id" integer NOT NULL,
	"remote_id" text NOT NULL,
	"name" text NOT NULL,
	"alias" text,
	"color" text DEFAULT '#7FA6D9' NOT NULL,
	"visible" boolean DEFAULT true NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"can_write" boolean DEFAULT true NOT NULL,
	"is_default_target" boolean DEFAULT false NOT NULL,
	"time_zone" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_accounts" (
	"id" serial PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"method" text NOT NULL,
	"label" text NOT NULL,
	"address" text NOT NULL,
	"aliases" text[] DEFAULT '{}'::text[] NOT NULL,
	"display_name" text,
	"color" text DEFAULT '#7FA6D9' NOT NULL,
	"credentials" text,
	"signature" text,
	"is_work" boolean DEFAULT false NOT NULL,
	"is_sample" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'ok' NOT NULL,
	"last_sync_at" timestamp with time zone,
	"last_error" text,
	"sync_state" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_activity" (
	"id" serial PRIMARY KEY NOT NULL,
	"text" text NOT NULL,
	"actor" text DEFAULT 'user' NOT NULL,
	"message_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_box_memberships" (
	"message_id" integer NOT NULL,
	"box_id" integer NOT NULL,
	"source" text NOT NULL,
	"reason" text,
	"rejected" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_box_memberships_message_id_box_id_pk" PRIMARY KEY("message_id","box_id")
);
--> statement-breakpoint
CREATE TABLE "mail_boxes" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"key" text,
	"name" text NOT NULL,
	"icon" text DEFAULT '◎' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"also_show" boolean DEFAULT false NOT NULL,
	"rules" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"prompt" text,
	"account_ids" integer[] DEFAULT '{}'::int[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_boxes_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "mail_classified" (
	"message_id" integer PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_contact_addresses" (
	"address" text PRIMARY KEY NOT NULL,
	"contact_id" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_contacts" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text,
	"primary_address" text NOT NULL,
	"kind" text DEFAULT 'person' NOT NULL,
	"vip" boolean DEFAULT false NOT NULL,
	"avatar_color" text DEFAULT '#3A3A37' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_conversations" (
	"id" serial PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"kind" text NOT NULL,
	"contact_id" integer,
	"title" text NOT NULL,
	"participant_ids" integer[] DEFAULT '{}'::int[] NOT NULL,
	"pinned" boolean DEFAULT false NOT NULL,
	"last_message_at" timestamp with time zone,
	"summary" text,
	"summary_at" timestamp with time zone,
	CONSTRAINT "mail_conversations_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "mail_messages" (
	"id" serial PRIMARY KEY NOT NULL,
	"account_id" integer NOT NULL,
	"remote_id" text NOT NULL,
	"folder" text DEFAULT 'inbox' NOT NULL,
	"labels" text[] DEFAULT '{}'::text[] NOT NULL,
	"message_id_header" text,
	"in_reply_to" text,
	"references" text[] DEFAULT '{}'::text[] NOT NULL,
	"thread_id" integer,
	"conversation_id" integer,
	"from_address" text DEFAULT '' NOT NULL,
	"from_name" text,
	"from_contact_id" integer,
	"to" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"cc" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"bcc" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reply_to" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"date" timestamp with time zone NOT NULL,
	"subject" text DEFAULT '' NOT NULL,
	"text" text DEFAULT '' NOT NULL,
	"html" text,
	"snippet" text DEFAULT '' NOT NULL,
	"quoted_from" integer,
	"signature_from" integer,
	"has_remote_images" boolean DEFAULT false NOT NULL,
	"seen" boolean DEFAULT false NOT NULL,
	"flagged" boolean DEFAULT false NOT NULL,
	"answered" boolean DEFAULT false NOT NULL,
	"from_me" boolean DEFAULT false NOT NULL,
	"to_me" boolean DEFAULT false NOT NULL,
	"cc_me" boolean DEFAULT false NOT NULL,
	"list_id" text,
	"list_unsubscribe" text,
	"is_noreply" boolean DEFAULT false NOT NULL,
	"headers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"has_attachments" boolean DEFAULT false NOT NULL,
	"attachments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sent_by" text,
	"pending" boolean DEFAULT false NOT NULL,
	"search" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('simple', coalesce("mail_messages"."subject", '') || ' ' || coalesce("mail_messages"."from_name", '') || ' ' || coalesce("mail_messages"."from_address", '')), 'A') || to_tsvector('english', coalesce("mail_messages"."text", '')) || to_tsvector('german', coalesce("mail_messages"."text", ''))) STORED,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_outbox" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"account_id" integer NOT NULL,
	"payload" jsonb,
	"action" jsonb,
	"status" text DEFAULT 'pending' NOT NULL,
	"send_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"local_message_id" integer,
	"remote_draft_id" text,
	"created_by" text DEFAULT 'user' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_threads" (
	"id" serial PRIMARY KEY NOT NULL,
	"account_id" integer NOT NULL,
	"provider_thread_id" text,
	"subject" text DEFAULT '' NOT NULL,
	"conversation_id" integer,
	"last_message_at" timestamp with time zone,
	"message_count" integer DEFAULT 0 NOT NULL,
	"summary" text,
	"summary_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "note_attachments" (
	"id" serial PRIMARY KEY NOT NULL,
	"note_id" integer NOT NULL,
	"object_key" text NOT NULL,
	"name" text NOT NULL,
	"mime" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "note_versions" (
	"id" serial PRIMARY KEY NOT NULL,
	"note_id" integer NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"doc" jsonb,
	"cipher" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text DEFAULT 'user' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notes" (
	"id" serial PRIMARY KEY NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"folder" text,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"pinned" boolean DEFAULT false NOT NULL,
	"is_quick" boolean DEFAULT false NOT NULL,
	"locked" boolean DEFAULT false NOT NULL,
	"cipher" text,
	"doc" jsonb,
	"plain_text" text DEFAULT '' NOT NULL,
	"block_types" text[] DEFAULT '{}'::text[] NOT NULL,
	"search" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('simple', coalesce("notes"."title", '')), 'A') || setweight(to_tsvector('simple', coalesce("notes"."plain_text", '')), 'B')) STORED,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text DEFAULT 'user' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text DEFAULT 'user' NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" serial PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"type" text NOT NULL,
	"channel" text NOT NULL,
	"title" text NOT NULL,
	"body" text,
	"short_text" text,
	"link" text,
	"task_id" integer,
	"project_id" integer,
	"reminder_id" integer,
	"actions" jsonb,
	"scheduled_for" timestamp with time zone DEFAULT now() NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"batch_id" integer,
	"error" text,
	"external_id" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notifications_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "reminder_deliveries" (
	"id" serial PRIMARY KEY NOT NULL,
	"reminder_id" integer NOT NULL,
	"notification_id" integer,
	"occurrence_at" timestamp with time zone,
	"kind" text NOT NULL,
	"offset" integer,
	"channel" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"text" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reminders" (
	"id" serial PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"message" text,
	"start_at" timestamp with time zone NOT NULL,
	"time_zone" text DEFAULT 'Europe/Berlin' NOT NULL,
	"rrule" text,
	"occurrence_at" timestamp with time zone,
	"due_at" timestamp with time zone,
	"occurrence_index" integer DEFAULT 0 NOT NULL,
	"channels" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"alerts" jsonb DEFAULT '[0]'::jsonb NOT NULL,
	"nag_every_minutes" integer,
	"nag_max" integer,
	"always_send" boolean DEFAULT false NOT NULL,
	"link" jsonb,
	"status" text DEFAULT 'active' NOT NULL,
	"paused" boolean DEFAULT false NOT NULL,
	"last_done_at" timestamp with time zone,
	"reacted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" "actor" DEFAULT 'user' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" "actor" DEFAULT 'user' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "briefings" (
	"id" serial PRIMARY KEY NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"categories" jsonb NOT NULL,
	"prompt_version" text NOT NULL,
	"text" text NOT NULL,
	"model" text NOT NULL,
	"engine" text NOT NULL,
	"duration_sec" integer,
	"cost_usd" real,
	"input_tokens" integer,
	"output_tokens" integer,
	"source" text DEFAULT 'ui' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "two_factor_enabled" boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE "mcp_calls" ADD COLUMN "input_tokens" integer;--> statement-breakpoint
ALTER TABLE "mcp_calls" ADD COLUMN "output_tokens" integer;--> statement-breakpoint
ALTER TABLE "mcp_calls" ADD COLUMN "cost_usd" double precision;--> statement-breakpoint
ALTER TABLE "activity" ADD COLUMN "task_id" integer;--> statement-breakpoint
ALTER TABLE "activity" ADD COLUMN "milestone_id" integer;--> statement-breakpoint
ALTER TABLE "activity" ADD COLUMN "entity" text;--> statement-breakpoint
ALTER TABLE "activity" ADD COLUMN "field" text;--> statement-breakpoint
ALTER TABLE "activity" ADD COLUMN "old_value" text;--> statement-breakpoint
ALTER TABLE "activity" ADD COLUMN "new_value" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "status_manual" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "status_before_risk" "project_status";--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "archived_at" timestamp;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "created_by" "actor" DEFAULT 'user' NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "updated_by" "actor" DEFAULT 'user' NOT NULL;--> statement-breakpoint
ALTER TABLE "item_scores" ADD COLUMN "model_score" integer;--> statement-breakpoint
ALTER TABLE "item_scores" ADD COLUMN "one_line_summary" text;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "url_key" text;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "title_key" text;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "saved_book_id" integer;--> statement-breakpoint
ALTER TABLE "sources" ADD COLUMN "failure_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sources" ADD COLUMN "next_fetch_at" timestamp;--> statement-breakpoint
ALTER TABLE "sources" ADD COLUMN "last_item_count" integer;--> statement-breakpoint
ALTER TABLE "books" ADD COLUMN "file_name" text;--> statement-breakpoint
ALTER TABLE "books" ADD COLUMN "source_url" text;--> statement-breakpoint
ALTER TABLE "books" ADD COLUMN "sha256" text;--> statement-breakpoint
ALTER TABLE "books" ADD COLUMN "meta_edited" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "books" ADD COLUMN "cover_spec" jsonb;--> statement-breakpoint
ALTER TABLE "books" ADD COLUMN "page1_is_cover" boolean;--> statement-breakpoint
ALTER TABLE "books" ADD COLUMN "text_error" text;--> statement-breakpoint
ALTER TABLE "reading_goals" ADD COLUMN "started_on" date;--> statement-breakpoint
ALTER TABLE "reading_goals" ADD COLUMN "start_page" integer;--> statement-breakpoint
ALTER TABLE "passkey" ADD CONSTRAINT "passkey_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "two_factor" ADD CONSTRAINT "two_factor_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_sources" ADD CONSTRAINT "item_sources_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_sources" ADD CONSTRAINT "item_sources_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_page_views" ADD CONSTRAINT "reading_page_views_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "summary_jobs" ADD CONSTRAINT "summary_jobs_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_blocker_rules" ADD CONSTRAINT "calendar_blocker_rules_source_calendar_id_calendars_id_fk" FOREIGN KEY ("source_calendar_id") REFERENCES "public"."calendars"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_blocker_rules" ADD CONSTRAINT "calendar_blocker_rules_target_calendar_id_calendars_id_fk" FOREIGN KEY ("target_calendar_id") REFERENCES "public"."calendars"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_events" ADD CONSTRAINT "calendar_events_calendar_id_calendars_id_fk" FOREIGN KEY ("calendar_id") REFERENCES "public"."calendars"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_sync_state" ADD CONSTRAINT "calendar_sync_state_calendar_id_calendars_id_fk" FOREIGN KEY ("calendar_id") REFERENCES "public"."calendars"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_target_rules" ADD CONSTRAINT "calendar_target_rules_calendar_id_calendars_id_fk" FOREIGN KEY ("calendar_id") REFERENCES "public"."calendars"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendars" ADD CONSTRAINT "calendars_account_id_calendar_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."calendar_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_box_memberships" ADD CONSTRAINT "mail_box_memberships_message_id_mail_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."mail_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_box_memberships" ADD CONSTRAINT "mail_box_memberships_box_id_mail_boxes_id_fk" FOREIGN KEY ("box_id") REFERENCES "public"."mail_boxes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_classified" ADD CONSTRAINT "mail_classified_message_id_mail_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."mail_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_contact_addresses" ADD CONSTRAINT "mail_contact_addresses_contact_id_mail_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."mail_contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_conversations" ADD CONSTRAINT "mail_conversations_contact_id_mail_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."mail_contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_messages" ADD CONSTRAINT "mail_messages_account_id_mail_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."mail_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_messages" ADD CONSTRAINT "mail_messages_thread_id_mail_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."mail_threads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_messages" ADD CONSTRAINT "mail_messages_conversation_id_mail_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."mail_conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_messages" ADD CONSTRAINT "mail_messages_from_contact_id_mail_contacts_id_fk" FOREIGN KEY ("from_contact_id") REFERENCES "public"."mail_contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_outbox" ADD CONSTRAINT "mail_outbox_account_id_mail_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."mail_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_threads" ADD CONSTRAINT "mail_threads_account_id_mail_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."mail_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_threads" ADD CONSTRAINT "mail_threads_conversation_id_mail_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."mail_conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "note_attachments" ADD CONSTRAINT "note_attachments_note_id_notes_id_fk" FOREIGN KEY ("note_id") REFERENCES "public"."notes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "note_versions" ADD CONSTRAINT "note_versions_note_id_notes_id_fk" FOREIGN KEY ("note_id") REFERENCES "public"."notes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminder_deliveries" ADD CONSTRAINT "reminder_deliveries_reminder_id_reminders_id_fk" FOREIGN KEY ("reminder_id") REFERENCES "public"."reminders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "passkey_user_idx" ON "passkey" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "passkey_credential_idx" ON "passkey" USING btree ("credential_id");--> statement-breakpoint
CREATE INDEX "two_factor_secret_idx" ON "two_factor" USING btree ("secret");--> statement-breakpoint
CREATE INDEX "two_factor_user_idx" ON "two_factor" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "summary_jobs_hash_idx" ON "summary_jobs" USING btree ("book_id","hash");--> statement-breakpoint
CREATE INDEX "calendar_events_range_idx" ON "calendar_events" USING btree ("starts_at","ends_at");--> statement-breakpoint
CREATE INDEX "calendar_events_cal_idx" ON "calendar_events" USING btree ("calendar_id");--> statement-breakpoint
CREATE INDEX "calendar_events_remote_idx" ON "calendar_events" USING btree ("calendar_id","remote_id");--> statement-breakpoint
CREATE INDEX "calendar_events_master_idx" ON "calendar_events" USING btree ("master_id");--> statement-breakpoint
CREATE INDEX "calendar_events_blocker_idx" ON "calendar_events" USING btree ("busy_blocker_of");--> statement-breakpoint
CREATE INDEX "calendar_outbox_pending_idx" ON "calendar_outbox" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE UNIQUE INDEX "calendars_account_remote_uq" ON "calendars" USING btree ("account_id","remote_id");--> statement-breakpoint
CREATE INDEX "mail_activity_created_idx" ON "mail_activity" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "mail_box_memberships_box_idx" ON "mail_box_memberships" USING btree ("box_id");--> statement-breakpoint
CREATE INDEX "mail_contact_addresses_contact_idx" ON "mail_contact_addresses" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "mail_conversations_last_idx" ON "mail_conversations" USING btree ("last_message_at");--> statement-breakpoint
CREATE UNIQUE INDEX "mail_messages_account_remote_idx" ON "mail_messages" USING btree ("account_id","remote_id");--> statement-breakpoint
CREATE INDEX "mail_messages_folder_date_idx" ON "mail_messages" USING btree ("folder","date");--> statement-breakpoint
CREATE INDEX "mail_messages_account_folder_idx" ON "mail_messages" USING btree ("account_id","folder","date");--> statement-breakpoint
CREATE INDEX "mail_messages_thread_idx" ON "mail_messages" USING btree ("thread_id","date");--> statement-breakpoint
CREATE INDEX "mail_messages_conversation_idx" ON "mail_messages" USING btree ("conversation_id","date");--> statement-breakpoint
CREATE INDEX "mail_messages_msgid_idx" ON "mail_messages" USING btree ("message_id_header");--> statement-breakpoint
CREATE INDEX "mail_messages_from_idx" ON "mail_messages" USING btree ("from_address");--> statement-breakpoint
CREATE INDEX "mail_messages_search_idx" ON "mail_messages" USING gin ("search");--> statement-breakpoint
CREATE INDEX "mail_outbox_status_idx" ON "mail_outbox" USING btree ("status","send_at");--> statement-breakpoint
CREATE INDEX "mail_threads_account_provider_idx" ON "mail_threads" USING btree ("account_id","provider_thread_id");--> statement-breakpoint
CREATE INDEX "mail_threads_conversation_idx" ON "mail_threads" USING btree ("conversation_id");--> statement-breakpoint
CREATE INDEX "note_attachments_note_idx" ON "note_attachments" USING btree ("note_id");--> statement-breakpoint
CREATE INDEX "note_versions_note_idx" ON "note_versions" USING btree ("note_id","created_at");--> statement-breakpoint
CREATE INDEX "notes_search_idx" ON "notes" USING gin ("search");--> statement-breakpoint
CREATE INDEX "notes_updated_idx" ON "notes" USING btree ("updated_at");--> statement-breakpoint
CREATE INDEX "notes_tags_idx" ON "notes" USING gin ("tags");--> statement-breakpoint
CREATE UNIQUE INDEX "notes_one_quick_idx" ON "notes" USING btree ("is_quick") WHERE "notes"."is_quick" = true;--> statement-breakpoint
CREATE INDEX "notifications_pending_idx" ON "notifications" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "notifications_created_idx" ON "notifications" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "reminder_deliveries_reminder_idx" ON "reminder_deliveries" USING btree ("reminder_id","created_at");--> statement-breakpoint
CREATE INDEX "reminders_due_idx" ON "reminders" USING btree ("status","due_at");--> statement-breakpoint
CREATE INDEX "briefings_created_idx" ON "briefings" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_linked_item_id_items_id_fk" FOREIGN KEY ("linked_item_id") REFERENCES "public"."items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_linked_book_id_books_id_fk" FOREIGN KEY ("linked_book_id") REFERENCES "public"."books"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_saved_book_id_books_id_fk" FOREIGN KEY ("saved_book_id") REFERENCES "public"."books"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "activity_project_idx" ON "activity" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "activity_task_idx" ON "activity" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "milestones_completed_idx" ON "milestones" USING btree ("completed_at");--> statement-breakpoint
CREATE INDEX "milestones_project_idx" ON "milestones" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "projects_status_idx" ON "projects" USING btree ("status");--> statement-breakpoint
CREATE INDEX "tasks_start_idx" ON "tasks" USING btree ("start_date");--> statement-breakpoint
CREATE INDEX "tasks_completed_idx" ON "tasks" USING btree ("completed_at");--> statement-breakpoint
CREATE INDEX "tasks_milestone_idx" ON "tasks" USING btree ("milestone_id");--> statement-breakpoint
CREATE INDEX "item_scores_tier_idx" ON "item_scores" USING btree ("tier");--> statement-breakpoint
CREATE INDEX "item_scores_dismissed_idx" ON "item_scores" USING btree ("dismissed_at");--> statement-breakpoint
CREATE INDEX "items_url_key_idx" ON "items" USING btree ("url_key");--> statement-breakpoint
CREATE INDEX "items_title_key_idx" ON "items" USING btree ("title_key");--> statement-breakpoint
CREATE INDEX "items_created_idx" ON "items" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "items_category_idx" ON "items" USING btree ("category");--> statement-breakpoint
CREATE INDEX "books_sha256_idx" ON "books" USING btree ("sha256");