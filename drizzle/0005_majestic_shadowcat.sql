CREATE TABLE "shortcut_bindings" (
	"user_id" text NOT NULL,
	"action_id" text NOT NULL,
	"keys" text,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "shortcut_bindings_user_id_action_id_pk" PRIMARY KEY("user_id","action_id")
);
