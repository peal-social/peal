CREATE TABLE "automations"."ad_rule_activity" (
	"activity_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"rule_id" text NOT NULL,
	"ad_account_id" text NOT NULL,
	"object_id" text NOT NULL,
	"level" text NOT NULL,
	"action" text NOT NULL,
	"status" text NOT NULL,
	"previous_state" jsonb,
	"applied_state" jsonb,
	"budget_raise_amount" integer NOT NULL,
	"budget_raise_percent" double precision NOT NULL,
	"reason" text,
	"executed_at" timestamp with time zone NOT NULL,
	"undone_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "automations"."ad_rules" (
	"rule_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"ad_account_id" text NOT NULL,
	"level" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"status" text NOT NULL,
	"version" integer NOT NULL,
	"spec" jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "automations_ad_rule_activity_workspace_newest" ON "automations"."ad_rule_activity" ("workspace_id","executed_at" DESC NULLS LAST,"activity_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "automations_ad_rule_activity_daily_raises" ON "automations"."ad_rule_activity" ("workspace_id","ad_account_id","status","executed_at");--> statement-breakpoint
CREATE INDEX "automations_ad_rules_workspace_created" ON "automations"."ad_rules" ("workspace_id","created_at" DESC NULLS LAST,"rule_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "automations_ad_rules_active" ON "automations"."ad_rules" ("status");