ALTER TABLE "analytics"."posts" ADD COLUMN "source" text DEFAULT 'peal' NOT NULL;--> statement-breakpoint
ALTER TABLE "analytics"."posts" ALTER COLUMN "post_id" DROP NOT NULL;