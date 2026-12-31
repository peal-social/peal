import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";
import { OperationalStoreError } from "./OperationalStoreTypes.ts";

/**
 * PostgreSQL operational tables and sentinel indexes required for readiness probes.
 * Kept in lockstep with `ensureOperationalTables` and `packages/server/src/db/schema.ts`.
 */
export const REQUIRED_OPERATIONAL_RELATIONS: readonly string[] = [
  "peal_workspace_memberships",
  "peal_api_keys",
  "peal_oauth_tokens",
  "peal_scheduled_jobs",
  "peal_publish_fingerprints",
  "peal_developer_logs",
  "peal_audit_events",
  "peal_enterprise_saml",
  "peal_enterprise_scim",
  "peal_oauth_apps",
  "peal_webhook_deliveries",
  "peal_webhook_endpoints",
  "peal_visitor_tokens",
  "peal_stripe_events",
  "peal_byo_x_apps",
  "peal_oauth_states",
  "peal_workspace_billing",
  "peal_token_health_alerts",
  "peal_media_assets",
  "peal_domain_sync_marks",
  "peal_mail_allowances",
  "peal_job_turns",
  "peal_analytics_opt_outs",
  "peal_meta_deletion_requests",
  "peal_writer",
  "idx_peal_enterprise_scim_token",
  "idx_peal_scheduled_jobs_running_lease",
];

/**
 * Creates the single row table that says which server may write (`WriterFence`). A server claims the
 * database before it creates or loads anything else, so this table comes before the others.
 */
export const ensureWriterTable = (
  sql: SqlClient,
): Effect.Effect<void, Schema.SchemaError | SqlError.SqlError> =>
  Effect.gen(function* () {
    const maybeTable = yield* SqlSchema.findOneOption({
      Request: Schema.Void,
      Result: Schema.Struct({ ready: Schema.Boolean }),
      execute: () => sql`SELECT to_regclass('peal_writer') IS NOT NULL AS ready`,
    })(undefined);
    if (Option.isSome(maybeTable) && maybeTable.value.ready) {
      return;
    }

    yield* sql.withTransaction(
      Effect.gen(function* () {
        // Two servers that create the same table at once would fail one of them.
        yield* sql`SELECT pg_advisory_xact_lock(hashtextextended('peal_ensure_writer_table', 0))`;
        yield* sql`
          CREATE TABLE IF NOT EXISTS peal_writer (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            generation BIGINT NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
          )
        `;
      }),
    );
  });

/**
 * Idempotently creates all Peal operational tables in PostgreSQL 18 on boot.
 */
export const ensureOperationalTables = (
  sql: SqlClient,
): Effect.Effect<void, OperationalStoreError> =>
  Effect.gen(function* () {
    const checkSchemaReady = SqlSchema.findOneOption({
      Request: Schema.Void,
      Result: Schema.Struct({ ready: Schema.Boolean }),
      execute: () => sql`
        SELECT (
          to_regclass('peal_media_assets') IS NOT NULL
          AND to_regclass('peal_domain_sync_marks') IS NOT NULL
          AND to_regclass('peal_mail_allowances') IS NOT NULL
          AND to_regclass('peal_job_turns') IS NOT NULL
          AND to_regclass('peal_analytics_opt_outs') IS NOT NULL
          AND to_regclass('peal_meta_deletion_requests') IS NOT NULL
          AND to_regclass('peal_writer') IS NOT NULL
          AND to_regclass('idx_peal_meta_deletion_requests_pending') IS NOT NULL
          AND to_regclass('idx_peal_scheduled_jobs_running_lease') IS NOT NULL
          AND to_regclass('idx_peal_enterprise_scim_token') IS NOT NULL
          AND to_regclass('idx_peal_audit_events_deauthorized') IS NOT NULL
          AND to_regclass('idx_peal_webhook_deliveries_created') IS NOT NULL
          AND to_regclass('idx_peal_visitor_tokens_expires') IS NOT NULL
          AND to_regclass('idx_peal_media_assets_deleted_at') IS NOT NULL
          AND to_regclass('idx_peal_stripe_events_processed') IS NOT NULL
          AND EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND table_name = 'peal_workspace_billing'
              AND column_name = 'last_stripe_event_created'
          )
          AND EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND table_name = 'peal_workspace_billing'
              AND column_name = 'bought_as_business'
          )
          AND EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND table_name = 'peal_publish_fingerprints'
              AND column_name = 'confirmed'
          )
          AND EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND table_name = 'peal_scheduled_jobs'
              AND column_name = 'next_run_at'
          )
          AND EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND table_name = 'peal_oauth_tokens'
              AND column_name = 'provider_user_id'
          )
          AND EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND table_name = 'peal_oauth_tokens'
              AND column_name = 'currency'
          )
          AND EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND table_name = 'peal_oauth_tokens'
              AND column_name = 'oauth_client_id'
          )
          AND EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND table_name = 'peal_oauth_tokens'
              AND column_name = 'keep_on_downgrade'
          )
          AND EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND table_name = 'peal_media_assets'
              AND column_name = 'deleted_at'
          )
          AND EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND table_name = 'peal_oauth_states'
              AND column_name = 'initiated_by_user_id'
          )
          AND EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND table_name = 'peal_visitor_tokens'
              AND column_name = 'claimed_at'
          )
        ) AS ready
      `,
    });

    const schemaReady = yield* checkSchemaReady(undefined);

    if (Option.isSome(schemaReady) && schemaReady.value.ready) {
      return;
    }

    yield* ensureWriterTable(sql);

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_workspace_memberships (
        workspace_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL,
        email TEXT NOT NULL,
        name TEXT NOT NULL,
        mfa_enabled BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (workspace_id, user_id)
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_api_keys (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL,
        name TEXT NOT NULL,
        prefix TEXT NOT NULL,
        secret_hash TEXT NOT NULL UNIQUE,
        scopes_json TEXT NOT NULL,
        revoked BOOLEAN NOT NULL DEFAULT false,
        last_used_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_oauth_tokens (
        account_ref_id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        account_kind TEXT NOT NULL,
        platform TEXT NOT NULL,
        external_account_id TEXT NOT NULL,
        provider_user_id TEXT,
        handle TEXT NOT NULL,
        access_token_ciphertext TEXT NOT NULL,
        refresh_token_ciphertext TEXT,
        service_url TEXT,
        login_customer_id TEXT,
        currency TEXT,
        oauth_client_id TEXT,
        scopes TEXT NOT NULL,
        x_analytics_opt_in BOOLEAN NOT NULL DEFAULT false,
        expires_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      ALTER TABLE peal_oauth_tokens
      ADD COLUMN IF NOT EXISTS provider_user_id TEXT
    `;

    yield* sql`
      ALTER TABLE peal_oauth_tokens
      ADD COLUMN IF NOT EXISTS currency TEXT
    `;

    yield* sql`
      ALTER TABLE peal_oauth_tokens
      ADD COLUMN IF NOT EXISTS oauth_client_id TEXT
    `;

    yield* sql`
      ALTER TABLE peal_oauth_tokens
      ADD COLUMN IF NOT EXISTS paused BOOLEAN NOT NULL DEFAULT false
    `;

    yield* sql`
      ALTER TABLE peal_oauth_tokens
      ADD COLUMN IF NOT EXISTS keep_on_downgrade BOOLEAN NOT NULL DEFAULT false
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_scheduled_jobs (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        target_ref TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        fingerprint TEXT,
        run_at TIMESTAMPTZ NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        last_error TEXT,
        lease_expires_at TIMESTAMPTZ,
        next_run_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      ALTER TABLE peal_scheduled_jobs
      ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ
    `;

    yield* sql`
      ALTER TABLE peal_scheduled_jobs
      ADD COLUMN IF NOT EXISTS next_run_at TIMESTAMPTZ
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_publish_fingerprints (
        fingerprint TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        post_id TEXT NOT NULL,
        target_id TEXT NOT NULL,
        confirmed BOOLEAN NOT NULL DEFAULT false,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      ALTER TABLE peal_publish_fingerprints
      ADD COLUMN IF NOT EXISTS confirmed BOOLEAN NOT NULL DEFAULT false
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_developer_logs (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        method TEXT NOT NULL,
        endpoint TEXT NOT NULL,
        status_code INTEGER NOT NULL,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        request_summary TEXT NOT NULL,
        response_summary TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_audit_events (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        actor_label TEXT NOT NULL DEFAULT '',
        actor_kind TEXT NOT NULL DEFAULT 'human',
        category TEXT NOT NULL DEFAULT 'workspace',
        action TEXT NOT NULL,
        target_id TEXT NOT NULL,
        ip_address TEXT NOT NULL DEFAULT 'internal',
        metadata_json TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_enterprise_saml (
        workspace_id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        domain TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        acs_url TEXT NOT NULL,
        entry_point TEXT NOT NULL DEFAULT '',
        issuer TEXT NOT NULL DEFAULT '',
        metadata_url TEXT NOT NULL DEFAULT '',
        certificate TEXT NOT NULL DEFAULT '',
        verification_token TEXT NOT NULL DEFAULT '',
        enabled BOOLEAN NOT NULL DEFAULT false,
        domain_verified BOOLEAN NOT NULL DEFAULT false,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      ALTER TABLE peal_enterprise_saml
      ADD COLUMN IF NOT EXISTS entry_point TEXT NOT NULL DEFAULT ''
    `;

    yield* sql`
      ALTER TABLE peal_enterprise_saml
      ADD COLUMN IF NOT EXISTS verification_token TEXT NOT NULL DEFAULT ''
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_enterprise_scim (
        workspace_id TEXT PRIMARY KEY,
        connection_id TEXT NOT NULL,
        endpoint_url TEXT NOT NULL,
        token_prefix TEXT NOT NULL,
        token_hash TEXT NOT NULL,
        enabled BOOLEAN NOT NULL DEFAULT false,
        last_synced_at TEXT NOT NULL DEFAULT 'Never',
        synced_members_count INTEGER NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_oauth_apps (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        client_id TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        redirect_uri TEXT NOT NULL,
        scopes_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        created_by_user_id TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_webhook_deliveries (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        endpoint_id TEXT NOT NULL,
        event_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        attempt INTEGER NOT NULL DEFAULT 1,
        status_code INTEGER,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        request_summary TEXT NOT NULL DEFAULT '{}',
        response_summary TEXT NOT NULL DEFAULT '{}',
        last_error TEXT,
        delivered_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_webhook_endpoints (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        url TEXT NOT NULL,
        secret_ciphertext TEXT NOT NULL,
        events_json TEXT NOT NULL,
        revoked BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_visitor_tokens (
        token_hash TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        resource_id TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        revoked BOOLEAN NOT NULL DEFAULT false,
        claimed_at TIMESTAMPTZ,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      ALTER TABLE peal_visitor_tokens
      ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_stripe_events (
        event_id TEXT PRIMARY KEY,
        processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_byo_x_apps (
        workspace_id TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        client_secret_ciphertext TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_oauth_states (
        state TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        provider TEXT NOT NULL,
        code_verifier TEXT NOT NULL,
        redirect_after TEXT NOT NULL,
        connect_token_hash TEXT,
        initiated_by_user_id TEXT,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      ALTER TABLE peal_oauth_states
      ADD COLUMN IF NOT EXISTS initiated_by_user_id TEXT
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_workspace_billing (
        workspace_id TEXT PRIMARY KEY,
        tier TEXT NOT NULL DEFAULT 'free',
        billing_enabled BOOLEAN NOT NULL DEFAULT false,
        byo_x_app_configured BOOLEAN NOT NULL DEFAULT false,
        stripe_customer_id TEXT,
        stripe_subscription_id TEXT,
        last_stripe_event_created BIGINT,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      ALTER TABLE peal_workspace_billing
      ADD COLUMN IF NOT EXISTS last_stripe_event_created BIGINT
    `;

    yield* sql`
      ALTER TABLE peal_workspace_billing
      ADD COLUMN IF NOT EXISTS bought_as_business BOOLEAN
    `;

    yield* sql`
      CREATE INDEX IF NOT EXISTS peal_workspace_billing_stripe_customer_idx
      ON peal_workspace_billing (stripe_customer_id)
      WHERE stripe_customer_id IS NOT NULL
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_token_health_alerts (
        alert_key TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        account_ref_id TEXT NOT NULL,
        alerted_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_media_assets (
        workspace_id TEXT NOT NULL,
        media_asset_id TEXT NOT NULL,
        file_name TEXT NOT NULL,
        content_type TEXT NOT NULL,
        byte_size INTEGER NOT NULL,
        object_key TEXT NOT NULL,
        public_url TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        deleted_at TIMESTAMPTZ,
        PRIMARY KEY (workspace_id, media_asset_id)
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_domain_sync_marks (
        mark_key TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        version BIGINT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      ALTER TABLE peal_media_assets
      ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ
    `;

    // Links made before their lifetime was limited end 30 days after they were created.
    yield* sql`
      UPDATE peal_visitor_tokens
      SET expires_at = created_at + INTERVAL '30 days'
      WHERE expires_at > created_at + INTERVAL '30 days 1 hour'
    `;

    // Earlier versions gave up what was left of a deleted account after a few failures.
    yield* sql`
      UPDATE peal_scheduled_jobs
      SET status = 'pending', attempts = 0, run_at = now(), updated_at = now()
      WHERE kind = 'userCleanup' AND status = 'failed'
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_mail_allowances (
        allowance_key TEXT NOT NULL,
        day_start TIMESTAMPTZ NOT NULL,
        sent INTEGER NOT NULL,
        PRIMARY KEY (allowance_key, day_start)
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_job_turns (
        kind TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        served_at TIMESTAMPTZ NOT NULL,
        PRIMARY KEY (kind, workspace_id)
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_analytics_opt_outs (
        subject_id TEXT PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_meta_deletion_requests (
        confirmation_code TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        status TEXT NOT NULL,
        accounts_disconnected INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        completed_at TIMESTAMPTZ
      )
    `;

    // Secondary indexes for high-frequency worker, auth, and audit queries.
    // Partial indexes replace redundant full indexes on peal_scheduled_jobs.
    yield* sql`DROP INDEX IF EXISTS idx_peal_scheduled_jobs_due`;
    yield* sql`DROP INDEX IF EXISTS idx_peal_scheduled_jobs_lease`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_oauth_tokens_ws_kind ON peal_oauth_tokens (workspace_id, account_kind)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_oauth_tokens_expires ON peal_oauth_tokens (expires_at)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_oauth_tokens_provider_user ON peal_oauth_tokens (provider_user_id) WHERE provider_user_id IS NOT NULL`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_api_keys_ws_revoked ON peal_api_keys (workspace_id, revoked)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_api_keys_user ON peal_api_keys (user_id)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_audit_events_ws_created ON peal_audit_events (workspace_id, created_at DESC)`;
    // Finds what is left of a person who removed Peal at Meta before asking to delete their data.
    yield* sql`
      CREATE INDEX IF NOT EXISTS idx_peal_audit_events_deauthorized
      ON peal_audit_events (substring(metadata_json FROM '"asidHash":"([^"]+)"'))
      WHERE action IN ('compliance.meta.deauthorized', 'compliance.threads.deauthorized')
    `;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_dev_logs_ws_created ON peal_developer_logs (workspace_id, created_at DESC)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_dev_logs_created ON peal_developer_logs (created_at)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_memberships_user ON peal_workspace_memberships (user_id)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_oauth_apps_ws ON peal_oauth_apps (workspace_id)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_webhook_endpoints_ws ON peal_webhook_endpoints (workspace_id, revoked)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_visitor_tokens_ws_res ON peal_visitor_tokens (workspace_id, kind, resource_id)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_visitor_tokens_expires ON peal_visitor_tokens (expires_at)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_domain_sync_marks_ws ON peal_domain_sync_marks (workspace_id)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_media_assets_ws ON peal_media_assets (workspace_id)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_media_assets_deleted_at ON peal_media_assets (deleted_at) WHERE deleted_at IS NOT NULL`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_enterprise_scim_token ON peal_enterprise_scim (token_hash) WHERE enabled = true`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_scheduled_jobs_ws ON peal_scheduled_jobs (workspace_id)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_publish_fingerprints_ws ON peal_publish_fingerprints (workspace_id)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_publish_fingerprints_expires ON peal_publish_fingerprints (expires_at)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_webhook_deliveries_ws ON peal_webhook_deliveries (workspace_id)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_webhook_deliveries_created ON peal_webhook_deliveries (created_at)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_stripe_events_processed ON peal_stripe_events (processed_at)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_oauth_states_ws ON peal_oauth_states (workspace_id)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_oauth_states_expires ON peal_oauth_states (expires_at)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_token_health_alerts_ws ON peal_token_health_alerts (workspace_id)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_scheduled_jobs_pending ON peal_scheduled_jobs (kind, run_at) WHERE status = 'pending'`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_scheduled_jobs_running_lease ON peal_scheduled_jobs (kind, lease_expires_at) WHERE status = 'running'`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_meta_deletion_requests_pending ON peal_meta_deletion_requests (created_at) WHERE status = 'pending_purge'`;
  }).pipe(Effect.mapError((error) => new OperationalStoreError({ reason: String(error) })));
