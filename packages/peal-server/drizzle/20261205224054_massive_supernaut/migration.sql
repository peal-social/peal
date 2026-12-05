CREATE TABLE "inbox"."mentions" (
	"mention_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"social_account_id" text NOT NULL,
	"platform" text NOT NULL,
	"platform_mention_id" text NOT NULL,
	"kind" text NOT NULL,
	"media_id" text,
	"comment_id" text,
	"author" jsonb,
	"text" text NOT NULL,
	"permalink" text,
	"mentioned_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"replied_at" timestamp with time zone,
	"last_reply_id" text
);
--> statement-breakpoint
CREATE INDEX "mentions_workspace_newest" ON "inbox"."mentions" ("workspace_id","mentioned_at" DESC NULLS LAST,"mention_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "mentions_social_account" ON "inbox"."mentions" ("social_account_id");