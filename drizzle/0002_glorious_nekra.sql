CREATE TABLE "connections" (
	"id" serial PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"email" text NOT NULL,
	"display_name" text,
	"tenant_id" text,
	"tokens" text,
	"scopes" text[] DEFAULT '{}'::text[] NOT NULL,
	"status" text DEFAULT 'ok' NOT NULL,
	"last_error" text,
	"last_check_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "calendar_accounts" ADD COLUMN "connection_id" integer;--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD COLUMN "connection_id" integer;--> statement-breakpoint
CREATE UNIQUE INDEX "connections_provider_email_uq" ON "connections" USING btree ("provider","email");