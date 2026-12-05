CREATE TABLE "inbox"."broadcast_recipients" (
	"broadcast_id" text,
	"contact_id" text,
	"workspace_id" text NOT NULL,
	"platform_user_id" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"platform_message_id" text,
	"failure_reason" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "broadcast_recipients_pkey" PRIMARY KEY("broadcast_id","contact_id")
);
--> statement-breakpoint
CREATE TABLE "inbox"."broadcasts" (
	"broadcast_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"social_account_id" text NOT NULL,
	"platform" text NOT NULL,
	"name" text NOT NULL,
	"text" text NOT NULL,
	"template" jsonb,
	"tags" jsonb NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"scheduled_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "broadcast_recipients_status" ON "inbox"."broadcast_recipients" ("broadcast_id","status");--> statement-breakpoint
CREATE INDEX "broadcast_recipients_workspace" ON "inbox"."broadcast_recipients" ("workspace_id");--> statement-breakpoint
CREATE INDEX "broadcasts_workspace_newest" ON "inbox"."broadcasts" ("workspace_id","created_at" DESC NULLS LAST,"broadcast_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "broadcasts_scheduled" ON "inbox"."broadcasts" ("status","scheduled_at");--> statement-breakpoint
CREATE INDEX "broadcasts_social_account" ON "inbox"."broadcasts" ("social_account_id");