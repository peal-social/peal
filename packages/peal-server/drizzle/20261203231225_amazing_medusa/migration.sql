CREATE TABLE "social_accounts"."oauth_apps" (
	"id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"platform" text NOT NULL,
	"name" text NOT NULL,
	"client_id" text NOT NULL,
	"sealed_client_secret" text NOT NULL,
	"redirect_uri" text,
	"scopes" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "oauth_apps_workspace" ON "social_accounts"."oauth_apps" ("workspace_id","platform");