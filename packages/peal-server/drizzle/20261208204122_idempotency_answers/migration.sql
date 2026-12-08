ALTER TABLE "api"."idempotency_keys" ADD COLUMN "workspace_id" text;--> statement-breakpoint
ALTER TABLE "api"."idempotency_keys" ADD COLUMN "answer" jsonb;--> statement-breakpoint
CREATE INDEX "idempotency_keys_workspace_id" ON "api"."idempotency_keys" ("workspace_id");