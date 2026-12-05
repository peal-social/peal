ALTER TABLE "inbox"."reviews" ADD COLUMN "platform" text DEFAULT 'googleBusiness' NOT NULL;--> statement-breakpoint
ALTER TABLE "inbox"."reviews" ADD COLUMN "recommendation_type" text;--> statement-breakpoint
ALTER TABLE "inbox"."reviews" ADD COLUMN "archived" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "inbox"."reviews" ADD COLUMN "replied" boolean DEFAULT false NOT NULL;