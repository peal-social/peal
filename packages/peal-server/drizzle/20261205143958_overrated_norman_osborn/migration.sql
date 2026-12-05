CREATE TABLE "inbox"."contact_channels" (
	"workspace_id" text,
	"platform" text,
	"platform_user_id" text,
	"contact_id" text NOT NULL,
	"social_account_id" text,
	"handle" text NOT NULL,
	"display_name" text,
	"linked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "contact_channels_pkey" PRIMARY KEY("workspace_id","platform","platform_user_id")
);
--> statement-breakpoint
CREATE TABLE "inbox"."contact_field_values" (
	"contact_id" text,
	"slug" text,
	"workspace_id" text NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "contact_field_values_pkey" PRIMARY KEY("contact_id","slug")
);
--> statement-breakpoint
CREATE TABLE "inbox"."contacts" (
	"contact_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"display_name" text,
	"email" text,
	"phone" text,
	"notes" text,
	"tags" jsonb NOT NULL,
	"is_subscribed" boolean DEFAULT true NOT NULL,
	"last_interaction_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inbox"."custom_field_definitions" (
	"field_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"type" text NOT NULL,
	"description" text,
	"options" jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "contact_channels_contact" ON "inbox"."contact_channels" ("contact_id");--> statement-breakpoint
CREATE INDEX "contact_channels_social_account" ON "inbox"."contact_channels" ("social_account_id");--> statement-breakpoint
CREATE INDEX "contact_field_values_workspace_slug" ON "inbox"."contact_field_values" ("workspace_id","slug");--> statement-breakpoint
CREATE INDEX "contacts_workspace_updated" ON "inbox"."contacts" ("workspace_id","last_interaction_at" DESC NULLS LAST,"contact_id" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "custom_field_definitions_workspace_slug" ON "inbox"."custom_field_definitions" ("workspace_id","slug");