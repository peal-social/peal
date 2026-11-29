CREATE SCHEMA "short_links";
--> statement-breakpoint
CREATE SCHEMA "audit_logs";
--> statement-breakpoint
CREATE TABLE "short_links"."clicks" (
	"code" text,
	"day" date,
	"clicks" integer NOT NULL,
	CONSTRAINT "clicks_pkey" PRIMARY KEY("code","day")
);
--> statement-breakpoint
CREATE TABLE "short_links"."links" (
	"code" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"channel_id" text NOT NULL,
	"post_id" text NOT NULL,
	"target_id" text NOT NULL,
	"part" integer NOT NULL,
	"destination" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"disabled" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_logs"."logs" (
	"id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"day" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"action" text NOT NULL,
	"result" text NOT NULL,
	"reason" text,
	"surface" text NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" text NOT NULL,
	"targets" jsonb NOT NULL,
	"request_id" text
);
--> statement-breakpoint
CREATE INDEX "links_workspace_newest" ON "short_links"."links" ("workspace_id","created_at" DESC NULLS LAST,"code" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "links_post_id" ON "short_links"."links" ("post_id");--> statement-breakpoint
CREATE INDEX "links_channel_id" ON "short_links"."links" ("channel_id");--> statement-breakpoint
CREATE INDEX "logs_workspace_newest" ON "audit_logs"."logs" ("workspace_id","occurred_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "logs_workspace_action" ON "audit_logs"."logs" ("workspace_id","action");--> statement-breakpoint
CREATE INDEX "logs_workspace_actor" ON "audit_logs"."logs" ("workspace_id","actor_id");--> statement-breakpoint
CREATE INDEX "logs_day" ON "audit_logs"."logs" ("day");