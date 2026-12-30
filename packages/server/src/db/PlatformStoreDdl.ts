import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import type { SqlClient } from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";

export const PLATFORM_STORE_TABLE_COUNT = 9;

const MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

const SafeIntFromBigInt = Schema.BigInt.check(
  Schema.isBetweenBigInt({ maximum: MAX_SAFE_BIGINT, minimum: MIN_SAFE_BIGINT }),
).pipe(
  Schema.decodeTo(
    Schema.Int,
    SchemaTransformation.transform({
      decode: (value) => Number(value),
      encode: (value) => BigInt(value),
    }),
  ),
);

/**
 * Decodes PostgreSQL `INTEGER` / `BIGINT` (`int8`) columns regardless of whether the driver
 * yields JS `number`, decimal `string`, or JS `bigint` (as `@effect/sql-pg` does for `int8`),
 * failing closed on values outside `[Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]`.
 */
export const PgSafeInt = Schema.Union([
  Schema.Int,
  Schema.FiniteFromString.check(Schema.isInt()),
  SafeIntFromBigInt,
]);

/**
 * Deletes all workspace-scoped rows across the 9 `PlatformStore` tables.
 * Called inside the caller's Postgres transaction so workspace erasure is atomic.
 */
export const deletePlatformWorkspaceTables = (
  sql: SqlClient,
  workspaceId: string,
): Effect.Effect<void, SqlError.SqlError> =>
  Effect.gen(function* () {
    yield* sql`DELETE FROM peal_profiles WHERE workspace_id = ${workspaceId}`;
    yield* sql`DELETE FROM peal_connect_sessions WHERE workspace_id = ${workspaceId}`;
    yield* sql`DELETE FROM peal_webhook_dlq WHERE workspace_id = ${workspaceId}`;
    yield* sql`DELETE FROM peal_idempotency_keys WHERE workspace_id = ${workspaceId}`;
    yield* sql`DELETE FROM peal_ad_change_sheets WHERE workspace_id = ${workspaceId}`;
    yield* sql`DELETE FROM peal_ad_account_safety WHERE workspace_id = ${workspaceId}`;
    yield* sql`DELETE FROM peal_upload_sessions WHERE workspace_id = ${workspaceId}`;
    yield* sql`DELETE FROM peal_analytics_snapshots WHERE workspace_id = ${workspaceId}`;
    yield* sql`DELETE FROM peal_backfill_jobs WHERE workspace_id = ${workspaceId}`;
  });

/**
 * Idempotently creates and migrates all 9 `PlatformStore` PostgreSQL tables,
 * including widening ad money minor-unit columns to 64-bit `BIGINT`.
 */
export const ensurePlatformTables = (
  sql: SqlClient,
): Effect.Effect<void, SqlError.SqlError | Schema.SchemaError> =>
  Effect.gen(function* () {
    const checkSchemaReady = SqlSchema.findOneOption({
      Request: Schema.Void,
      Result: Schema.Struct({ ready: Schema.Boolean }),
      execute: () => sql`
        SELECT (
          to_regclass('peal_profiles') IS NOT NULL
          AND to_regclass('peal_connect_sessions') IS NOT NULL
          AND to_regclass('peal_idempotency_keys') IS NOT NULL
          AND to_regclass('peal_analytics_snapshots') IS NOT NULL
          AND to_regclass('peal_backfill_jobs') IS NOT NULL
          AND to_regclass('peal_webhook_dlq') IS NOT NULL
          AND to_regclass('peal_upload_sessions') IS NOT NULL
          AND to_regclass('peal_ad_account_safety') IS NOT NULL
          AND to_regclass('peal_ad_change_sheets') IS NOT NULL
          AND to_regclass('idx_peal_connect_sessions_expires') IS NOT NULL
          AND to_regclass('idx_peal_idempotency_keys_expires') IS NOT NULL
          AND to_regclass('uidx_peal_analytics_entity') IS NOT NULL
          AND to_regclass('idx_peal_analytics_ws_scope_date') IS NOT NULL
          AND to_regclass('idx_peal_webhook_dlq_quarantined') IS NOT NULL
          AND to_regclass('idx_peal_upload_sessions_terminal_updated') IS NOT NULL
          AND EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND table_name = 'peal_idempotency_keys'
              AND column_name = 'state'
          )
          AND EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND table_name = 'peal_analytics_snapshots'
              AND column_name = 'snapshot_date'
          )
          AND EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND table_name = 'peal_ad_account_safety'
              AND column_name = 'daily_budget_cap_minor_units'
              AND data_type = 'bigint'
          )
          AND EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND table_name = 'peal_ad_account_safety'
              AND column_name = 'monthly_spend_ceiling_minor_units'
              AND data_type = 'bigint'
          )
          AND EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND table_name = 'peal_ad_change_sheets'
              AND column_name = 'proposed_daily_budget_minor_units'
              AND data_type = 'bigint'
          )
          AND EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND table_name = 'peal_upload_sessions'
              AND column_name = 'file_name'
          )
          AND EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND table_name = 'peal_upload_sessions'
              AND column_name = 'mime_type'
          )
          AND EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND table_name = 'peal_upload_sessions'
              AND column_name = 'byte_size'
              AND data_type = 'bigint'
          )
          AND EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND table_name = 'peal_upload_sessions'
              AND column_name = 'part_size_bytes'
          )
        ) AS ready
      `,
    });

    const schemaReady = yield* checkSchemaReady(undefined);
    if (Option.isSome(schemaReady) && schemaReady.value.ready) {
      return;
    }

    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`
          SELECT pg_advisory_xact_lock(
            hashtextextended('peal_ensure_platform_tables', 0)
          )
        `;

        const readyAfterLock = yield* checkSchemaReady(undefined);
        if (Option.isSome(readyAfterLock) && readyAfterLock.value.ready) {
          return;
        }

        yield* sql`
          CREATE TABLE IF NOT EXISTS peal_profiles (
            id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            external_id TEXT NOT NULL,
            display_name TEXT NOT NULL,
            time_zone TEXT NOT NULL DEFAULT 'UTC',
            metadata_json TEXT NOT NULL DEFAULT '{}',
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            UNIQUE (workspace_id, external_id)
          )
        `;
        yield* sql`
          CREATE TABLE IF NOT EXISTS peal_connect_sessions (
            id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            profile_id TEXT NOT NULL,
            platform TEXT NOT NULL,
            credentials_mode TEXT NOT NULL DEFAULT 'managed_oauth',
            scopes_json TEXT NOT NULL DEFAULT '[]',
            redirect_url TEXT NOT NULL,
            headless BOOLEAN NOT NULL DEFAULT false,
            status TEXT NOT NULL DEFAULT 'pending',
            candidates_json TEXT NOT NULL DEFAULT '[]',
            selected_json TEXT NOT NULL DEFAULT '[]',
            connect_url TEXT NOT NULL,
            expires_at TIMESTAMPTZ NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
          )
        `;
        yield* sql`
          CREATE TABLE IF NOT EXISTS peal_idempotency_keys (
            workspace_id TEXT NOT NULL,
            idempotency_key TEXT NOT NULL,
            method TEXT NOT NULL,
            path TEXT NOT NULL,
            request_hash TEXT NOT NULL,
            state TEXT NOT NULL DEFAULT 'completed',
            status_code INTEGER NOT NULL,
            response_json TEXT NOT NULL,
            expires_at TIMESTAMPTZ NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            PRIMARY KEY (workspace_id, idempotency_key, method, path)
          )
        `;
        yield* sql`
          ALTER TABLE peal_idempotency_keys
          ADD COLUMN IF NOT EXISTS state TEXT NOT NULL DEFAULT 'completed'
        `;
        yield* sql`
          CREATE TABLE IF NOT EXISTS peal_analytics_snapshots (
            delta_seq SERIAL PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            scope TEXT NOT NULL,
            profile_id TEXT,
            connection_id TEXT,
            ad_account_id TEXT,
            platform_or_network TEXT NOT NULL,
            entity_key TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            snapshot_date TEXT,
            synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
          )
        `;
        yield* sql`
          ALTER TABLE peal_analytics_snapshots
          ADD COLUMN IF NOT EXISTS snapshot_date TEXT
        `;
        yield* sql`
          UPDATE peal_analytics_snapshots
          SET snapshot_date = COALESCE(
            payload_json::jsonb ->> 'snapshotDate',
            payload_json::jsonb ->> 'day',
            to_char(synced_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')
          )
          WHERE snapshot_date IS NULL
        `;
        yield* sql`
          CREATE TABLE IF NOT EXISTS peal_backfill_jobs (
            id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            scope TEXT NOT NULL,
            account_ref_id TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            estimated_ready_in_seconds INTEGER NOT NULL DEFAULT 45,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            UNIQUE (workspace_id, scope, account_ref_id)
          )
        `;
        yield* sql`
          CREATE TABLE IF NOT EXISTS peal_webhook_dlq (
            delivery_id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            endpoint_id TEXT NOT NULL,
            endpoint_url TEXT NOT NULL,
            event_id TEXT NOT NULL,
            event_type TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            last_status_code INTEGER,
            last_error TEXT NOT NULL,
            attempts INTEGER NOT NULL DEFAULT 1,
            quarantined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            replayed_at TIMESTAMPTZ
          )
        `;
        yield* sql`
          CREATE TABLE IF NOT EXISTS peal_upload_sessions (
            media_id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            object_key TEXT NOT NULL,
            public_url TEXT NOT NULL,
            upload_id TEXT,
            file_name TEXT,
            mime_type TEXT,
            byte_size BIGINT,
            part_size_bytes BIGINT,
            status TEXT NOT NULL DEFAULT 'open',
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
          )
        `;
        yield* sql`
          ALTER TABLE peal_upload_sessions
          ADD COLUMN IF NOT EXISTS file_name TEXT,
          ADD COLUMN IF NOT EXISTS mime_type TEXT,
          ADD COLUMN IF NOT EXISTS byte_size BIGINT,
          ADD COLUMN IF NOT EXISTS part_size_bytes BIGINT
        `;
        yield* sql`
          CREATE TABLE IF NOT EXISTS peal_ad_account_safety (
            workspace_id TEXT NOT NULL,
            ad_account_id TEXT NOT NULL,
            currency TEXT NOT NULL,
            enable_writes BOOLEAN NOT NULL DEFAULT false,
            status TEXT NOT NULL DEFAULT 'connectedReadOnly',
            daily_budget_cap_minor_units BIGINT NOT NULL,
            monthly_spend_ceiling_minor_units BIGINT NOT NULL,
            learning_phase_warn_delta_pct INTEGER NOT NULL DEFAULT 20,
            max_24h_budget_delta_pct INTEGER NOT NULL DEFAULT 50,
            max_campaigns_created_per_24h INTEGER NOT NULL DEFAULT 10,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            PRIMARY KEY (workspace_id, ad_account_id)
          )
        `;
        yield* sql`
          ALTER TABLE peal_ad_account_safety
          ALTER COLUMN daily_budget_cap_minor_units TYPE BIGINT,
          ALTER COLUMN monthly_spend_ceiling_minor_units TYPE BIGINT
        `;
        yield* sql`
          CREATE TABLE IF NOT EXISTS peal_ad_change_sheets (
            id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            ad_account_id TEXT NOT NULL,
            network TEXT NOT NULL,
            kind TEXT NOT NULL,
            target_ref TEXT NOT NULL,
            field TEXT NOT NULL,
            current_value TEXT NOT NULL,
            proposed_value TEXT NOT NULL,
            currency TEXT NOT NULL,
            proposed_daily_budget_minor_units BIGINT,
            budget_delta_pct DOUBLE PRECISION,
            learning_phase_warning BOOLEAN NOT NULL DEFAULT false,
            rationale TEXT NOT NULL,
            proposed_by TEXT NOT NULL,
            proposed_by_kind TEXT NOT NULL,
            approved_by TEXT,
            status TEXT NOT NULL DEFAULT 'pendingApproval',
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
          )
        `;
        yield* sql`
          ALTER TABLE peal_ad_change_sheets
          ALTER COLUMN proposed_daily_budget_minor_units TYPE BIGINT
        `;
        yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_profiles_ws ON peal_profiles (workspace_id)`;
        yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_connect_sessions_ws ON peal_connect_sessions (workspace_id, profile_id)`;
        yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_connect_sessions_expires ON peal_connect_sessions (expires_at)`;
        yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_idempotency_keys_expires ON peal_idempotency_keys (expires_at)`;
        yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_analytics_delta ON peal_analytics_snapshots (workspace_id, delta_seq)`;
        yield* sql`
          CREATE UNIQUE INDEX IF NOT EXISTS uidx_peal_analytics_entity
          ON peal_analytics_snapshots (workspace_id, scope, entity_key)
        `;
        yield* sql`
          CREATE INDEX IF NOT EXISTS idx_peal_analytics_ws_scope_date
          ON peal_analytics_snapshots (workspace_id, scope, snapshot_date)
        `;
        yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_webhook_dlq_ws ON peal_webhook_dlq (workspace_id, endpoint_id)`;
        yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_webhook_dlq_quarantined ON peal_webhook_dlq (quarantined_at)`;
        yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_upload_sessions_ws ON peal_upload_sessions (workspace_id, status)`;
        yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_upload_sessions_terminal_updated ON peal_upload_sessions (updated_at) WHERE status IN ('completed', 'aborted')`;
        yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_ad_change_sheets_ws ON peal_ad_change_sheets (workspace_id, ad_account_id)`;
      }),
    );
  });
