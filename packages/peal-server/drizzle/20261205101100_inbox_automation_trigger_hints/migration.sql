CREATE TABLE "inbox"."automation_trigger_hints" (
	"social_account_id" text,
	"platform_message_id" text,
	"kind" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "automation_trigger_hints_pkey" PRIMARY KEY("social_account_id","platform_message_id")
);
--> statement-breakpoint
CREATE INDEX "automation_trigger_hints_at" ON "inbox"."automation_trigger_hints" ("at");