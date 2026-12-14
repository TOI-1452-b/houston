CREATE TABLE "project_inbound_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"project_id" integer NOT NULL,
	"source" text NOT NULL,
	"source_ref" text NOT NULL,
	"contact_id" integer,
	"title" text NOT NULL,
	"snippet" text,
	"actor_name" text,
	"actor_address" text,
	"link" text,
	"occurred_at" timestamp with time zone NOT NULL,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "contact_projects" (
	"contact_id" integer NOT NULL,
	"project_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" "actor" DEFAULT 'user' NOT NULL,
	CONSTRAINT "contact_projects_contact_id_project_id_pk" PRIMARY KEY("contact_id","project_id")
);
--> statement-breakpoint
CREATE TABLE "contact_sources" (
	"id" serial PRIMARY KEY NOT NULL,
	"contact_id" integer NOT NULL,
	"account_id" integer NOT NULL,
	"kind" text NOT NULL,
	"remote_id" text NOT NULL,
	"address" text,
	"name" text,
	"company" text,
	"phones" text[] DEFAULT '{}'::text[] NOT NULL,
	"received_count" integer DEFAULT 0 NOT NULL,
	"sent_count" integer DEFAULT 0 NOT NULL,
	"last_seen_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "project_inbound_items" ADD CONSTRAINT "project_inbound_items_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_projects" ADD CONSTRAINT "contact_projects_contact_id_mail_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."mail_contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_projects" ADD CONSTRAINT "contact_projects_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_sources" ADD CONSTRAINT "contact_sources_contact_id_mail_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."mail_contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_sources" ADD CONSTRAINT "contact_sources_account_id_mail_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."mail_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_inbound_source_uq" ON "project_inbound_items" USING btree ("project_id","source","source_ref");--> statement-breakpoint
CREATE INDEX "project_inbound_project_idx" ON "project_inbound_items" USING btree ("project_id","occurred_at");--> statement-breakpoint
CREATE INDEX "project_inbound_unread_idx" ON "project_inbound_items" USING btree ("project_id") WHERE "project_inbound_items"."read_at" is null;--> statement-breakpoint
CREATE INDEX "contact_projects_project_idx" ON "contact_projects" USING btree ("project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "contact_sources_account_kind_remote_uq" ON "contact_sources" USING btree ("account_id","kind","remote_id");--> statement-breakpoint
CREATE INDEX "contact_sources_contact_idx" ON "contact_sources" USING btree ("contact_id");