CREATE TABLE "project_agents" (
	"project_id" integer NOT NULL,
	"profile" text NOT NULL,
	"added_by" "actor" DEFAULT 'user' NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_agents_project_id_profile_pk" PRIMARY KEY("project_id","profile")
);
--> statement-breakpoint
CREATE TABLE "task_agent_assignees" (
	"task_id" integer PRIMARY KEY NOT NULL,
	"profile" text NOT NULL,
	"assigned_by" "actor" DEFAULT 'user' NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "project_agents" ADD CONSTRAINT "project_agents_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_agent_assignees" ADD CONSTRAINT "task_agent_assignees_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_agent_assignees_profile_idx" ON "task_agent_assignees" USING btree ("profile");