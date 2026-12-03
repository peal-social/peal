ALTER TABLE "inbox"."threads" ADD COLUMN "is_ad" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "inbox"."threads" ADD COLUMN "ad_id" text;--> statement-breakpoint
ALTER TABLE "inbox"."threads" ALTER COLUMN "post_id" DROP NOT NULL;--> statement-breakpoint
CREATE INDEX "threads_account_platform_post" ON "inbox"."threads" ("social_account_id","platform_post_id");--> statement-breakpoint
CREATE INDEX "threads_workspace_ad" ON "inbox"."threads" ("workspace_id","ad_id");