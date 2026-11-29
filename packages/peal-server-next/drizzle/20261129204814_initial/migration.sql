CREATE SCHEMA "shortlinks";
--> statement-breakpoint
CREATE SCHEMA "audit_logs";
--> statement-breakpoint
CREATE TABLE "shortlinks"."clicks" (
	"code" text,
	"day" date,
	"clicks" integer NOT NULL,
	CONSTRAINT "clicks_pkey" PRIMARY KEY("code","day")
);
--> statement-breakpoint
CREATE TABLE "shortlinks"."links" (
	"code" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"channel_id" text NOT NULL,
	"post_id" text NOT NULL,
	"target_id" text NOT NULL,
	"part" integer NOT NULL,
	"destination" text NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"disabled" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_logs"."logs" (
	"id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"day" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"operation" text NOT NULL,
	"outcome" text NOT NULL,
	"surface" text NOT NULL,
	"actor" jsonb NOT NULL,
	"object_ids" jsonb NOT NULL,
	"request_id" text
);
--> statement-breakpoint
CREATE INDEX "links_workspace_newest" ON "shortlinks"."links" ("workspace_id","issued_at" DESC NULLS LAST,"code" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "links_post_id" ON "shortlinks"."links" ("post_id");--> statement-breakpoint
CREATE INDEX "links_channel_id" ON "shortlinks"."links" ("channel_id");--> statement-breakpoint
CREATE INDEX "logs_workspace_newest" ON "audit_logs"."logs" ("workspace_id","occurred_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "logs_workspace_operation" ON "audit_logs"."logs" ("workspace_id","operation");--> statement-breakpoint
CREATE INDEX "logs_day" ON "audit_logs"."logs" ("day");