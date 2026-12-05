CREATE TABLE "inbox"."automation_misses" (
	"automation_id" text,
	"comment_id" text,
	"text_snippet" text NOT NULL,
	"written_at" timestamp with time zone NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "automation_misses_pkey" PRIMARY KEY("automation_id","comment_id")
);
--> statement-breakpoint
ALTER TABLE "inbox"."matches" ADD COLUMN "status" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "inbox"."matches" ADD COLUMN "dm_reply_id" text;--> statement-breakpoint
ALTER TABLE "inbox"."matches" ADD COLUMN "public_reply_id" text;--> statement-breakpoint
ALTER TABLE "inbox"."matches" ADD COLUMN "dm_status" text;--> statement-breakpoint
ALTER TABLE "inbox"."matches" ADD COLUMN "public_reply_status" text;--> statement-breakpoint
ALTER TABLE "inbox"."matches" ADD COLUMN "failure_code" text;--> statement-breakpoint
ALTER TABLE "inbox"."matches" ADD COLUMN "updated_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "automation_misses_latest" ON "inbox"."automation_misses" ("automation_id","at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "matches_status" ON "inbox"."matches" ("automation_id","status","at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "matches_dm_reply" ON "inbox"."matches" ("dm_reply_id");--> statement-breakpoint
CREATE INDEX "matches_public_reply" ON "inbox"."matches" ("public_reply_id");