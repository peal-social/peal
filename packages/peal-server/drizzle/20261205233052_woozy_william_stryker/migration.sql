CREATE SCHEMA "automations";
--> statement-breakpoint
CREATE TABLE "automations"."actions" (
	"action_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"automation_id" text NOT NULL,
	"run_id" text NOT NULL,
	"step_type" text NOT NULL,
	"subject_id" text,
	"status" text NOT NULL,
	"error_code" text,
	"executed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "automations"."automated_outputs" (
	"workspace_id" text,
	"output_id" text,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "automated_outputs_pkey" PRIMARY KEY("workspace_id","output_id")
);
--> statement-breakpoint
CREATE TABLE "automations"."checks" (
	"check_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"automation_id" text NOT NULL,
	"subject_id" text,
	"matched" boolean NOT NULL,
	"reason" text,
	"checked_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "automations"."contacts" (
	"workspace_id" text,
	"contact_id" text,
	"tags" jsonb NOT NULL,
	"fields" jsonb NOT NULL,
	"social_account_id" text,
	"conversation_id" text,
	"platform" text,
	"last_inbound_at" text,
	CONSTRAINT "contacts_pkey" PRIMARY KEY("workspace_id","contact_id")
);
--> statement-breakpoint
CREATE TABLE "automations"."cooldowns" (
	"automation_id" text,
	"subject_key" text,
	"workspace_id" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "cooldowns_pkey" PRIMARY KEY("automation_id","subject_key")
);
--> statement-breakpoint
CREATE TABLE "automations"."rules" (
	"automation_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"status" text NOT NULL,
	"version" integer NOT NULL,
	"event_type" text,
	"schedule_interval" text,
	"spec" jsonb,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "automations"."runs" (
	"run_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"automation_id" text NOT NULL,
	"kind" text NOT NULL,
	"trigger_type" text NOT NULL,
	"event_id" text,
	"subject_id" text,
	"status" text NOT NULL,
	"metered" boolean NOT NULL,
	"steps" jsonb NOT NULL,
	"error_code" text,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "automations"."schedule_ticks" (
	"automation_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "automations_actions_workspace_newest" ON "automations"."actions" ("workspace_id","executed_at" DESC NULLS LAST,"action_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "automations_actions_automation_day" ON "automations"."actions" ("workspace_id","automation_id","status","executed_at");--> statement-breakpoint
CREATE INDEX "automations_checks_automation_newest" ON "automations"."checks" ("workspace_id","automation_id","checked_at" DESC NULLS LAST,"check_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "automations_cooldowns_workspace" ON "automations"."cooldowns" ("workspace_id");--> statement-breakpoint
CREATE INDEX "automations_rules_workspace_created" ON "automations"."rules" ("workspace_id","created_at" DESC NULLS LAST,"automation_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "automations_rules_workspace_event" ON "automations"."rules" ("workspace_id","status","kind","event_type");--> statement-breakpoint
CREATE INDEX "automations_rules_active_schedule" ON "automations"."rules" ("status","kind");--> statement-breakpoint
CREATE INDEX "automations_runs_automation_newest" ON "automations"."runs" ("workspace_id","automation_id","started_at" DESC NULLS LAST,"run_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "automations_schedule_ticks_workspace" ON "automations"."schedule_ticks" ("workspace_id");