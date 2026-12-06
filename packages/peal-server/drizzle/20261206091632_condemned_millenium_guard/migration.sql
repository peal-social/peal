CREATE TABLE "api"."idempotency_keys" (
	"scope_key" text PRIMARY KEY,
	"request_hash" text NOT NULL,
	"status" text NOT NULL,
	"claim_token" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "idempotency_keys_expires_at" ON "api"."idempotency_keys" ("expires_at");