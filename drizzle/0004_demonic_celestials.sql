ALTER TABLE "item_scores" ADD COLUMN "muted_by" text;--> statement-breakpoint
ALTER TABLE "urgency_rules" ADD COLUMN "kind" text DEFAULT 'boost' NOT NULL;--> statement-breakpoint
ALTER TABLE "urgency_rules" ADD COLUMN "scope_category" "news_category";--> statement-breakpoint
ALTER TABLE "urgency_rules" ADD COLUMN "scope_source_id" integer;--> statement-breakpoint
ALTER TABLE "urgency_settings" ADD COLUMN "daily_limit" integer;--> statement-breakpoint
ALTER TABLE "urgency_rules" ADD CONSTRAINT "urgency_rules_scope_source_id_sources_id_fk" FOREIGN KEY ("scope_source_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;