CREATE TABLE "ads"."ad_tracking_tags" (
	"workspace_id" text,
	"ad_account_id" text,
	"ad_id" text,
	"tag_ids" jsonb NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ad_tracking_tags_pkey" PRIMARY KEY("workspace_id","ad_account_id","ad_id")
);
--> statement-breakpoint
CREATE TABLE "ads"."conversion_dedup" (
	"workspace_id" text,
	"ad_account_id" text,
	"tag_id" text,
	"event_id" text,
	"recorded_at" timestamp with time zone NOT NULL,
	CONSTRAINT "conversion_dedup_pkey" PRIMARY KEY("workspace_id","ad_account_id","tag_id","event_id")
);
--> statement-breakpoint
CREATE TABLE "ads"."lead_metadata" (
	"workspace_id" text,
	"lead_id" text,
	"ad_account_id" text NOT NULL,
	"form_id" text,
	"status" text NOT NULL,
	"notes" text,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "lead_metadata_pkey" PRIMARY KEY("workspace_id","lead_id")
);
--> statement-breakpoint
CREATE INDEX "conversion_dedup_recorded" ON "ads"."conversion_dedup" ("recorded_at");