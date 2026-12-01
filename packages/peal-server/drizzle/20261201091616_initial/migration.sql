CREATE SCHEMA "short_links";
--> statement-breakpoint
CREATE SCHEMA "audit_logs";
--> statement-breakpoint
CREATE SCHEMA "social_accounts";
--> statement-breakpoint
CREATE SCHEMA "media";
--> statement-breakpoint
CREATE SCHEMA "publishing";
--> statement-breakpoint
CREATE SCHEMA "legal";
--> statement-breakpoint
CREATE SCHEMA "notifications";
--> statement-breakpoint
CREATE SCHEMA "webhooks";
--> statement-breakpoint
CREATE SCHEMA "ads";
--> statement-breakpoint
CREATE SCHEMA "blogs";
--> statement-breakpoint
CREATE SCHEMA "analytics";
--> statement-breakpoint
CREATE SCHEMA "assistant";
--> statement-breakpoint
CREATE SCHEMA "inbox";
--> statement-breakpoint
CREATE SCHEMA "platforms";
--> statement-breakpoint
CREATE SCHEMA "api";
--> statement-breakpoint
CREATE SCHEMA "auth";
--> statement-breakpoint
CREATE TABLE "short_links"."clicks" (
	"code" text,
	"day" date,
	"clicks" integer NOT NULL,
	CONSTRAINT "clicks_pkey" PRIMARY KEY("code","day")
);
--> statement-breakpoint
CREATE TABLE "short_links"."links" (
	"code" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"social_account_id" text NOT NULL,
	"post_id" text NOT NULL,
	"target_id" text NOT NULL,
	"part" integer NOT NULL,
	"destination" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"disabled" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_logs"."logs" (
	"id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"day" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"action" text NOT NULL,
	"result" text NOT NULL,
	"reason" text,
	"surface" text NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" text NOT NULL,
	"targets" jsonb NOT NULL,
	"request_id" text
);
--> statement-breakpoint
CREATE TABLE "audit_logs"."staff_entries" (
	"id" text PRIMARY KEY,
	"day" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"staff_id" text NOT NULL,
	"action" text NOT NULL,
	"reason" text,
	"result" text NOT NULL,
	"refusal" text,
	"surface" text NOT NULL,
	"targets" jsonb NOT NULL,
	"target_ids" text[] NOT NULL,
	"request_id" text
);
--> statement-breakpoint
CREATE TABLE "social_accounts"."accounts" (
	"account_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"platform" text NOT NULL,
	"held" text NOT NULL,
	"platform_account_id" text
);
--> statement-breakpoint
CREATE TABLE "social_accounts"."data_deletions" (
	"code" text PRIMARY KEY,
	"app" text NOT NULL,
	"accounts_removed" integer NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "social_accounts"."mastodon_apps" (
	"instance" text,
	"redirect_uri" text,
	"client_id" text NOT NULL,
	"sealed_secret" text NOT NULL,
	"scopes" text NOT NULL,
	CONSTRAINT "mastodon_apps_pkey" PRIMARY KEY("instance","redirect_uri")
);
--> statement-breakpoint
CREATE TABLE "social_accounts"."sign_ins" (
	"key" text PRIMARY KEY,
	"sealed" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "social_accounts"."tokens" (
	"account_id" text,
	"generation" integer,
	"platform" text NOT NULL,
	"sealed" text NOT NULL,
	"key_id" text NOT NULL,
	"source" text NOT NULL,
	"saved_at" timestamp with time zone NOT NULL,
	CONSTRAINT "tokens_pkey" PRIMARY KEY("account_id","generation")
);
--> statement-breakpoint
CREATE TABLE "media"."assets" (
	"asset_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"content_type" text NOT NULL,
	"byte_size" bigint NOT NULL,
	"status" text NOT NULL,
	"ai_generated" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"file_name" text
);
--> statement-breakpoint
CREATE TABLE "media"."folder" (
	"singleton" boolean PRIMARY KEY DEFAULT true,
	"id" text NOT NULL,
	"epoch" bigint DEFAULT 0 NOT NULL,
	"claimed_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"orphan_cursor" text,
	CONSTRAINT "folder_singleton" CHECK ("singleton")
);
--> statement-breakpoint
CREATE TABLE "publishing"."claims" (
	"claim_id" text PRIMARY KEY,
	"round" integer NOT NULL,
	"held" boolean NOT NULL
);
--> statement-breakpoint
CREATE TABLE "publishing"."posts" (
	"post_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"status" text NOT NULL,
	"result" text,
	"scheduled_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"targets" jsonb DEFAULT '[]' NOT NULL,
	"social_account_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"tag_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"queue_id" text
);
--> statement-breakpoint
CREATE TABLE "legal"."connections" (
	"id" text PRIMARY KEY,
	"at" timestamp with time zone NOT NULL,
	"address" text,
	"protocol" text NOT NULL,
	"signed_in_with" text NOT NULL,
	"key_id" text,
	"user_id" text,
	"impersonated_by" text,
	"workspace_id" text
);
--> statement-breakpoint
CREATE TABLE "legal"."holds" (
	"user_id" text PRIMARY KEY,
	"email" text NOT NULL,
	"closed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "legal"."keys" (
	"subject" text PRIMARY KEY,
	"key" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "legal"."requests" (
	"request_id" text PRIMARY KEY,
	"answered_at" timestamp with time zone NOT NULL,
	"staff_id" text NOT NULL,
	"authority" text NOT NULL,
	"reference" text NOT NULL,
	"legal_basis" text NOT NULL,
	"subject" jsonb NOT NULL,
	"covers" jsonb NOT NULL,
	"since" timestamp with time zone,
	"until" timestamp with time zone,
	"accounts" integer,
	"connections" integer
);
--> statement-breakpoint
CREATE TABLE "notifications"."notices" (
	"notice_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"kind" jsonb NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"resolved" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications"."readers" (
	"notice_id" text,
	"user_id" text,
	"issued_at" timestamp with time zone NOT NULL,
	"read" boolean DEFAULT false NOT NULL,
	CONSTRAINT "readers_pkey" PRIMARY KEY("notice_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "webhooks"."deliveries" (
	"delivery_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"endpoint_id" text NOT NULL,
	"event_id" text NOT NULL,
	"type" text NOT NULL,
	"resource_id" text NOT NULL,
	"status" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"row" jsonb NOT NULL,
	"seq" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "webhooks"."header_values" (
	"set_id" text,
	"position" integer,
	"endpoint_id" text NOT NULL,
	"name" text NOT NULL,
	"origin" text NOT NULL,
	"sealed" text NOT NULL,
	"key_id" text NOT NULL,
	"recorded" boolean NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "header_values_pkey" PRIMARY KEY("set_id","position")
);
--> statement-breakpoint
CREATE TABLE "webhooks"."send_counts" (
	"workspace_id" text,
	"kind" text,
	"hour" timestamp with time zone,
	"sent" integer NOT NULL,
	CONSTRAINT "send_counts_pkey" PRIMARY KEY("workspace_id","kind","hour")
);
--> statement-breakpoint
CREATE TABLE "webhooks"."signing_secrets" (
	"secret_id" text PRIMARY KEY,
	"endpoint_id" text NOT NULL,
	"sealed" text NOT NULL,
	"key_id" text NOT NULL,
	"recorded" boolean NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ads"."accounts" (
	"ad_account_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"network_account_id" text NOT NULL,
	"connection_id" text NOT NULL,
	"name" text NOT NULL,
	"currency" text NOT NULL,
	"time_zone" text NOT NULL,
	"status" text NOT NULL,
	"connected" boolean NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ads"."boosts" (
	"boost_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"ad_account_id" text NOT NULL,
	"post_id" text NOT NULL,
	"status" text NOT NULL,
	"committed" integer NOT NULL,
	"currency" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"requested_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ads"."campaigns" (
	"ad_account_id" text,
	"campaign_id" text,
	"name" text NOT NULL,
	"status" text NOT NULL,
	CONSTRAINT "campaigns_pkey" PRIMARY KEY("ad_account_id","campaign_id")
);
--> statement-breakpoint
CREATE TABLE "ads"."facts" (
	"ad_account_id" text PRIMARY KEY,
	"spend_cap" bigint,
	"amount_spent" bigint,
	"read_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ads"."insight_days" (
	"ad_account_id" text,
	"object_id" text,
	"day" text,
	"spend" integer NOT NULL,
	"impressions" integer NOT NULL,
	"reach" integer,
	"clicks" integer NOT NULL,
	"results" integer,
	CONSTRAINT "insight_days_pkey" PRIMARY KEY("ad_account_id","object_id","day")
);
--> statement-breakpoint
CREATE TABLE "ads"."listings" (
	"id" serial PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"connection_id" text NOT NULL,
	"network" text NOT NULL,
	"taken_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ads"."sweeps" (
	"ad_account_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"next_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "blogs"."article_files" (
	"article_id" text,
	"asset_id" text,
	CONSTRAINT "article_files_pkey" PRIMARY KEY("article_id","asset_id")
);
--> statement-breakpoint
CREATE TABLE "blogs"."articles" (
	"article_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"social_account_id" text NOT NULL,
	"platform" text NOT NULL,
	"title" text NOT NULL,
	"staged_title" text,
	"status" text NOT NULL,
	"scheduled_at" timestamp with time zone,
	"unpublished" boolean NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "blogs"."site_files" (
	"social_account_id" text,
	"asset_id" text,
	"site_media_id" text NOT NULL,
	"url" text NOT NULL,
	CONSTRAINT "site_files_pkey" PRIMARY KEY("social_account_id","asset_id")
);
--> statement-breakpoint
CREATE TABLE "analytics"."days" (
	"social_account_id" text,
	"day" text,
	"followers" integer,
	"following" integer,
	"posts" integer,
	"views" integer,
	"reach" integer,
	CONSTRAINT "days_pkey" PRIMARY KEY("social_account_id","day")
);
--> statement-breakpoint
CREATE TABLE "analytics"."erased_workspaces" (
	"workspace_id" text PRIMARY KEY
);
--> statement-breakpoint
CREATE TABLE "analytics"."posts" (
	"target_id" text PRIMARY KEY,
	"post_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"social_account_id" text NOT NULL,
	"platform" text NOT NULL,
	"platform_post_id" text NOT NULL,
	"permalink" text,
	"published_at" timestamp with time zone NOT NULL,
	"untracked" text,
	"refreshed_at" timestamp with time zone,
	"held" boolean DEFAULT true NOT NULL,
	"likes" integer,
	"comments" integer,
	"shares" integer,
	"quotes" integer,
	"impressions" integer,
	"clicks" integer,
	"reach" integer,
	"saves" integer
);
--> statement-breakpoint
CREATE TABLE "analytics"."reads" (
	"claim" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"day" text NOT NULL,
	"month" text NOT NULL,
	"round" integer NOT NULL,
	"held" boolean NOT NULL,
	"metered" boolean NOT NULL
);
--> statement-breakpoint
CREATE TABLE "analytics"."snapshots" (
	"target_id" text,
	"at" timestamp with time zone,
	"likes" integer,
	"comments" integer,
	"shares" integer,
	"quotes" integer,
	"impressions" integer,
	"clicks" integer,
	"reach" integer,
	"saves" integer,
	CONSTRAINT "snapshots_pkey" PRIMARY KEY("target_id","at")
);
--> statement-breakpoint
CREATE TABLE "analytics"."social_accounts" (
	"social_account_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"platform" text NOT NULL,
	"left" boolean DEFAULT false NOT NULL,
	"refreshed_at" timestamp with time zone,
	"followers" integer,
	"following" integer,
	"posts" integer,
	"counted" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assistant"."keys" (
	"workspace_id" text,
	"provider" text,
	"generation" integer,
	"sealed" text NOT NULL,
	"key_id" text NOT NULL,
	"saved_at" timestamp with time zone NOT NULL,
	CONSTRAINT "keys_pkey" PRIMARY KEY("workspace_id","provider","generation")
);
--> statement-breakpoint
CREATE TABLE "inbox"."comment_marks" (
	"comment_id" text PRIMARY KEY,
	"answered" boolean NOT NULL,
	"archived" boolean NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inbox"."comments" (
	"comment_id" text PRIMARY KEY,
	"thread_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"social_account_id" text NOT NULL,
	"platform_comment_id" text NOT NULL,
	"parent_id" text,
	"author" jsonb,
	"author_key" text,
	"from_social_account" boolean NOT NULL,
	"text" text NOT NULL,
	"permalink" text,
	"written_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"shown" boolean NOT NULL,
	"expired_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "inbox"."conversations" (
	"conversation_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"social_account_id" text NOT NULL,
	"platform" text NOT NULL,
	"platform_conversation_id" text NOT NULL,
	"participants" jsonb NOT NULL,
	"request" boolean NOT NULL,
	"revision" text,
	"last_message_at" timestamp with time zone NOT NULL,
	"last_from_others_at" timestamp with time zone,
	"unlisted_at" timestamp with time zone,
	"read_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "inbox"."mailboxes" (
	"social_account_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"platform" text NOT NULL,
	"since" timestamp with time zone NOT NULL,
	"next_read_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inbox"."matches" (
	"automation_id" text,
	"comment_id" text,
	"outcome" jsonb NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "matches_pkey" PRIMARY KEY("automation_id","comment_id")
);
--> statement-breakpoint
CREATE TABLE "inbox"."messages" (
	"conversation_id" text,
	"platform_message_id" text,
	"from_social_account" boolean NOT NULL,
	"sender_id" text,
	"text" text NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	"files" integer NOT NULL,
	CONSTRAINT "messages_pkey" PRIMARY KEY("conversation_id","platform_message_id")
);
--> statement-breakpoint
CREATE TABLE "inbox"."review_doubts" (
	"reply_id" text PRIMARY KEY,
	"review_id" text NOT NULL,
	"social_account_id" text NOT NULL,
	"text" text NOT NULL,
	"since" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inbox"."review_locations" (
	"social_account_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"next_read_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inbox"."reviews" (
	"review_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"social_account_id" text NOT NULL,
	"platform_review_id" text NOT NULL,
	"reviewer" text,
	"stars" integer,
	"text" text NOT NULL,
	"photos" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"location_reply" text
);
--> statement-breakpoint
CREATE TABLE "inbox"."threads" (
	"thread_id" text PRIMARY KEY,
	"workspace_id" text NOT NULL,
	"social_account_id" text NOT NULL,
	"platform" text NOT NULL,
	"post_id" text NOT NULL,
	"platform_post_id" text NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	"next_read_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "platforms"."call_notes" (
	"idempotency_key" text PRIMARY KEY,
	"note" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platforms"."quota_days" (
	"bucket" text,
	"day" text,
	"units" integer NOT NULL,
	CONSTRAINT "quota_days_pkey" PRIMARY KEY("bucket","day")
);
--> statement-breakpoint
CREATE TABLE "api"."rate_windows" (
	"subject" text,
	"window" timestamp with time zone,
	"count" integer NOT NULL,
	CONSTRAINT "rate_windows_pkey" PRIMARY KEY("subject","window")
);
--> statement-breakpoint
CREATE TABLE "api"."workspace_limits" (
	"workspace_id" text PRIMARY KEY,
	"per_minute" integer NOT NULL,
	"reason" text NOT NULL,
	"set_by" text NOT NULL,
	"set_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth"."account" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth"."device_code" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
	"device_code" text NOT NULL,
	"user_code" text NOT NULL,
	"user_id" text,
	"expires_at" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"last_polled_at" timestamp with time zone,
	"polling_interval" integer,
	"client_id" text,
	"scope" text,
	"resources" text[],
	"oauth_client_id" text
);
--> statement-breakpoint
CREATE TABLE "auth"."jwks" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
	"public_key" text NOT NULL,
	"private_key" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone,
	"alg" text,
	"crv" text
);
--> statement-breakpoint
CREATE TABLE "auth"."oauth_access_token" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
	"token" text UNIQUE,
	"client_id" text NOT NULL,
	"session_id" uuid,
	"user_id" uuid,
	"reference_id" text,
	"authorization_code_id" text,
	"resources" text[],
	"requested_user_info_claims" text[],
	"refresh_id" uuid,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone,
	"revoked" timestamp with time zone,
	"confirmation" jsonb,
	"scopes" text[] NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth"."oauth_client" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
	"client_id" text NOT NULL UNIQUE,
	"client_secret" text,
	"client_discovery_id" text,
	"disabled" boolean DEFAULT false,
	"skip_consent" boolean,
	"enable_end_session" boolean,
	"subject_type" text,
	"scopes" text[],
	"client_credentials_scopes" text[] DEFAULT '{}'::text[],
	"user_id" uuid,
	"created_at" timestamp with time zone,
	"updated_at" timestamp with time zone,
	"name" text,
	"uri" text,
	"icon" text,
	"contacts" text[],
	"tos" text,
	"policy" text,
	"software_id" text,
	"software_version" text,
	"software_statement" text,
	"redirect_uris" text[] NOT NULL,
	"post_logout_redirect_uris" text[],
	"backchannel_logout_uri" text,
	"backchannel_logout_session_required" boolean,
	"token_endpoint_auth_method" text,
	"application_type" text,
	"jwks" text,
	"jwks_uri" text,
	"grant_types" text[],
	"response_types" text[],
	"require_pkce" boolean,
	"dpop_bound_access_tokens" boolean DEFAULT false,
	"reference_id" text,
	"metadata" jsonb
);
--> statement-breakpoint
CREATE TABLE "auth"."oauth_client_assertion" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth"."oauth_client_resource" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
	"client_id" text NOT NULL,
	"resource_id" text NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "auth"."oauth_consent" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
	"client_id" text NOT NULL,
	"user_id" uuid,
	"reference_id" text,
	"resources" text[],
	"requested_user_info_claims" text[],
	"scopes" text[] NOT NULL,
	"created_at" timestamp with time zone,
	"updated_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "auth"."oauth_refresh_token" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
	"token" text NOT NULL UNIQUE,
	"client_id" text NOT NULL,
	"session_id" uuid,
	"user_id" uuid NOT NULL,
	"reference_id" text,
	"authorization_code_id" text,
	"resources" text[],
	"requested_user_info_claims" text[],
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone,
	"revoked" timestamp with time zone,
	"rotated_at" timestamp with time zone,
	"rotation_replay_response" text,
	"rotation_replay_expires_at" timestamp with time zone,
	"auth_time" timestamp with time zone,
	"confirmation" jsonb,
	"scopes" text[] NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth"."oauth_resource" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
	"identifier" text NOT NULL UNIQUE,
	"name" text NOT NULL,
	"access_token_ttl" integer,
	"refresh_token_ttl" integer,
	"signing_algorithm" text,
	"signing_key_id" text,
	"allowed_scopes" text[],
	"custom_claims" jsonb,
	"dpop_bound_access_tokens_required" boolean DEFAULT false,
	"disabled" boolean DEFAULT false,
	"created_at" timestamp with time zone,
	"updated_at" timestamp with time zone,
	"policy_version" integer DEFAULT 1,
	"metadata" jsonb
);
--> statement-breakpoint
CREATE TABLE "auth"."session" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
	"expires_at" timestamp with time zone NOT NULL,
	"token" text NOT NULL UNIQUE,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" uuid NOT NULL,
	"impersonated_by" text,
	"active_workspace_id" text
);
--> statement-breakpoint
CREATE TABLE "auth"."two_factor" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
	"secret" text NOT NULL,
	"backup_codes" text NOT NULL,
	"user_id" uuid NOT NULL,
	"verified" boolean DEFAULT true,
	"failed_verification_count" integer DEFAULT 0,
	"locked_until" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "auth"."user" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
	"name" text NOT NULL,
	"email" text NOT NULL UNIQUE,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"role" text,
	"banned" boolean DEFAULT false,
	"ban_reason" text,
	"ban_expires" timestamp with time zone,
	"two_factor_enabled" boolean DEFAULT false,
	"locale" text DEFAULT 'en',
	"measurement" text,
	"measurement_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "auth"."verification" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth"."storage" (
	"key" text PRIMARY KEY,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "links_workspace_newest" ON "short_links"."links" ("workspace_id","created_at" DESC NULLS LAST,"code" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "links_post_id" ON "short_links"."links" ("post_id");--> statement-breakpoint
CREATE INDEX "links_social_account_id" ON "short_links"."links" ("social_account_id");--> statement-breakpoint
CREATE INDEX "logs_workspace_newest" ON "audit_logs"."logs" ("workspace_id","occurred_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "logs_workspace_action" ON "audit_logs"."logs" ("workspace_id","action");--> statement-breakpoint
CREATE INDEX "logs_workspace_actor" ON "audit_logs"."logs" ("workspace_id","actor_id");--> statement-breakpoint
CREATE INDEX "logs_day" ON "audit_logs"."logs" ("day");--> statement-breakpoint
CREATE INDEX "staff_entries_newest" ON "audit_logs"."staff_entries" ("occurred_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "staff_entries_staff" ON "audit_logs"."staff_entries" ("staff_id");--> statement-breakpoint
CREATE INDEX "staff_entries_targets" ON "audit_logs"."staff_entries" USING gin ("target_ids");--> statement-breakpoint
CREATE INDEX "staff_entries_day" ON "audit_logs"."staff_entries" ("day");--> statement-breakpoint
CREATE INDEX "accounts_workspace" ON "social_accounts"."accounts" ("workspace_id","held");--> statement-breakpoint
CREATE INDEX "accounts_platform_account" ON "social_accounts"."accounts" ("platform","platform_account_id");--> statement-breakpoint
CREATE INDEX "sign_ins_expires" ON "social_accounts"."sign_ins" ("expires_at");--> statement-breakpoint
CREATE INDEX "assets_workspace_newest" ON "media"."assets" ("workspace_id","created_at" DESC NULLS LAST,"asset_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "posts_workspace_newest" ON "publishing"."posts" ("workspace_id","created_at" DESC NULLS LAST,"post_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "posts_workspace_time" ON "publishing"."posts" ("workspace_id","scheduled_at","post_id");--> statement-breakpoint
CREATE INDEX "posts_due" ON "publishing"."posts" ("scheduled_at","post_id") WHERE "status" = 'scheduled';--> statement-breakpoint
CREATE INDEX "posts_social_accounts" ON "publishing"."posts" USING gin ("social_account_ids");--> statement-breakpoint
CREATE INDEX "posts_tags" ON "publishing"."posts" USING gin ("tag_ids");--> statement-breakpoint
CREATE INDEX "connections_user" ON "legal"."connections" ("user_id","at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "connections_workspace" ON "legal"."connections" ("workspace_id","at");--> statement-breakpoint
CREATE INDEX "connections_at" ON "legal"."connections" ("at");--> statement-breakpoint
CREATE INDEX "holds_email" ON "legal"."holds" ("email","closed_at");--> statement-breakpoint
CREATE INDEX "requests_newest" ON "legal"."requests" ("answered_at" DESC NULLS LAST,"request_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "notices_workspace" ON "notifications"."notices" ("workspace_id");--> statement-breakpoint
CREATE INDEX "readers_user_newest" ON "notifications"."readers" ("user_id","issued_at" DESC NULLS LAST,"notice_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "deliveries_workspace_newest" ON "webhooks"."deliveries" ("workspace_id","created_at" DESC NULLS LAST,"delivery_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "header_values_endpoint" ON "webhooks"."header_values" ("endpoint_id");--> statement-breakpoint
CREATE INDEX "send_counts_hour" ON "webhooks"."send_counts" ("hour");--> statement-breakpoint
CREATE INDEX "signing_secrets_endpoint" ON "webhooks"."signing_secrets" ("endpoint_id");--> statement-breakpoint
CREATE INDEX "accounts_workspace" ON "ads"."accounts" ("workspace_id","ad_account_id");--> statement-breakpoint
CREATE INDEX "accounts_network_account" ON "ads"."accounts" ("network_account_id");--> statement-breakpoint
CREATE INDEX "boosts_workspace_newest" ON "ads"."boosts" ("workspace_id","requested_at" DESC NULLS LAST,"boost_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "insight_days_day" ON "ads"."insight_days" ("day");--> statement-breakpoint
CREATE INDEX "listings_taken" ON "ads"."listings" ("taken_at");--> statement-breakpoint
CREATE INDEX "sweeps_due" ON "ads"."sweeps" ("next_at");--> statement-breakpoint
CREATE INDEX "article_files_asset" ON "blogs"."article_files" ("asset_id");--> statement-breakpoint
CREATE INDEX "articles_workspace_newest" ON "blogs"."articles" ("workspace_id","created_at" DESC NULLS LAST,"article_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "posts_workspace_published" ON "analytics"."posts" ("workspace_id","published_at","target_id");--> statement-breakpoint
CREATE INDEX "posts_social_account_published" ON "analytics"."posts" ("social_account_id","published_at");--> statement-breakpoint
CREATE INDEX "posts_platform_post" ON "analytics"."posts" ("social_account_id","platform_post_id");--> statement-breakpoint
CREATE INDEX "posts_platform_published" ON "analytics"."posts" ("platform","published_at");--> statement-breakpoint
CREATE INDEX "reads_workspace_day" ON "analytics"."reads" ("workspace_id","day");--> statement-breakpoint
CREATE INDEX "social_accounts_workspace" ON "analytics"."social_accounts" ("workspace_id");--> statement-breakpoint
CREATE INDEX "comments_thread_newest" ON "inbox"."comments" ("thread_id","written_at" DESC NULLS LAST,"comment_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "comments_workspace" ON "inbox"."comments" ("workspace_id");--> statement-breakpoint
CREATE INDEX "comments_social_account" ON "inbox"."comments" ("social_account_id");--> statement-breakpoint
CREATE INDEX "conversations_workspace_latest" ON "inbox"."conversations" ("workspace_id","last_message_at" DESC NULLS LAST,"conversation_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "conversations_social_account" ON "inbox"."conversations" ("social_account_id");--> statement-breakpoint
CREATE INDEX "mailboxes_due" ON "inbox"."mailboxes" ("next_read_at");--> statement-breakpoint
CREATE INDEX "matches_latest" ON "inbox"."matches" ("automation_id","at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "messages_latest" ON "inbox"."messages" ("conversation_id","sent_at" DESC NULLS LAST,"platform_message_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "messages_sent" ON "inbox"."messages" ("sent_at");--> statement-breakpoint
CREATE INDEX "review_doubts_social_account" ON "inbox"."review_doubts" ("social_account_id");--> statement-breakpoint
CREATE INDEX "review_locations_due" ON "inbox"."review_locations" ("next_read_at");--> statement-breakpoint
CREATE INDEX "reviews_social_account" ON "inbox"."reviews" ("social_account_id");--> statement-breakpoint
CREATE INDEX "reviews_updated" ON "inbox"."reviews" ("updated_at");--> statement-breakpoint
CREATE INDEX "threads_due" ON "inbox"."threads" ("next_read_at");--> statement-breakpoint
CREATE INDEX "threads_workspace_newest" ON "inbox"."threads" ("workspace_id","published_at" DESC NULLS LAST,"thread_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "call_notes_expires" ON "platforms"."call_notes" ("expires_at");--> statement-breakpoint
CREATE INDEX "rate_windows_window" ON "api"."rate_windows" ("window");--> statement-breakpoint
CREATE INDEX "account_userId_idx" ON "auth"."account" ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "deviceCode_deviceCode_uidx" ON "auth"."device_code" ("device_code");--> statement-breakpoint
CREATE UNIQUE INDEX "deviceCode_userCode_uidx" ON "auth"."device_code" ("user_code");--> statement-breakpoint
CREATE INDEX "oauthAccessToken_clientId_idx" ON "auth"."oauth_access_token" ("client_id");--> statement-breakpoint
CREATE INDEX "oauthAccessToken_sessionId_idx" ON "auth"."oauth_access_token" ("session_id");--> statement-breakpoint
CREATE INDEX "oauthAccessToken_userId_idx" ON "auth"."oauth_access_token" ("user_id");--> statement-breakpoint
CREATE INDEX "oauthAccessToken_authorizationCodeId_idx" ON "auth"."oauth_access_token" ("authorization_code_id");--> statement-breakpoint
CREATE INDEX "oauthAccessToken_refreshId_idx" ON "auth"."oauth_access_token" ("refresh_id");--> statement-breakpoint
CREATE INDEX "oauthClient_userId_idx" ON "auth"."oauth_client" ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "oauthClientResource_clientId_resourceId_uidx" ON "auth"."oauth_client_resource" ("client_id","resource_id");--> statement-breakpoint
CREATE INDEX "oauthClientResource_clientId_idx" ON "auth"."oauth_client_resource" ("client_id");--> statement-breakpoint
CREATE INDEX "oauthClientResource_resourceId_idx" ON "auth"."oauth_client_resource" ("resource_id");--> statement-breakpoint
CREATE INDEX "oauthConsent_clientId_idx" ON "auth"."oauth_consent" ("client_id");--> statement-breakpoint
CREATE INDEX "oauthConsent_userId_idx" ON "auth"."oauth_consent" ("user_id");--> statement-breakpoint
CREATE INDEX "oauthRefreshToken_clientId_idx" ON "auth"."oauth_refresh_token" ("client_id");--> statement-breakpoint
CREATE INDEX "oauthRefreshToken_sessionId_idx" ON "auth"."oauth_refresh_token" ("session_id");--> statement-breakpoint
CREATE INDEX "oauthRefreshToken_userId_idx" ON "auth"."oauth_refresh_token" ("user_id");--> statement-breakpoint
CREATE INDEX "oauthRefreshToken_authorizationCodeId_idx" ON "auth"."oauth_refresh_token" ("authorization_code_id");--> statement-breakpoint
CREATE INDEX "session_userId_idx" ON "auth"."session" ("user_id");--> statement-breakpoint
CREATE INDEX "twoFactor_secret_idx" ON "auth"."two_factor" ("secret");--> statement-breakpoint
CREATE INDEX "twoFactor_userId_idx" ON "auth"."two_factor" ("user_id");--> statement-breakpoint
CREATE INDEX "verification_identifier_idx" ON "auth"."verification" ("identifier");--> statement-breakpoint
CREATE INDEX "storage_expires_at" ON "auth"."storage" ("expires_at");--> statement-breakpoint
ALTER TABLE "analytics"."days" ADD CONSTRAINT "days_social_account_id_social_accounts_social_account_id_fkey" FOREIGN KEY ("social_account_id") REFERENCES "analytics"."social_accounts"("social_account_id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "analytics"."snapshots" ADD CONSTRAINT "snapshots_target_id_posts_target_id_fkey" FOREIGN KEY ("target_id") REFERENCES "analytics"."posts"("target_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "auth"."account" ADD CONSTRAINT "account_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "auth"."oauth_access_token" ADD CONSTRAINT "oauth_access_token_client_id_oauth_client_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "auth"."oauth_client"("client_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "auth"."oauth_access_token" ADD CONSTRAINT "oauth_access_token_session_id_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "auth"."session"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "auth"."oauth_access_token" ADD CONSTRAINT "oauth_access_token_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "auth"."oauth_access_token" ADD CONSTRAINT "oauth_access_token_refresh_id_oauth_refresh_token_id_fkey" FOREIGN KEY ("refresh_id") REFERENCES "auth"."oauth_refresh_token"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "auth"."oauth_client" ADD CONSTRAINT "oauth_client_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "auth"."oauth_client_resource" ADD CONSTRAINT "oauth_client_resource_client_id_oauth_client_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "auth"."oauth_client"("client_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "auth"."oauth_client_resource" ADD CONSTRAINT "oauth_client_resource_dn2L1gs9Dolm_fkey" FOREIGN KEY ("resource_id") REFERENCES "auth"."oauth_resource"("identifier") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "auth"."oauth_consent" ADD CONSTRAINT "oauth_consent_client_id_oauth_client_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "auth"."oauth_client"("client_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "auth"."oauth_consent" ADD CONSTRAINT "oauth_consent_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "auth"."oauth_refresh_token" ADD CONSTRAINT "oauth_refresh_token_client_id_oauth_client_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "auth"."oauth_client"("client_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "auth"."oauth_refresh_token" ADD CONSTRAINT "oauth_refresh_token_session_id_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "auth"."session"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "auth"."oauth_refresh_token" ADD CONSTRAINT "oauth_refresh_token_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "auth"."session" ADD CONSTRAINT "session_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "auth"."two_factor" ADD CONSTRAINT "two_factor_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."user"("id") ON DELETE CASCADE;