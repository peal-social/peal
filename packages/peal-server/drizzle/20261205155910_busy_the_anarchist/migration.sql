CREATE TABLE "automations"."approvals" (
	"approval_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"automation_id" text NOT NULL,
	"run_id" text NOT NULL,
	"step_index" integer NOT NULL,
	"action_type" text NOT NULL,
	"title" text NOT NULL,
	"summary" text,
	"status" text NOT NULL,
	"decided_by" text,
	"decision_reason" text,
	"remaining_steps" jsonb NOT NULL,
	"facts" jsonb NOT NULL,
	"subject_id" text,
	"expires_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "automations"."templates" (
	"template_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"category" text NOT NULL,
	"kind" text NOT NULL,
	"spec" jsonb NOT NULL,
	"tags" jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "automations_approvals_automation_newest" ON "automations"."approvals" ("workspace_id","automation_id","created_at" DESC NULLS LAST,"approval_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "automations_approvals_pending_expiry" ON "automations"."approvals" ("status","expires_at");--> statement-breakpoint
CREATE INDEX "automations_templates_workspace_newest" ON "automations"."templates" ("workspace_id","created_at" DESC NULLS LAST,"template_id" DESC NULLS LAST);