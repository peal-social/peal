CREATE TABLE "automations"."enrollments" (
	"enrollment_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"sequence_id" text NOT NULL,
	"contact_id" text NOT NULL,
	"social_account_id" text,
	"conversation_id" text,
	"platform" text,
	"status" text NOT NULL,
	"current_step_index" integer NOT NULL,
	"total_steps" integer NOT NULL,
	"next_due_at" timestamp with time zone,
	"stop_reason" text,
	"enrolled_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "automations"."sequences" (
	"sequence_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"status" text NOT NULL,
	"version" integer NOT NULL,
	"spec" jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "automations_enrollments_sequence_newest" ON "automations"."enrollments" ("workspace_id","sequence_id","enrolled_at" DESC NULLS LAST,"enrollment_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "automations_enrollments_due" ON "automations"."enrollments" ("status","next_due_at");--> statement-breakpoint
CREATE INDEX "automations_enrollments_contact_active" ON "automations"."enrollments" ("workspace_id","contact_id","status");--> statement-breakpoint
CREATE INDEX "automations_sequences_workspace_newest" ON "automations"."sequences" ("workspace_id","created_at" DESC NULLS LAST,"sequence_id" DESC NULLS LAST);