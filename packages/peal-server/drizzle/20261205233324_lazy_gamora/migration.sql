CREATE TABLE "automations"."workflow_execution_events" (
	"event_id" text PRIMARY KEY,
	"execution_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"workflow_id" text NOT NULL,
	"seq" integer NOT NULL,
	"node_id" text NOT NULL,
	"node_type" text NOT NULL,
	"status" text NOT NULL,
	"branch" text,
	"detail" text,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "automations"."workflow_executions" (
	"execution_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"workflow_id" text NOT NULL,
	"workflow_version" integer NOT NULL,
	"trigger_type" text NOT NULL,
	"contact_id" text,
	"status" text NOT NULL,
	"test_mode" boolean NOT NULL,
	"current_node_id" text,
	"waiting_kind" text,
	"waiting_save_as" text,
	"resume_at" timestamp with time zone,
	"variables" jsonb NOT NULL,
	"steps_executed" integer NOT NULL,
	"error_code" text,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "automations"."workflow_referrals" (
	"workflow_id" text,
	"contact_id" text,
	"referral_key" text,
	"workspace_id" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "workflow_referrals_pkey" PRIMARY KEY("workflow_id","contact_id","referral_key")
);
--> statement-breakpoint
CREATE TABLE "automations"."workflows" (
	"workflow_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"trigger_type" text NOT NULL,
	"status" text NOT NULL,
	"version" integer NOT NULL,
	"spec" jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "automations_wf_exec_events_seq" ON "automations"."workflow_execution_events" ("execution_id","seq");--> statement-breakpoint
CREATE INDEX "automations_wf_exec_workflow_newest" ON "automations"."workflow_executions" ("workspace_id","workflow_id","started_at" DESC NULLS LAST,"execution_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "automations_wf_exec_due" ON "automations"."workflow_executions" ("status","resume_at");--> statement-breakpoint
CREATE INDEX "automations_wf_exec_waiting_reply" ON "automations"."workflow_executions" ("workspace_id","contact_id","status","waiting_kind");--> statement-breakpoint
CREATE INDEX "automations_wf_referrals_workspace" ON "automations"."workflow_referrals" ("workspace_id");--> statement-breakpoint
CREATE INDEX "automations_workflows_workspace_newest" ON "automations"."workflows" ("workspace_id","created_at" DESC NULLS LAST,"workflow_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "automations_workflows_active_trigger" ON "automations"."workflows" ("workspace_id","status","trigger_type");