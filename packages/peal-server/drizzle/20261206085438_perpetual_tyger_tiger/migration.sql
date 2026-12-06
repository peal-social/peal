CREATE TABLE "notifications"."inboxes" (
	"user_id" text PRIMARY KEY,
	"read_up_to" timestamp with time zone,
	"forgotten" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications"."read_marks" (
	"user_id" text,
	"notice_id" text,
	CONSTRAINT "read_marks_pkey" PRIMARY KEY("user_id","notice_id")
);
--> statement-breakpoint
CREATE INDEX "read_marks_notice" ON "notifications"."read_marks" ("notice_id");