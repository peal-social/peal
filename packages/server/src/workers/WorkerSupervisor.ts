import type { PealApi } from "@peal/domain";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { AdAdapterRegistry } from "../adapters/ads/AdAdapter.ts";
import type { SocialAdapterRegistry } from "../adapters/social/SocialAdapter.ts";
import type { AuthService } from "../auth/AuthService.ts";
import { PealBetterAuth } from "../auth/EnterpriseAuth.ts";
import {
  pruneUnusedOAuthClients,
  UNUSED_OAUTH_CLIENT_RETENTION_MS,
} from "../auth/OAuthClientRetention.ts";
import type { TokenVault } from "../auth/TokenVault.ts";
import type { ServerConfig } from "../config/ServerConfig.ts";
import type { ScheduledJobKind } from "../db/OperationalStore.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { PlatformStore } from "../db/PlatformStore.ts";
import type { Mailer } from "../mail/Mailer.ts";
import type { MediaStorage } from "../media/MediaStorage.ts";
import type { PublicHttp } from "../outbound/PublicHttp.ts";
import type { CommittedDomain } from "../runtime/CommittedDomain.ts";
import { prunePostgresDomainRetentionOnce } from "../runtime/PostgresClusterRuntime.ts";
import type { PostHogService } from "../telemetry/PostHogService.ts";
import { runAccountBillingOnce } from "./AccountBillingWorker.ts";
import { runAccountLimitsOnce } from "./AccountLimitsWorker.ts";
import {
  discoverPostgresRetentionWorkspaces,
  pruneDomainOrganicMetricsOnce,
} from "./DomainAnalyticsRetention.ts";
import { pruneDomainPaidDataOnce } from "./DomainPaidRetention.ts";
import { pruneDomainSocialDataOnce } from "./DomainSocialRetention.ts";
import { scrubLegacyWebhookSecretsOnce } from "./DomainWebhookRetention.ts";
import { resumeLostErasures, runErasureOnce, runUserCleanupOnce } from "./ErasureWorker.ts";
import { removeHiddenLoginsOnce } from "./HiddenLogins.ts";
import type { JobWake } from "./JobWake.ts";
import { runLiveVerificationOnce } from "./LiveVerificationWorker.ts";
import { resumeUnfollowedMediaDeletions, runMediaDeletionOnce } from "./MediaDeletionWorker.ts";
import type { MetricsSyncPart } from "./MetricsSyncWorker.ts";
import { runMetricsSyncAllWorkspacesOnce } from "./MetricsSyncWorker.ts";
import { runOverduePostsOnce } from "./OverduePostsWorker.ts";
import { runPostDispatchOnce } from "./PostDispatchWorker.ts";
import type { TokenHealthServers } from "./TokenHealthWorker.ts";
import { runTokenHealthOnce } from "./TokenHealthWorker.ts";
import { runWebhookDeliveryOnce } from "./WebhookDeliveryWorker.ts";
import { runWithdrawalEmailRetryOnce } from "./WithdrawalEmailWorker.ts";
import type { PealWorkerName } from "./WorkerMetrics.ts";
import {
  orElseWarnWorkerFailure,
  redactWorkerReason,
  scheduledJobsPrunedTotal,
  workerCycleDurationMs,
  workerCycleErrorsTotal,
  workerCyclesTotal,
  workerItemsExpiredTotal,
  workerItemsFailedTotal,
  workerItemsProcessedTotal,
  workerItemsRetriedTotal,
  workerOpFailuresTotal,
} from "./WorkerMetrics.ts";

export {
  redactWorkerReason,
  scheduledJobsPrunedTotal,
  workerCycleDurationMs,
  workerCycleErrorsTotal,
  workerCyclesTotal,
  workerItemsExpiredTotal,
  workerItemsFailedTotal,
  workerItemsProcessedTotal,
  workerItemsRetriedTotal,
  workerOpFailuresTotal,
  type PealWorkerName,
};

/** 30-day retention window for terminal (`completed`, `failed`, `cancelled`) scheduled job rows. */
export const SCHEDULED_JOB_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** 30-day retention window for `peal_developer_logs` entries. */
export const DEVELOPER_LOG_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** 1-day grace buffer after expiry before pruning Better Auth `session` rows. */
export const AUTH_SESSION_EXPIRY_GRACE_MS = 24 * 60 * 60 * 1000;

/** 30-day retention window for `peal_webhook_deliveries` rows. */
export const WEBHOOK_DELIVERY_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** 30-day retention window for `peal_webhook_dlq` rows. */
export const WEBHOOK_DLQ_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** 30-day post-expiry retention window for expired or revoked `peal_visitor_tokens` rows. */
export const VISITOR_TOKEN_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** 30-day post-deletion retention window for soft-deleted `peal_media_assets` tombstones. */
export const SOFT_DELETED_MEDIA_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** 7-day retention window for terminal (`completed`, `aborted`) `peal_upload_sessions` rows. */
export const UPLOAD_SESSION_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

/** 90-day retention window for `peal_stripe_events` deduplication rows. */
export const STRIPE_EVENT_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

const AUTH_RETENTION_BATCH_SIZE = 1000;
const AUTH_RETENTION_MAX_BATCHES = 20;

const AuthTablesPresentRowSchema = Schema.Struct({
  has_session: Schema.Boolean,
  has_verification: Schema.Boolean,
});

const AuthDeletedIdRowSchema = Schema.Struct({ id: Schema.String });

export interface AuthRetentionSummary {
  readonly authSessionsPruned: number;
  readonly authVerificationsPruned: number;
}

export interface AuthRetentionOptions {
  readonly batchSize?: number;
  readonly maxBatches?: number;
  readonly sessionGraceMs?: number;
}

const drainExpiredAuthBatches = (
  deleteBatch: Effect.Effect<
    readonly { readonly id: string }[],
    SqlError.SqlError | Schema.SchemaError
  >,
  { batchSize, maxBatches }: { readonly batchSize: number; readonly maxBatches: number },
): Effect.Effect<number, SqlError.SqlError | Schema.SchemaError> =>
  Effect.gen(function* () {
    let total = 0;

    for (let batch = 0; batch < maxBatches; batch += 1) {
      const deleted = yield* deleteBatch;
      total += deleted.length;
      if (deleted.length < batchSize) {
        break;
      }
    }

    return total;
  });

/**
 * Deletes expired Better Auth `session` rows (past a 1-day grace buffer so active refresh and
 * audit checks are never raced) and expired `verification` rows in bounded batches.
 * Degrades cleanly to zero when Better Auth tables have not been migrated in the current schema.
 */
export const pruneExpiredAuthRowsOnce = (
  sql: SqlClient,
  nowMs: number,
  options: AuthRetentionOptions = {},
): Effect.Effect<AuthRetentionSummary, SqlError.SqlError | Schema.SchemaError> =>
  Effect.gen(function* () {
    const batchSize = Math.max(1, options.batchSize ?? AUTH_RETENTION_BATCH_SIZE);
    const maxBatches = Math.max(1, options.maxBatches ?? AUTH_RETENTION_MAX_BATCHES);
    const sessionGraceMs = Math.max(0, options.sessionGraceMs ?? AUTH_SESSION_EXPIRY_GRACE_MS);

    const checkTables = SqlSchema.findOneOption({
      Request: Schema.Void,
      Result: AuthTablesPresentRowSchema,
      execute: () => sql`
        SELECT
          to_regclass('"session"') IS NOT NULL AS has_session,
          to_regclass('"verification"') IS NOT NULL AS has_verification
      `,
    });

    const tables = yield* checkTables(undefined);
    if (Option.isNone(tables)) {
      return { authSessionsPruned: 0, authVerificationsPruned: 0 };
    }

    let authSessionsPruned = 0;
    if (tables.value.has_session) {
      const sessionCutoffIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs - sessionGraceMs));
      const deleteSessionBatch = SqlSchema.findAll({
        Request: Schema.Void,
        Result: AuthDeletedIdRowSchema,
        execute: () => sql`
          DELETE FROM "session"
          WHERE id IN (
            SELECT id FROM "session"
            WHERE "expiresAt" < ${sessionCutoffIso}::timestamptz
            LIMIT ${batchSize}
          )
          RETURNING id
        `,
      });

      authSessionsPruned = yield* drainExpiredAuthBatches(deleteSessionBatch(undefined), {
        batchSize,
        maxBatches,
      });
    }

    let authVerificationsPruned = 0;
    if (tables.value.has_verification) {
      const verificationCutoffIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
      const deleteVerificationBatch = SqlSchema.findAll({
        Request: Schema.Void,
        Result: AuthDeletedIdRowSchema,
        execute: () => sql`
          DELETE FROM "verification"
          WHERE id IN (
            SELECT id FROM "verification"
            WHERE "expiresAt" < ${verificationCutoffIso}::timestamptz
            LIMIT ${batchSize}
          )
          RETURNING id
        `,
      });

      authVerificationsPruned = yield* drainExpiredAuthBatches(deleteVerificationBatch(undefined), {
        batchSize,
        maxBatches,
      });
    }

    return { authSessionsPruned, authVerificationsPruned };
  });

/** 90-day retention window for SCIM `scimIdentityTombstone` rows (GDPR Art. 5(1)(e)). */
export const SCIM_TOMBSTONE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

const RegclassRowSchema = Schema.Struct({
  name: Schema.NullOr(Schema.String),
});

const DeletedIdRowSchema = Schema.Struct({
  id: Schema.String,
});

const pruneScimTombstonesSql = (sql: SqlClient, olderThanMs: number) =>
  Effect.gen(function* () {
    const checkTable = SqlSchema.findOneOption({
      execute: () => sql`SELECT to_regclass('"scimIdentityTombstone"')::text AS name`,
      Request: Schema.Void,
      Result: RegclassRowSchema,
    });
    const present = yield* checkTable(undefined);
    if (Option.isNone(present) || present.value.name === null) {
      return 0;
    }

    const deleteExpired = SqlSchema.findAll({
      execute: (cutoff: Date) => sql`
        DELETE FROM "scimIdentityTombstone" t
        WHERE t."deletedAt" < ${cutoff}
          AND NOT EXISTS (
            SELECT 1
            FROM "user" u
            WHERE u.id = t."userId"
              AND u."emailVerified" = false
              AND NOT EXISTS (SELECT 1 FROM "account" a WHERE a."userId" = u.id)
          )
        RETURNING t.id
      `,
      Request: Schema.Date,
      Result: DeletedIdRowSchema,
    });
    const deleted = yield* deleteExpired(DateTime.toDate(DateTime.makeUnsafe(olderThanMs)));

    return deleted.length;
  });

export interface ScheduledJobRetentionSummary {
  readonly analyticsSnapshotsPruned: number;
  readonly authSessionsPruned: number;
  readonly authVerificationsPruned: number;
  readonly connectSessionsPruned: number;
  readonly developerLogsPruned: number;
  readonly disconnectedAdAccountsScrubbed: number;
  readonly disconnectedSocialAccountsScrubbed: number;
  readonly domainDedupeRowsPruned: number;
  readonly domainOrganicEventsTrimmed: number;
  readonly domainOrganicMetricsForgotten: number;
  readonly domainPaidCampaignsPurged: number;
  readonly idempotencyKeysPruned: number;
  readonly leftoverAdTokensDeleted: number;
  readonly legacyWebhookSecretsScrubbed: number;
  readonly lostErasuresResumed: number;
  readonly mediaDeletionsResumed: number;
  readonly metaDeletionRequestsCompleted: number;
  readonly oauthClientsPruned: number;
  readonly oauthStatesPruned: number;
  readonly prunedCount: number;
  readonly publishFingerprintsPruned: number;
  readonly scimTombstonesPruned: number;
  readonly softDeletedMediaAssetsPruned: number;
  readonly stripeEventsPruned: number;
  readonly uploadSessionsPruned: number;
  readonly visitorTokensPruned: number;
  readonly webhookDeliveriesPruned: number;
  readonly webhookDlqPruned: number;
}

export interface WorkerCycleMetrics {
  readonly annotations: Readonly<Record<string, number>>;
  readonly expired: number;
  readonly failed: number;
  readonly processed: number;
  readonly retried: number;
}

export interface WorkerIntervals {
  readonly accountBillingInterval?: Duration.Input;
  readonly accountLimitsInterval?: Duration.Input;
  readonly erasureInterval?: Duration.Input;
  readonly liveVerificationInterval?: Duration.Input;
  readonly mediaDeletionInterval?: Duration.Input;
  readonly metricsSyncInterval?: Duration.Input;
  readonly overduePostsInterval?: Duration.Input;
  readonly postDispatchInterval?: Duration.Input;
  readonly scheduledJobPruneInterval?: Duration.Input;
  readonly tokenHealthInterval?: Duration.Input;
  readonly webhookDeliveryInterval?: Duration.Input;
  readonly withdrawalEmailInterval?: Duration.Input;
}

/**
 * Deletes expired operational/platform rows and domain dedupe markers so PostgreSQL
 * tables (`peal_scheduled_jobs`, `peal_developer_logs`, `peal_oauth_states`,
 * `peal_publish_fingerprints`, `peal_idempotency_keys`, `peal_connect_sessions`,
 * `peal_analytics_snapshots`, and `alchemy_domain_objects` dedupe prefixes) do not grow unbounded.
 */
export const runScheduledJobRetentionOnce = (
  retentionMs = SCHEDULED_JOB_RETENTION_MS,
  developerLogRetentionMs = DEVELOPER_LOG_RETENTION_MS,
  scimTombstoneRetentionMs = SCIM_TOMBSTONE_RETENTION_MS,
): Effect.Effect<ScheduledJobRetentionSummary, never, OperationalStore> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const maybeBetterAuth = yield* Effect.serviceOption(PealBetterAuth);
    const maybePlatformStore = yield* Effect.serviceOption(PlatformStore);
    const maybeSql = yield* Effect.serviceOption(SqlClient);
    const nowMs = yield* Clock.currentTimeMillis;
    const cutoffMs = nowMs - retentionMs;
    const developerLogCutoffMs = nowMs - developerLogRetentionMs;
    const scimTombstoneCutoffMs = nowMs - scimTombstoneRetentionMs;

    const prunedCount = yield* store.pruneOldScheduledJobs(cutoffMs).pipe(
      orElseWarnWorkerFailure({
        fallback: () => 0,
        message: "Failed to prune expired terminal scheduled job rows",
        operation: "prune_old_scheduled_jobs",
        worker: "scheduled-job-prune",
      }),
    );

    const developerLogsPruned = yield* store.pruneOldDeveloperLogs(developerLogCutoffMs).pipe(
      orElseWarnWorkerFailure({
        fallback: () => 0,
        message: "Failed to prune expired developer log rows",
        operation: "prune_old_developer_logs",
        worker: "scheduled-job-prune",
      }),
    );

    const oauthStatesPruned = yield* store.pruneExpiredOAuthStates(nowMs).pipe(
      orElseWarnWorkerFailure({
        fallback: () => 0,
        message: "Failed to prune expired OAuth state rows",
        operation: "prune_expired_oauth_states",
        worker: "scheduled-job-prune",
      }),
    );

    // Allowances count one UTC day, so a day-old counter is never read again.
    yield* store.pruneMailAllowances(nowMs - 2 * 24 * 60 * 60 * 1000).pipe(
      orElseWarnWorkerFailure({
        fallback: () => 0,
        message: "Failed to prune expired mail allowance rows",
        operation: "prune_mail_allowances",
        worker: "scheduled-job-prune",
      }),
    );

    const publishFingerprintsPruned = yield* store.pruneExpiredPublishFingerprints(nowMs).pipe(
      orElseWarnWorkerFailure({
        fallback: () => 0,
        message: "Failed to prune expired publish fingerprint rows",
        operation: "prune_expired_publish_fingerprints",
        worker: "scheduled-job-prune",
      }),
    );

    const webhookDeliveriesPruned = yield* store
      .pruneOldWebhookDeliveries(nowMs - WEBHOOK_DELIVERY_RETENTION_MS)
      .pipe(
        orElseWarnWorkerFailure({
          fallback: () => 0,
          message: "Failed to prune expired webhook delivery rows",
          operation: "prune_old_webhook_deliveries",
          worker: "scheduled-job-prune",
        }),
      );

    const visitorTokensPruned = yield* store
      .pruneExpiredVisitorTokens(nowMs - VISITOR_TOKEN_RETENTION_MS)
      .pipe(
        orElseWarnWorkerFailure({
          fallback: () => 0,
          message: "Failed to prune expired/revoked visitor token rows",
          operation: "prune_expired_visitor_tokens",
          worker: "scheduled-job-prune",
        }),
      );

    const softDeletedMediaAssetsPruned = yield* store
      .pruneSoftDeletedMediaAssets(nowMs - SOFT_DELETED_MEDIA_RETENTION_MS)
      .pipe(
        orElseWarnWorkerFailure({
          fallback: () => 0,
          message: "Failed to prune soft-deleted media asset tombstones",
          operation: "prune_soft_deleted_media_assets",
          worker: "scheduled-job-prune",
        }),
      );

    const stripeEventsPruned = yield* store
      .pruneOldStripeEvents(nowMs - STRIPE_EVENT_RETENTION_MS)
      .pipe(
        orElseWarnWorkerFailure({
          fallback: () => 0,
          message: "Failed to prune expired Stripe event rows",
          operation: "prune_old_stripe_events",
          worker: "scheduled-job-prune",
        }),
      );

    const discovered = Option.isSome(maybeSql)
      ? yield* discoverPostgresRetentionWorkspaces(maybeSql.value)
      : undefined;
    const discoveredWorkspaces = discovered?.workspaces;
    const discoveredWorkspacesOk = discovered?.ok ?? true;

    // Run domain paid retention BEFORE `pruneAnalyticsSnapshots` so leftover tokens for
    // disconnected ad accounts are deleted first and their `paid_ad` snapshot rows go in the same run.
    const domainPaidRetention = yield* pruneDomainPaidDataOnce(nowMs, discoveredWorkspaces);
    const domainPaidCampaignsPurged = domainPaidRetention.domainPaidCampaignsPurged;
    const disconnectedAdAccountsScrubbed = domainPaidRetention.disconnectedAdAccountsScrubbed;
    const leftoverAdTokensDeleted = domainPaidRetention.leftoverAdTokensDeleted;

    let idempotencyKeysPruned = 0;
    let connectSessionsPruned = 0;
    let analyticsSnapshotsPruned = 0;
    let analyticsSnapshotsPurgeOk = true;
    let webhookDlqPruned = 0;
    let uploadSessionsPruned = 0;
    if (Option.isSome(maybePlatformStore)) {
      idempotencyKeysPruned = yield* maybePlatformStore.value
        .pruneExpiredIdempotencyKeys(nowMs)
        .pipe(
          orElseWarnWorkerFailure({
            fallback: () => 0,
            message: "Failed to prune expired idempotency key rows",
            operation: "prune_expired_idempotency_keys",
            worker: "scheduled-job-prune",
          }),
        );

      connectSessionsPruned = yield* maybePlatformStore.value
        .pruneExpiredConnectSessions(nowMs)
        .pipe(
          orElseWarnWorkerFailure({
            fallback: () => 0,
            message: "Failed to prune expired connect session rows",
            operation: "prune_expired_connect_sessions",
            worker: "scheduled-job-prune",
          }),
        );

      analyticsSnapshotsPruned = yield* maybePlatformStore.value
        .pruneAnalyticsSnapshots(nowMs)
        .pipe(
          orElseWarnWorkerFailure({
            fallback: () => {
              analyticsSnapshotsPurgeOk = false;

              return 0;
            },
            message: "Failed to prune expired analytics snapshot rows",
            operation: "prune_analytics_snapshots",
            worker: "scheduled-job-prune",
          }),
        );

      webhookDlqPruned = yield* maybePlatformStore.value
        .pruneOldWebhookDlq(nowMs - WEBHOOK_DLQ_RETENTION_MS)
        .pipe(
          orElseWarnWorkerFailure({
            fallback: () => 0,
            message: "Failed to prune expired webhook DLQ rows",
            operation: "prune_old_webhook_dlq",
            worker: "scheduled-job-prune",
          }),
        );

      uploadSessionsPruned = yield* maybePlatformStore.value
        .pruneTerminalUploadSessions(nowMs - UPLOAD_SESSION_RETENTION_MS)
        .pipe(
          orElseWarnWorkerFailure({
            fallback: () => 0,
            message: "Failed to prune terminal upload session rows",
            operation: "prune_terminal_upload_sessions",
            worker: "scheduled-job-prune",
          }),
        );
    }

    let authSessionsPruned = 0;
    let authVerificationsPruned = 0;
    let domainDedupeRowsPruned = 0;
    let lostErasuresResumed = 0;
    let mediaDeletionsResumed = 0;
    let oauthClientsPruned = 0;
    let scimTombstonesPruned = 0;
    if (Option.isSome(maybeBetterAuth)) {
      scimTombstonesPruned = yield* maybeBetterAuth.value
        .pruneExpiredScimTombstones(scimTombstoneCutoffMs)
        .pipe(
          orElseWarnWorkerFailure({
            fallback: () => 0,
            message: "Failed to prune expired SCIM identity tombstone rows",
            operation: "prune_scim_identity_tombstones",
            worker: "scheduled-job-prune",
          }),
        );
    } else if (Option.isSome(maybeSql)) {
      scimTombstonesPruned = yield* pruneScimTombstonesSql(
        maybeSql.value,
        scimTombstoneCutoffMs,
      ).pipe(
        orElseWarnWorkerFailure({
          fallback: () => 0,
          message: "Failed to prune expired SCIM identity tombstone rows",
          operation: "prune_scim_identity_tombstones",
          worker: "scheduled-job-prune",
        }),
      );
    }
    if (Option.isSome(maybeSql)) {
      lostErasuresResumed = yield* resumeLostErasures(maybeSql.value).pipe(
        orElseWarnWorkerFailure({
          fallback: () => 0,
          message: "Failed to resume workspace erasures that lost their job",
          operation: "resume_lost_erasures",
          worker: "scheduled-job-prune",
        }),
      );
      mediaDeletionsResumed = yield* resumeUnfollowedMediaDeletions(maybeSql.value).pipe(
        orElseWarnWorkerFailure({
          fallback: () => 0,
          message: "Failed to resume media deletions that never reached storage",
          operation: "resume_media_deletions",
          worker: "scheduled-job-prune",
        }),
      );
      const authSummary = yield* pruneExpiredAuthRowsOnce(maybeSql.value, nowMs).pipe(
        orElseWarnWorkerFailure({
          fallback: () => ({ authSessionsPruned: 0, authVerificationsPruned: 0 }),
          message: "Failed to prune expired Better Auth session and verification rows",
          operation: "prune_expired_auth_rows",
          worker: "scheduled-job-prune",
        }),
      );
      oauthClientsPruned = yield* pruneUnusedOAuthClients(
        maybeSql.value,
        nowMs - UNUSED_OAUTH_CLIENT_RETENTION_MS,
      ).pipe(
        orElseWarnWorkerFailure({
          fallback: () => 0,
          message: "Failed to prune self-registered OAuth apps nobody approved",
          operation: "prune_unused_oauth_clients",
          worker: "scheduled-job-prune",
        }),
      );
      authSessionsPruned = authSummary.authSessionsPruned;
      authVerificationsPruned = authSummary.authVerificationsPruned;
      const domainSummary = yield* prunePostgresDomainRetentionOnce(maybeSql.value).pipe(
        orElseWarnWorkerFailure({
          fallback: () => ({
            cancelledPruned: 0,
            deliveriesPruned: 0,
            receiptsPruned: 0,
            rewritesPruned: 0,
            totalPruned: 0,
            viewEntriesPruned: 0,
          }),
          message: "Failed to prune expired Postgres domain dedupe rows",
          operation: "prune_postgres_domain_retention",
          worker: "scheduled-job-prune",
        }),
      );
      domainDedupeRowsPruned = domainSummary.totalPruned;
    }

    const domainOrganicRetention = yield* pruneDomainOrganicMetricsOnce(
      nowMs,
      discoveredWorkspaces?.analyticsWorkspaces,
    );
    const domainOrganicMetricsForgotten = domainOrganicRetention.forgotten;
    const domainOrganicEventsTrimmed = domainOrganicRetention.eventsTrimmed;
    const legacyWebhookSecretsScrubbed = yield* scrubLegacyWebhookSecretsOnce();

    const domainSocialRetention = yield* pruneDomainSocialDataOnce;
    const disconnectedSocialAccountsScrubbed =
      domainSocialRetention.disconnectedSocialAccountsScrubbed;

    let metaDeletionRequestsCompleted = 0;
    if (
      discoveredWorkspacesOk &&
      analyticsSnapshotsPurgeOk &&
      domainPaidRetention.ok &&
      domainOrganicRetention.ok &&
      domainSocialRetention.ok
    ) {
      const finishedAtMs = yield* Clock.currentTimeMillis;
      const completedAtMs = Math.max(nowMs, finishedAtMs);
      metaDeletionRequestsCompleted = yield* store
        .completePendingMetaDeletionRequests(nowMs, completedAtMs)
        .pipe(
          orElseWarnWorkerFailure({
            fallback: () => 0,
            message: "Failed to mark pending Meta data deletion requests as completed",
            operation: "complete_pending_meta_deletion_requests",
            worker: "scheduled-job-prune",
          }),
        );
    }

    if (prunedCount > 0) {
      yield* Metric.update(scheduledJobsPrunedTotal, prunedCount);
    }

    return {
      analyticsSnapshotsPruned,
      authSessionsPruned,
      authVerificationsPruned,
      connectSessionsPruned,
      developerLogsPruned,
      disconnectedAdAccountsScrubbed,
      disconnectedSocialAccountsScrubbed,
      domainDedupeRowsPruned,
      domainOrganicEventsTrimmed,
      domainOrganicMetricsForgotten,
      domainPaidCampaignsPurged,
      idempotencyKeysPruned,
      leftoverAdTokensDeleted,
      legacyWebhookSecretsScrubbed,
      lostErasuresResumed,
      mediaDeletionsResumed,
      metaDeletionRequestsCompleted,
      oauthClientsPruned,
      oauthStatesPruned,
      prunedCount,
      publishFingerprintsPruned,
      scimTombstonesPruned,
      softDeletedMediaAssetsPruned,
      stripeEventsPruned,
      uploadSessionsPruned,
      visitorTokensPruned,
      webhookDeliveriesPruned,
      webhookDlqPruned,
    };
  });

const recordPositiveCounter = (
  counter: Metric.Counter<number>,
  worker: PealWorkerName,
  value: number,
): Effect.Effect<void> =>
  value > 0 ? Metric.update(Metric.withAttributes(counter, { worker }), value) : Effect.void;

/**
 * Runs a single worker cycle, always recording cycle duration and cycle count metrics,
 * surfacing unhandled causes (including unexpected self-interruption while running) as
 * redacted warnings + error counters, ignoring pure shutdown interruption when
 * `isShuttingDown()` returns true, and logging structured summaries when work or failures occur.
 */
export const runSupervisedCycle = <Summary, R>(
  name: PealWorkerName,
  task: Effect.Effect<Summary, never, R>,
  summarize: (summary: Summary) => WorkerCycleMetrics,
  isShuttingDown: () => boolean = () => false,
): Effect.Effect<void, never, R> =>
  Effect.gen(function* () {
    const startedAt = yield* Clock.currentTimeMillis;
    const exit = yield* Effect.exit(task);
    const finishedAt = yield* Clock.currentTimeMillis;
    const durationMs = Math.max(0, finishedAt - startedAt);

    if (Exit.isFailure(exit)) {
      if (Cause.hasInterruptsOnly(exit.cause) && isShuttingDown()) {
        return yield* Effect.interrupt;
      }

      yield* Effect.uninterruptible(
        Effect.all(
          [
            Metric.update(
              Metric.withAttributes(workerCycleDurationMs, { worker: name }),
              durationMs,
            ),
            Metric.update(Metric.withAttributes(workerCyclesTotal, { worker: name }), 1),
            Metric.update(Metric.withAttributes(workerCycleErrorsTotal, { worker: name }), 1),
          ],
          { concurrency: 3, discard: true },
        ).pipe(
          Effect.andThen(
            Effect.logWarning(`Peal worker "${name}" cycle failed`).pipe(
              Effect.annotateLogs({
                durationMs,
                reason: redactWorkerReason(Cause.pretty(exit.cause)),
                worker: name,
              }),
            ),
          ),
        ),
      );

      return;
    }

    const metrics = summarize(exit.value);

    yield* Effect.all(
      [
        Metric.update(Metric.withAttributes(workerCycleDurationMs, { worker: name }), durationMs),
        Metric.update(Metric.withAttributes(workerCyclesTotal, { worker: name }), 1),
        recordPositiveCounter(workerItemsProcessedTotal, name, metrics.processed),
        recordPositiveCounter(workerItemsFailedTotal, name, metrics.failed),
        recordPositiveCounter(workerItemsRetriedTotal, name, metrics.retried),
        recordPositiveCounter(workerItemsExpiredTotal, name, metrics.expired),
      ],
      { concurrency: 6, discard: true },
    );

    const hasActivity = Object.values(metrics.annotations).some((count) => count > 0);
    if (hasActivity) {
      yield* Effect.logInfo(`Peal worker "${name}" cycle completed`).pipe(
        Effect.annotateLogs({
          durationMs,
          worker: name,
          ...metrics.annotations,
        }),
      );
    }
  });

const WAKE_KIND_BY_WORKER: Readonly<Partial<Record<PealWorkerName, ScheduledJobKind>>> = {
  "post-dispatch": "publishPost",
  "webhook-delivery": "webhookDelivery",
};

const spawnSupervisedLoop = <Summary, R>(
  name: PealWorkerName,
  interval: Duration.Input,
  task: Effect.Effect<Summary, never, R>,
  summarize: (summary: Summary) => WorkerCycleMetrics,
  isShuttingDown: () => boolean,
  jobWake: JobWake<ScheduledJobKind> | undefined,
) => {
  const cycle = runSupervisedCycle(name, task, summarize, isShuttingDown);
  const wakeKind = WAKE_KIND_BY_WORKER[name];

  if (wakeKind !== undefined && jobWake !== undefined) {
    return Effect.forever(
      Effect.gen(function* () {
        const mark = jobWake.snapshot(wakeKind);
        yield* cycle;
        yield* jobWake.wait(wakeKind, interval, mark);
      }),
    ).pipe(Effect.forkDetach);
  }

  return cycle.pipe(
    Effect.repeat(Schedule.spaced(Duration.fromInputUnsafe(interval))),
    Effect.forkDetach,
  );
};

/**
 * Anyone can run a Bluesky server that answers slowly, so the accounts there have loops of their own
 * and never delay the others.
 */
const TOKEN_HEALTH_LOOPS: ReadonlyArray<readonly [PealWorkerName, TokenHealthServers]> = [
  ["token-health", "platforms"],
  ["token-health-independent", "independent"],
];

const METRICS_SYNC_LOOPS: ReadonlyArray<readonly [PealWorkerName, MetricsSyncPart]> = [
  ["metrics-sync", "platforms"],
  ["metrics-sync-ads", "ads"],
  ["metrics-sync-independent", "independentServers"],
];

const overduePostsIntervalOf = ({ overduePostsInterval }: WorkerIntervals): Duration.Input =>
  overduePostsInterval ?? "5 minutes";

/**
 * Supervises all Peal background workers as scoped fibers inside the server process:
 * - Scheduled post dispatcher (15s) with 23-hour anti-duplicate fingerprinting
 * - Overdue scheduled post check (5m) behind the `peal.worker.overdue_posts` gauge
 * - Post-publish live visibility verifier (5m) for TikTok & YouTube 5-min checks
 * - Standard Webhooks delivery engine (15s) with SSRF guard & Developer Logs persistence
 * - Proactive OAuth token health scanner (15m) with automatic refresh rotation & deduplicated 7d/3d/expired owner alerts
 * - Removal of logins whose account was never connected, or no longer is, before each token health scan
 * - Organic metrics syncer and Paid Ads metrics + MTD spend ceiling syncer (30m each) across all workspaces
 * - Separate token health and organic metrics loops for accounts on independent Bluesky servers
 * - GDPR operational cascade erasure worker (60s) and isolated user-cleanup worker (60s)
 * - Media deletion worker (15s) removing the files of deleted media and aborted uploads from storage
 * - Scheduled-job retention pruning loop (1h) deleting terminal rows older than 30 days
 */
export const makePealWorkersLive = (
  intervals: WorkerIntervals = {},
): Layer.Layer<
  never,
  never,
  | OperationalStore
  | TokenVault
  | SocialAdapterRegistry
  | AdAdapterRegistry
  | AuthService
  | CommittedDomain
  | typeof PealApi.Client.Identifier
  | Mailer
  | MediaStorage
  | ServerConfig
  | PublicHttp
  | PostHogService
> =>
  Layer.effectDiscard(
    Effect.uninterruptible(
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const fibers: Fiber.Fiber<unknown, never>[] = [];
        let shuttingDown = false;
        const isShuttingDown = () => shuttingDown;
        yield* Effect.addFinalizer(() =>
          Effect.suspend(() => {
            shuttingDown = true;

            return Fiber.interruptAll(fibers);
          }),
        );

        const register = <Summary, R>(
          name: PealWorkerName,
          interval: Duration.Input,
          task: Effect.Effect<Summary, never, R>,
          summarize: (summary: Summary) => WorkerCycleMetrics,
        ) =>
          spawnSupervisedLoop(name, interval, task, summarize, isShuttingDown, store.jobWake).pipe(
            Effect.tap((fiber) =>
              Effect.sync(() => {
                fibers.push(fiber);
              }),
            ),
            Effect.asVoid,
          );

        yield* register(
          "post-dispatch",
          intervals.postDispatchInterval ?? "15 seconds",
          runPostDispatchOnce(),
          (summary) => ({
            annotations: {
              completedJobs: summary.completedJobs,
              deduplicatedTargets: summary.deduplicatedTargets,
              failedTargets: summary.failedTargets,
              publishedTargets: summary.publishedTargets,
              retriedJobs: summary.retriedJobs,
            },
            expired: 0,
            failed: summary.failedTargets,
            processed: summary.completedJobs,
            retried: summary.retriedJobs,
          }),
        );
        yield* register(
          "overdue-posts",
          overduePostsIntervalOf(intervals),
          runOverduePostsOnce,
          // The worker reports what it finds in its own gauge and warning.
          () => ({ annotations: {}, expired: 0, failed: 0, processed: 0, retried: 0 }),
        );
        yield* register(
          "live-verification",
          intervals.liveVerificationInterval ?? "5 minutes",
          runLiveVerificationOnce(),
          (summary) => ({
            annotations: {
              checked: summary.checked,
              restrictedCount: summary.restrictedCount,
              verifiedPublicCount: summary.verifiedPublicCount,
            },
            expired: 0,
            failed: summary.restrictedCount,
            processed: summary.checked,
            retried: 0,
          }),
        );
        yield* register(
          "webhook-delivery",
          intervals.webhookDeliveryInterval ?? "15 seconds",
          runWebhookDeliveryOnce(),
          (summary) => ({
            annotations: {
              delivered: summary.delivered,
              failed: summary.failed,
              retried: summary.retried,
            },
            expired: 0,
            failed: summary.failed,
            processed: summary.delivered,
            retried: summary.retried,
          }),
        );
        for (const [name, servers] of TOKEN_HEALTH_LOOPS) {
          yield* register(
            name,
            intervals.tokenHealthInterval ?? "15 minutes",
            // First, because renewing a login makes it look like one that is being connected.
            servers === "platforms"
              ? Effect.andThen(removeHiddenLoginsOnce, runTokenHealthOnce({ servers }))
              : runTokenHealthOnce({ servers }),
            (summary) => ({
              annotations: {
                adAccountsAlerted: summary.adAccountsAlerted,
                expiredCount: summary.expiredCount,
                expiringSoonCount: summary.expiringSoonCount,
                refreshedCount: summary.refreshedCount,
                refreshFailedCount: summary.refreshFailedCount,
                scannedCount: summary.scannedCount,
              },
              expired: summary.expiredCount,
              failed: summary.refreshFailedCount,
              processed: summary.scannedCount,
              retried: 0,
            }),
          );
        }
        for (const [name, part] of METRICS_SYNC_LOOPS) {
          yield* register(
            name,
            intervals.metricsSyncInterval ?? "30 minutes",
            runMetricsSyncAllWorkspacesOnce([part], { respectPollingCadence: true }),
            (summary) => ({
              annotations: {
                adAccountsSpendSynced: summary.adAccountsSpendSynced,
                organicPostsSynced: summary.organicPostsSynced,
                paidCampaignRowsSynced: summary.paidCampaignRowsSynced,
                workspacesScanned: summary.workspacesScanned,
                xAccountsSkippedOptOut: summary.xAccountsSkippedOptOut,
              },
              expired: 0,
              failed: 0,
              processed:
                summary.organicPostsSynced +
                summary.paidCampaignRowsSynced +
                summary.adAccountsSpendSynced,
              retried: 0,
            }),
          );
        }
        const erasureInterval = intervals.erasureInterval ?? "60 seconds";
        yield* register("erasure", erasureInterval, runErasureOnce(), (erasure) => ({
          annotations: {
            erasedWorkspaces: erasure.erasedWorkspaces,
            failedErasures: erasure.failedErasures,
            purgedTablesTotal: erasure.purgedTablesTotal,
          },
          expired: 0,
          failed: erasure.failedErasures,
          processed: erasure.erasedWorkspaces,
          retried: 0,
        }));
        yield* register("user-cleanup", erasureInterval, runUserCleanupOnce(), (cleanup) => ({
          annotations: {
            cleanedUsers: cleanup.cleanedUsers,
            failedCleanups: cleanup.failedCleanups,
          },
          expired: 0,
          failed: cleanup.failedCleanups,
          processed: cleanup.cleanedUsers,
          retried: 0,
        }));
        yield* register(
          "media-deletion",
          intervals.mediaDeletionInterval ?? "15 seconds",
          runMediaDeletionOnce(),
          (summary) => ({
            annotations: {
              deletedMediaFiles: summary.deletedFiles,
              failedMediaDeletions: summary.failedDeletions,
            },
            expired: 0,
            failed: summary.failedDeletions,
            processed: summary.deletedFiles,
            retried: 0,
          }),
        );
        yield* register(
          "account-limits",
          intervals.accountLimitsInterval ?? "60 seconds",
          runAccountLimitsOnce,
          (summary) => ({
            annotations: {
              accountsPaused: summary.paused,
              accountsResumed: summary.resumed,
              workspacesOverLimitFailed: summary.failed,
            },
            expired: 0,
            failed: summary.failed,
            processed: summary.paused + summary.resumed,
            retried: 0,
          }),
        );
        yield* register(
          "account-billing",
          intervals.accountBillingInterval ?? "60 seconds",
          runAccountBillingOnce,
          (summary) => ({
            annotations: {
              accountBillingFailed: summary.failed,
              accountBillingScanned: summary.scanned,
              accountBillingUpdated: summary.updated,
            },
            expired: 0,
            failed: summary.failed,
            processed: summary.updated,
            retried: 0,
          }),
        );
        yield* register(
          "withdrawal-email",
          intervals.withdrawalEmailInterval ?? "60 seconds",
          runWithdrawalEmailRetryOnce(),
          (summary) => ({
            annotations: {
              withdrawalEmailsDelivered: summary.delivered,
              withdrawalEmailsFailed: summary.failed,
              withdrawalEmailsRetried: summary.retried,
            },
            expired: 0,
            failed: summary.failed,
            processed: summary.delivered,
            retried: summary.retried,
          }),
        );
        yield* register(
          "scheduled-job-prune",
          intervals.scheduledJobPruneInterval ?? "1 hour",
          runScheduledJobRetentionOnce(),
          (summary) => ({
            annotations: {
              analyticsSnapshotsPruned: summary.analyticsSnapshotsPruned,
              authSessionsPruned: summary.authSessionsPruned,
              authVerificationsPruned: summary.authVerificationsPruned,
              connectSessionsPruned: summary.connectSessionsPruned,
              developerLogsPruned: summary.developerLogsPruned,
              disconnectedAdAccountsScrubbed: summary.disconnectedAdAccountsScrubbed,
              disconnectedSocialAccountsScrubbed: summary.disconnectedSocialAccountsScrubbed,
              domainDedupeRowsPruned: summary.domainDedupeRowsPruned,
              domainOrganicEventsTrimmed: summary.domainOrganicEventsTrimmed,
              domainOrganicMetricsForgotten: summary.domainOrganicMetricsForgotten,
              domainPaidCampaignsPurged: summary.domainPaidCampaignsPurged,
              idempotencyKeysPruned: summary.idempotencyKeysPruned,
              leftoverAdTokensDeleted: summary.leftoverAdTokensDeleted,
              legacyWebhookSecretsScrubbed: summary.legacyWebhookSecretsScrubbed,
              lostErasuresResumed: summary.lostErasuresResumed,
              mediaDeletionsResumed: summary.mediaDeletionsResumed,
              metaDeletionRequestsCompleted: summary.metaDeletionRequestsCompleted,
              oauthClientsPruned: summary.oauthClientsPruned,
              oauthStatesPruned: summary.oauthStatesPruned,
              prunedCount: summary.prunedCount,
              publishFingerprintsPruned: summary.publishFingerprintsPruned,
              scimTombstonesPruned: summary.scimTombstonesPruned,
              softDeletedMediaAssetsPruned: summary.softDeletedMediaAssetsPruned,
              stripeEventsPruned: summary.stripeEventsPruned,
              uploadSessionsPruned: summary.uploadSessionsPruned,
              visitorTokensPruned: summary.visitorTokensPruned,
              webhookDeliveriesPruned: summary.webhookDeliveriesPruned,
              webhookDlqPruned: summary.webhookDlqPruned,
            },
            expired: 0,
            failed: 0,
            processed:
              summary.prunedCount +
              summary.developerLogsPruned +
              summary.oauthClientsPruned +
              summary.oauthStatesPruned +
              summary.publishFingerprintsPruned +
              summary.scimTombstonesPruned +
              summary.webhookDeliveriesPruned +
              summary.visitorTokensPruned +
              summary.softDeletedMediaAssetsPruned +
              summary.stripeEventsPruned +
              summary.idempotencyKeysPruned +
              summary.connectSessionsPruned +
              summary.analyticsSnapshotsPruned +
              summary.authSessionsPruned +
              summary.authVerificationsPruned +
              summary.webhookDlqPruned +
              summary.uploadSessionsPruned +
              summary.domainDedupeRowsPruned +
              summary.domainOrganicMetricsForgotten +
              summary.domainOrganicEventsTrimmed +
              summary.domainPaidCampaignsPurged +
              summary.disconnectedAdAccountsScrubbed +
              summary.disconnectedSocialAccountsScrubbed +
              summary.leftoverAdTokensDeleted +
              summary.legacyWebhookSecretsScrubbed +
              summary.lostErasuresResumed +
              summary.mediaDeletionsResumed +
              summary.metaDeletionRequestsCompleted,
            retried: 0,
          }),
        );
      }),
    ),
  );

export const PealWorkersLive = makePealWorkersLive();
