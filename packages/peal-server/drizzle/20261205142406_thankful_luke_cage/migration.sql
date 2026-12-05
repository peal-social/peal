CREATE TABLE "ads"."staged_changes" (
	"id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"ad_account_id" text NOT NULL,
	"kind" text NOT NULL,
	"target_id" text,
	"summary" text NOT NULL,
	"payload" jsonb NOT NULL,
	"estimated_spend" integer,
	"currency" text,
	"status" text NOT NULL,
	"result_object_id" text,
	"failure_code" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"confirmed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "staged_changes_workspace" ON "ads"."staged_changes" ("workspace_id","created_at" DESC NULLS LAST);