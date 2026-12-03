ALTER TABLE "analytics"."posts" ADD COLUMN "views" integer;--> statement-breakpoint
ALTER TABLE "analytics"."snapshots" ADD COLUMN "views" integer;--> statement-breakpoint
CREATE INDEX "posts_workspace_post" ON "analytics"."posts" ("workspace_id","post_id");