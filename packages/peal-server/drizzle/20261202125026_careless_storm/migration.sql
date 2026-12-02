CREATE TABLE "webhooks"."endpoint_origins" (
	"endpoint_id" text PRIMARY KEY,
	"origin" text NOT NULL,
	"version" integer
);
--> statement-breakpoint
ALTER TABLE "webhooks"."header_values" ADD COLUMN "version" integer;--> statement-breakpoint
ALTER TABLE "webhooks"."signing_secrets" ADD COLUMN "version" integer;