CREATE TABLE "ads"."alert_dismissals" (
	"workspace_id" text,
	"alert_id" text,
	"dismissed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "alert_dismissals_pkey" PRIMARY KEY("workspace_id","alert_id")
);
