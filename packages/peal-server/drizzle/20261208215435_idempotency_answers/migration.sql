ALTER TABLE "api"."idempotency_keys" ADD COLUMN "workspace_id" text;--> statement-breakpoint
ALTER TABLE "api"."idempotency_keys" ADD COLUMN "answer" jsonb;--> statement-breakpoint
ALTER TABLE "api"."idempotency_keys" ADD COLUMN "answer_expires_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "idempotency_keys_workspace_id" ON "api"."idempotency_keys" ("workspace_id");--> statement-breakpoint
CREATE INDEX "idempotency_keys_answer_expires_at" ON "api"."idempotency_keys" ("answer_expires_at");