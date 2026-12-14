CREATE TABLE "auth"."api_key_secrets" (
	"workspace_id" text,
	"key_id" text,
	"sealed" text NOT NULL,
	"cipher_key_id" text NOT NULL,
	"saved_at" timestamp with time zone NOT NULL,
	CONSTRAINT "api_key_secrets_pkey" PRIMARY KEY("workspace_id","key_id")
);
