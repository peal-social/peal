import { PgClient } from "@effect/sql-pg";
import { describe, expect, it } from "@effect/vitest";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Redacted from "effect/Redacted";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { Connection } from "effect/sql/SqlConnection";
import * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { AdAdapterError, AdAdapterRegistry } from "../src/adapters/ads/AdAdapter.ts";
import type { SocialPlatformAdapter } from "../src/adapters/social/SocialAdapter.ts";
import { SocialAdapterError, SocialAdapterRegistry } from "../src/adapters/social/SocialAdapter.ts";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import {
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
} from "../src/db/OperationalStore.ts";
import {
  Mailer,
  MailerLive,
  MailerMemory,
  ReconnectAlertsLive,
  mailDeliveryFailuresTotal,
} from "../src/mail/Mailer.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { syncWorkspaceMetricsOnce } from "../src/workers/MetricsSyncWorker.ts";
import { runOverduePostsOnce } from "../src/workers/OverduePostsWorker.ts";
import { overduePosts } from "../src/workers/WorkerMetrics.ts";
import {
  AUTH_SESSION_EXPIRY_GRACE_MS,
  SCHEDULED_JOB_RETENTION_MS,
  pruneExpiredAuthRowsOnce,
  redactWorkerReason,
  runScheduledJobRetentionOnce,
  runSupervisedCycle,
  scheduledJobsPrunedTotal,
  workerCycleDurationMs,
  workerCycleErrorsTotal,
  workerCyclesTotal,
  workerItemsExpiredTotal,
  workerItemsFailedTotal,
  workerItemsProcessedTotal,
  workerItemsRetriedTotal,
  workerOpFailuresTotal,
} from "../src/workers/WorkerSupervisor.ts";
import { WriterFenceOpen } from "./support/postgres-writer.ts";

interface CapturedLogEntry {
  readonly annotations: Readonly<Record<string, string>>;
  readonly level: string;
  readonly message: string;
}

const makeLogCapture = () => {
  const entries: CapturedLogEntry[] = [];
  const logger = Logger.make(({ fiber, logLevel, message }) => {
    const normalizedAnnotations: Record<string, string> = {};
    for (const [key, value] of Object.entries(fiber.getRef(References.CurrentLogAnnotations))) {
      normalizedAnnotations[key] = String(value);
    }

    entries.push({
      annotations: normalizedAnnotations,
      level: logLevel,
      message: Array.isArray(message) ? message.map(String).join(" ") : String(message),
    });
  });

  return {
    entries,
    layer: Logger.layer([logger]),
  };
};

const withFreshMetrics = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.provideService(Metric.MetricRegistry, new Map()));

const sampleEmail = {
  batchTitle: "Weekly Review",
  kind: "reviewBatchReady" as const,
  postCount: 2,
  reviewUrl: "https://app.peal.example/review/tok_synthetic",
  workspaceName: "Northwind",
};

describe("Worker observability, retention pruning, and fail-closed Mailer", () => {
  it.effect(
    "records cycle metrics and structured logs instead of discarding worker summaries",
    () =>
      withFreshMetrics(
        Effect.gen(function* () {
          const capture = makeLogCapture();

          yield* runSupervisedCycle(
            "token-health",
            Effect.gen(function* () {
              yield* TestClock.adjust(Duration.millis(25));

              return {
                adAccountsAlerted: 1,
                expiredCount: 2,
                expiringSoonCount: 3,
                refreshedCount: 4,
                refreshFailedCount: 1,
                scannedCount: 10,
              };
            }),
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
          ).pipe(Effect.provide(capture.layer));

          yield* runSupervisedCycle(
            "post-dispatch",
            Effect.succeed({
              completedJobs: 3,
              deduplicatedTargets: 1,
              failedTargets: 1,
              publishedTargets: 2,
              retriedJobs: 2,
            }),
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
          ).pipe(Effect.provide(capture.layer));

          const cycles = yield* Metric.value(
            Metric.withAttributes(workerCyclesTotal, { worker: "token-health" }),
          );
          const processed = yield* Metric.value(
            Metric.withAttributes(workerItemsProcessedTotal, { worker: "token-health" }),
          );
          const failed = yield* Metric.value(
            Metric.withAttributes(workerItemsFailedTotal, { worker: "token-health" }),
          );
          const expired = yield* Metric.value(
            Metric.withAttributes(workerItemsExpiredTotal, { worker: "token-health" }),
          );
          const retried = yield* Metric.value(
            Metric.withAttributes(workerItemsRetriedTotal, { worker: "post-dispatch" }),
          );
          const duration = yield* Metric.value(
            Metric.withAttributes(workerCycleDurationMs, { worker: "token-health" }),
          );
          const logs = capture.entries;

          expect(cycles.count).toBe(1);
          expect(processed.count).toBe(10);
          expect(failed.count).toBe(1);
          expect(expired.count).toBe(2);
          expect(retried.count).toBe(2);
          expect(duration.count).toBe(1);
          expect(duration.sum).toBeGreaterThanOrEqual(25);
          expect(
            logs.some(
              (entry) =>
                entry.level === "Info" &&
                entry.message.includes("token-health") &&
                entry.annotations["scannedCount"] === "10",
            ),
          ).toBe(true);
        }),
      ),
  );

  it.effect("increments cycle error metrics and redacts secrets from unhandled defects", () =>
    withFreshMetrics(
      Effect.gen(function* () {
        const capture = makeLogCapture();

        yield* runSupervisedCycle(
          "webhook-delivery",
          Effect.die(
            new Error(
              "boom Bearer secret_tok_123 https://api.example.com?access_token=abc999 peal_sk_1234567890 owner@northwind.example",
            ),
          ),
          () => ({ annotations: {}, expired: 0, failed: 0, processed: 0, retried: 0 }),
        ).pipe(Effect.provide(capture.layer));

        const cycleErrors = yield* Metric.value(
          Metric.withAttributes(workerCycleErrorsTotal, { worker: "webhook-delivery" }),
        );
        const logs = capture.entries;
        const warning = logs.find((entry) => entry.message.includes("webhook-delivery"));
        const syntheticGoogleKey = ["AIza", "SySynthetic0123456789abcdefGHIJKLMN"].join("");
        const redacted = redactWorkerReason(
          `Authorization=Bearer tok123 whsec_abcdef123456 sk-ant-api03-abcdef1234 sk-proj-abcdef1234 ${syntheticGoogleKey} ghs_synthetic0123456789abcd https://ptb.discord.com/api/webhooks/123456/discord_tok alice@example.com`,
        );

        expect(cycleErrors.count).toBe(1);
        expect(warning).toBeDefined();
        expect(warning?.annotations["reason"]).not.toContain("secret_tok_123");
        expect(warning?.annotations["reason"]).not.toContain("abc999");
        expect(warning?.annotations["reason"]).not.toContain("peal_sk_1234567890");
        expect(warning?.annotations["reason"]).not.toContain("owner@northwind.example");
        expect(redacted).not.toContain("tok123");
        expect(redacted).not.toContain("whsec_abcdef123456");
        expect(redacted).not.toContain("sk-ant-api03-abcdef1234");
        expect(redacted).not.toContain("sk-proj-abcdef1234");
        expect(redacted).not.toContain(syntheticGoogleKey);
        expect(redacted).not.toContain("ghs_synthetic0123456789abcd");
        expect(redacted).not.toContain("discord_tok");
        expect(redacted).not.toContain("alice@example.com");
      }),
    ),
  );

  it.effect(
    "prunes terminal scheduled jobs older than 30 days while keeping active and recent rows",
    () =>
      withFreshMetrics(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          const baseMs = yield* Clock.currentTimeMillis;

          yield* store.enqueueJob({
            fingerprint: null,
            id: "job_old_completed",
            kind: "publishPost",
            maxAttempts: 3,
            payloadJson: "{}",
            runAtMs: baseMs,
            targetRef: "post_1",
            workspaceId: "ws_prune",
          });
          yield* store.enqueueJob({
            fingerprint: null,
            id: "job_old_failed",
            kind: "webhookDelivery",
            maxAttempts: 1,
            payloadJson: "{}",
            runAtMs: baseMs,
            targetRef: "ep_1",
            workspaceId: "ws_prune",
          });
          yield* store.enqueueJob({
            fingerprint: null,
            id: "job_old_pending",
            kind: "publishPost",
            maxAttempts: 3,
            payloadJson: "{}",
            runAtMs: baseMs + SCHEDULED_JOB_RETENTION_MS * 2,
            targetRef: "post_2",
            workspaceId: "ws_prune",
          });
          yield* store.enqueueJob({
            fingerprint: null,
            id: "job_old_running",
            kind: "erasure",
            maxAttempts: 3,
            payloadJson: "{}",
            runAtMs: baseMs,
            targetRef: "ws_target",
            workspaceId: "ws_prune",
          });

          yield* store.completeJob({ workspaceId: "ws_prune", jobId: "job_old_completed" });
          yield* store.failJob({
            workspaceId: "ws_prune",
            jobId: "job_old_failed",
            reason: "Permanent failure",
            retryAtMs: null,
          });
          yield* store.claimDueJobs("erasure", { limit: 1 });

          // Advance 31 days so old terminal jobs pass the 30-day retention cutoff.
          yield* TestClock.adjust(Duration.days(31));
          const recentNowMs = yield* Clock.currentTimeMillis;

          yield* store.enqueueJob({
            fingerprint: null,
            id: "job_recent_completed",
            kind: "publishPost",
            maxAttempts: 3,
            payloadJson: "{}",
            runAtMs: recentNowMs,
            targetRef: "post_3",
            workspaceId: "ws_prune",
          });
          yield* store.completeJob({ workspaceId: "ws_prune", jobId: "job_recent_completed" });

          const summary = yield* runScheduledJobRetentionOnce();
          const prunedMetric = yield* Metric.value(scheduledJobsPrunedTotal);

          const oldCompletedJob = yield* store.getJob("job_old_completed");
          const oldFailedJob = yield* store.getJob("job_old_failed");
          const oldPendingJob = yield* store.getJob("job_old_pending");
          const oldRunningJob = yield* store.getJob("job_old_running");
          const recentCompletedJob = yield* store.getJob("job_recent_completed");

          expect(summary.prunedCount).toBe(2);
          expect(prunedMetric.count).toBe(2);
          expect(oldCompletedJob).toBeNull();
          expect(oldFailedJob).toBeNull();
          expect(oldPendingJob).not.toBeNull();
          expect(oldRunningJob).not.toBeNull();
          expect(recentCompletedJob).not.toBeNull();
        }).pipe(Effect.provide(OperationalStoreMemory)),
      ),
  );

  it.effect(
    "surfaces adapter failures in MetricsSyncWorker with warning logs and failure counters",
    () =>
      withFreshMetrics(
        Effect.gen(function* () {
          const capture = makeLogCapture();
          const runtime = makePealRuntimeInMemory({ manual: true });
          const config = ServerConfigTest();
          const base = Layer.mergeAll(
            config,
            OperationalStoreMemory,
            AuthServiceMemory,
            MailerMemory,
            PostHogServiceMemory,
          );
          const vaultLayer = TokenVaultLive.pipe(Layer.provide(base));
          const payments = makePaymentProviderMemory();
          const publishMem = makePublishDispatcherMemory();
          const adExecMem = makeAdExecutorMemory();
          const externals = Layer.mergeAll(
            SessionLive,
            ErasureCascadeLive,
            ReconnectAlertsLive,
            payments.layer,
            publishMem.layer,
            adExecMem.layer,
          ).pipe(Layer.provide(base));
          const fakeSocialAdapter: SocialPlatformAdapter = {
            fetchNativePosts: () =>
              Effect.fail(
                new SocialAdapterError({
                  kind: "rate_limited",
                  platform: "linkedin",
                  reason: "429 Bearer secret_social_token",
                }),
              ),
            platform: "linkedin",
            publish: () =>
              Effect.fail(
                new SocialAdapterError({
                  kind: "network_error",
                  platform: "linkedin",
                  reason: "not used",
                }),
              ),
            verifyLive: (_credentials, externalPostId) =>
              Effect.succeed({
                externalPostId,
                platform: "linkedin",
                publiclyVisible: true,
                verified: true,
              }),
          };
          const fakeSocialRegistry = Layer.succeed(
            SocialAdapterRegistry,
            SocialAdapterRegistry.of({
              all: [fakeSocialAdapter],
              get: () => fakeSocialAdapter,
            }),
          );
          const fakeAdRegistry = Layer.succeed(
            AdAdapterRegistry,
            AdAdapterRegistry.of({
              get: () => ({
                applyAndVerify: () =>
                  Effect.fail(
                    new AdAdapterError({
                      kind: "unknown",
                      network: "meta",
                      reason: "not used",
                    }),
                  ),
                fetchCampaignSnapshots: () =>
                  Effect.fail(
                    new AdAdapterError({
                      kind: "network_error",
                      network: "meta",
                      reason: "500 access_token=meta_secret_xyz",
                    }),
                  ),
                network: "meta",
                readCampaignBudget: () =>
                  Effect.succeed({
                    active: false,
                    budgetRef: "synthetic-budget",
                    dailyBudgetCents: 5000,
                  }),
                rollbackChange: () =>
                  Effect.fail(
                    new AdAdapterError({
                      kind: "unknown",
                      network: "meta",
                      reason: "not used",
                    }),
                  ),
              }),
            }),
          );
          const fullLayer = Layer.mergeAll(
            base,
            vaultLayer,
            fakeSocialRegistry,
            fakeAdRegistry,
            runtime.layer.pipe(Layer.provide(externals)),
          );

          yield* Effect.gen(function* () {
            const vault = yield* TokenVault;
            const auth = yield* AuthService;
            yield* auth.registerSession({
              role: "owner",
              secondFactor: true,
              token: "metrics_test_tok",
              userId: UserId.make("usr_metrics"),
              workspaceId: WorkspaceId.make("ws_metrics"),
            });
            yield* vault.storeSocialCredential({
              accountRefId: "soc_li_1",
              credentials: {
                accessToken: Redacted.make("synthetic_li_tok"),
                externalAccountId: "li_ext_1",
                handle: "@northwind",
              },
              expiresAtMs: null,
              platform: "linkedin",
              refreshToken: null,
              scopes: "r_organization_social",
              workspaceId: "ws_metrics",
              xAnalyticsOptIn: false,
            });
            yield* vault.storeAdCredential({
              accountRefId: "ad_meta_1",
              credentials: {
                accessToken: Redacted.make("synthetic_meta_tok"),
                currency: "USD",
                externalAccountId: "act_1",
              },
              expiresAtMs: null,
              network: "meta",
              refreshToken: null,
              workspaceId: "ws_metrics",
            });

            const summary = yield* syncWorkspaceMetricsOnce({ workspaceId: "ws_metrics" });

            expect(summary.organicPostsSynced).toBe(0);
            expect(summary.paidCampaignRowsSynced).toBe(0);
            expect(summary.adAccountsSpendSynced).toBe(0);
          }).pipe(Effect.provide([fullLayer, capture.layer]));

          const socialFailures = yield* Metric.value(
            Metric.withAttributes(workerOpFailuresTotal, {
              operation: "fetch_native_posts",
              worker: "metrics-sync",
            }),
          );
          const adFailures = yield* Metric.value(
            Metric.withAttributes(workerOpFailuresTotal, {
              operation: "fetch_campaign_snapshots",
              worker: "metrics-sync",
            }),
          );
          const logs = capture.entries;

          expect(socialFailures.count).toBe(1);
          expect(adFailures.count).toBe(1);
          expect(
            logs.some(
              (entry) =>
                entry.level === "Warn" &&
                entry.annotations["operation"] === "fetch_native_posts" &&
                !entry.annotations["reason"]?.includes("secret_social_token"),
            ),
          ).toBe(true);
          expect(
            logs.some(
              (entry) =>
                entry.level === "Warn" &&
                entry.annotations["operation"] === "fetch_campaign_snapshots" &&
                !entry.annotations["reason"]?.includes("meta_secret_xyz"),
            ),
          ).toBe(true);
        }),
      ),
  );

  it.effect(
    "MailerLive fails closed in production without RESEND_API_KEY and captures in dev/test",
    () =>
      withFreshMetrics(
        Effect.gen(function* () {
          const capture = makeLogCapture();
          const fakeHttp = PublicHttpFake(() =>
            Effect.succeed({
              body: '{"name":"validation_error","message":"provider rejected email"}',
              status: 422,
            }),
          );

          const prodLayer = MailerLive.pipe(
            Layer.provide(
              Layer.mergeAll(
                ServerConfigTest({ nodeEnv: "production", resendApiKey: Option.none() }),
                fakeHttp,
              ),
            ),
          );

          const prodResult = yield* Effect.gen(function* () {
            const mailer = yield* Mailer;
            const exit = yield* Effect.exit(
              mailer.send({
                email: sampleEmail,
                idempotencyKey: "idem-prod-1",
                to: "owner@northwind.example",
              }),
            );
            const sent = yield* mailer.getSentEmails;

            return { exit, sent };
          }).pipe(Effect.provide([prodLayer, capture.layer]));

          expect(Exit.isFailure(prodResult.exit)).toBe(true);
          expect(prodResult.sent).toHaveLength(0);

          const missingKeyMetric = yield* Metric.value(
            Metric.withAttributes(mailDeliveryFailuresTotal, {
              reason: "missing_resend_api_key",
            }),
          );
          expect(missingKeyMetric.count).toBe(1);

          const devLayer = MailerLive.pipe(
            Layer.provide(
              Layer.mergeAll(
                ServerConfigTest({ nodeEnv: "development", resendApiKey: Option.none() }),
                fakeHttp,
              ),
            ),
          );

          const devSent = yield* Effect.gen(function* () {
            const mailer = yield* Mailer;
            const record = yield* mailer.send({
              email: sampleEmail,
              to: "owner@northwind.example",
            });
            const all = yield* mailer.getSentEmails;

            return { all, record };
          }).pipe(Effect.provide([devLayer, capture.layer]));

          expect(devSent.record.id).toBe("mail_local_1");
          expect(devSent.all).toHaveLength(1);

          const providerErrLayer = MailerLive.pipe(
            Layer.provide(
              Layer.mergeAll(
                ServerConfigTest({
                  nodeEnv: "production",
                  resendApiKey: Option.some(Redacted.make("re_synthetic_key_123456")),
                }),
                fakeHttp,
              ),
            ),
          );

          const providerExit = yield* Effect.gen(function* () {
            const mailer = yield* Mailer;

            return yield* Effect.exit(
              mailer.send({
                email: sampleEmail,
                to: "owner@northwind.example",
              }),
            );
          }).pipe(Effect.provide([providerErrLayer, capture.layer]));

          expect(Exit.isFailure(providerExit)).toBe(true);
          const providerMetric = yield* Metric.value(
            Metric.withAttributes(mailDeliveryFailuresTotal, {
              reason: "provider_error",
            }),
          );
          expect(providerMetric.count).toBe(1);

          const logs = capture.entries;
          expect(
            logs.some(
              (entry) =>
                entry.level === "Error" &&
                entry.message.includes("RESEND_API_KEY is unset") &&
                !entry.message.includes("owner@northwind.example"),
            ),
          ).toBe(true);
        }),
      ),
  );

  it.effect(
    "prunes expired Better Auth sessions (past 1-day grace) and verifications while preserving unexpired rows and degrading cleanly without auth tables",
    () =>
      withFreshMetrics(
        Effect.gen(function* () {
          const isString = Schema.is(Schema.String);
          const isFiniteNumber = Schema.is(Schema.Finite);

          const makeAuthFakeSql = (options: {
            readonly hasSessionTable: boolean;
            readonly hasVerificationTable: boolean;
            readonly sessions: Map<
              string,
              { readonly expiresAtMs: number; readonly ipAddress: string }
            >;
            readonly verifications: Map<string, { readonly expiresAtMs: number }>;
          }) => {
            const counts = { sessionDeletes: 0, verificationDeletes: 0 };
            const makeSqlErr = (message: string) =>
              new SqlError.SqlError({
                reason: new SqlError.ConnectionError({
                  cause: new Error(message),
                  message,
                }),
              });
            const failUnsupported = Effect.fail(makeSqlErr("Unsupported fake SQL operation"));

            const execute = (
              query: string,
              params?: readonly unknown[],
            ): Effect.Effect<
              readonly Readonly<Record<string, boolean | number | string | null>>[],
              SqlError.SqlError
            > => {
              if (query.includes(`to_regclass('"session"')`)) {
                return Effect.succeed([
                  {
                    has_session: options.hasSessionTable,
                    has_verification: options.hasVerificationTable,
                  },
                ]);
              }

              if (query.includes(`DELETE FROM "session"`)) {
                if (!options.hasSessionTable) {
                  return Effect.fail(makeSqlErr('relation "session" does not exist'));
                }
                counts.sessionDeletes += 1;
                const cutoffStr = isString(params?.[0]) ? params[0] : "";
                const cutoffMs = Date.parse(cutoffStr);
                const limit = isFiniteNumber(params?.[1]) ? params[1] : 1000;
                const deleted: { readonly id: string }[] = [];
                for (const [id, row] of options.sessions) {
                  if (row.expiresAtMs < cutoffMs && deleted.length < limit) {
                    options.sessions.delete(id);
                    deleted.push({ id });
                  }
                }
                return Effect.succeed(deleted);
              }

              if (query.includes(`DELETE FROM "verification"`)) {
                if (!options.hasVerificationTable) {
                  return Effect.fail(makeSqlErr('relation "verification" does not exist'));
                }
                counts.verificationDeletes += 1;
                const cutoffStr = isString(params?.[0]) ? params[0] : "";
                const cutoffMs = Date.parse(cutoffStr);
                const limit = isFiniteNumber(params?.[1]) ? params[1] : 1000;
                const deleted: { readonly id: string }[] = [];
                for (const [id, row] of options.verifications) {
                  if (row.expiresAtMs < cutoffMs && deleted.length < limit) {
                    options.verifications.delete(id);
                    deleted.push({ id });
                  }
                }
                return Effect.succeed(deleted);
              }

              return Effect.succeed([]);
            };

            const connection: Connection = {
              execute,
              executeRaw: execute,
              executeStream: () => Stream.fail(makeSqlErr("No streaming")),
              executeUnprepared: execute,
              executeValues: () => failUnsupported,
              executeValuesUnprepared: () => failUnsupported,
            };

            return SqlClient.make({
              acquirer: Effect.succeed(connection),
              compiler: PgClient.makeCompiler(),
              driver: "pg",
              spanAttributes: [],
            }).pipe(
              Effect.provide(Reactivity.layer),
              Effect.map((sql) => ({ counts, sql })),
            );
          };

          const nowMs = Date.parse("2026-12-25T12:00:00.000Z");
          yield* TestClock.setTime(nowMs);

          const sessions = new Map<
            string,
            { readonly expiresAtMs: number; readonly ipAddress: string }
          >([
            // Expired 2 days ago -> past 1-day grace buffer -> MUST be pruned
            [
              "sess_expired_old",
              { expiresAtMs: nowMs - 2 * AUTH_SESSION_EXPIRY_GRACE_MS, ipAddress: "203.0.113.10" },
            ],
            // Expired 12 hours ago -> inside 1-day grace buffer -> MUST survive
            [
              "sess_expired_grace",
              { expiresAtMs: nowMs - AUTH_SESSION_EXPIRY_GRACE_MS / 2, ipAddress: "203.0.113.11" },
            ],
            // Still active -> MUST survive
            ["sess_active", { expiresAtMs: nowMs + 60 * 60 * 1000, ipAddress: "203.0.113.12" }],
          ]);
          const verifications = new Map<string, { readonly expiresAtMs: number }>([
            ["ver_expired", { expiresAtMs: nowMs - 60_000 }],
            ["ver_active", { expiresAtMs: nowMs + 60_000 }],
          ]);

          const withTables = yield* makeAuthFakeSql({
            hasSessionTable: true,
            hasVerificationTable: true,
            sessions,
            verifications,
          });

          const summary = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provide([
              OperationalStoreMemory,
              Layer.succeed(SqlClient.SqlClient, withTables.sql),
              WriterFenceOpen,
            ]),
          );

          expect(summary.authSessionsPruned).toBe(1);
          expect(summary.authVerificationsPruned).toBe(1);
          expect(withTables.counts).toEqual({ sessionDeletes: 1, verificationDeletes: 1 });
          expect(Array.from(sessions.keys()).toSorted()).toEqual([
            "sess_active",
            "sess_expired_grace",
          ]);
          expect(Array.from(verifications.keys())).toEqual(["ver_active"]);

          // Batching boundary: exact batchSize triggers a second check; partial stops early; maxBatches caps work.
          const exactBatchSessions = new Map<
            string,
            { readonly expiresAtMs: number; readonly ipAddress: string }
          >([
            [
              "s1",
              { expiresAtMs: nowMs - 2 * AUTH_SESSION_EXPIRY_GRACE_MS, ipAddress: "203.0.113.1" },
            ],
            [
              "s2",
              { expiresAtMs: nowMs - 2 * AUTH_SESSION_EXPIRY_GRACE_MS, ipAddress: "203.0.113.2" },
            ],
          ]);
          const exactBatchSql = yield* makeAuthFakeSql({
            hasSessionTable: true,
            hasVerificationTable: false,
            sessions: exactBatchSessions,
            verifications: new Map(),
          });
          const exactBatchSummary = yield* pruneExpiredAuthRowsOnce(exactBatchSql.sql, nowMs, {
            batchSize: 2,
            maxBatches: 3,
          });
          expect(exactBatchSummary).toEqual({ authSessionsPruned: 2, authVerificationsPruned: 0 });
          expect(exactBatchSql.counts).toEqual({ sessionDeletes: 2, verificationDeletes: 0 });

          const cappedSessions = new Map<
            string,
            { readonly expiresAtMs: number; readonly ipAddress: string }
          >([
            [
              "c1",
              { expiresAtMs: nowMs - 2 * AUTH_SESSION_EXPIRY_GRACE_MS, ipAddress: "203.0.113.1" },
            ],
            [
              "c2",
              { expiresAtMs: nowMs - 2 * AUTH_SESSION_EXPIRY_GRACE_MS, ipAddress: "203.0.113.2" },
            ],
            [
              "c3",
              { expiresAtMs: nowMs - 2 * AUTH_SESSION_EXPIRY_GRACE_MS, ipAddress: "203.0.113.3" },
            ],
            [
              "c4",
              { expiresAtMs: nowMs - 2 * AUTH_SESSION_EXPIRY_GRACE_MS, ipAddress: "203.0.113.4" },
            ],
            [
              "c5",
              { expiresAtMs: nowMs - 2 * AUTH_SESSION_EXPIRY_GRACE_MS, ipAddress: "203.0.113.5" },
            ],
          ]);
          const cappedSql = yield* makeAuthFakeSql({
            hasSessionTable: true,
            hasVerificationTable: true,
            sessions: cappedSessions,
            verifications: new Map([
              ["v1", { expiresAtMs: nowMs - 1000 }],
              ["v2", { expiresAtMs: nowMs - 1000 }],
              ["v3", { expiresAtMs: nowMs - 1000 }],
            ]),
          });
          const cappedSummary = yield* pruneExpiredAuthRowsOnce(cappedSql.sql, nowMs, {
            batchSize: 2,
            maxBatches: 2,
          });
          expect(cappedSummary).toEqual({ authSessionsPruned: 4, authVerificationsPruned: 3 });
          expect(cappedSql.counts).toEqual({ sessionDeletes: 2, verificationDeletes: 2 });
          expect(cappedSessions.size).toBe(1);

          // Graceful degradation when Better Auth tables do not exist in schema (never executes DELETE).
          const withoutTables = yield* makeAuthFakeSql({
            hasSessionTable: false,
            hasVerificationTable: false,
            sessions: new Map(),
            verifications: new Map(),
          });
          const noTablesSummary = yield* pruneExpiredAuthRowsOnce(withoutTables.sql, nowMs);
          expect(noTablesSummary).toEqual({
            authSessionsPruned: 0,
            authVerificationsPruned: 0,
          });
          expect(withoutTables.counts).toEqual({ sessionDeletes: 0, verificationDeletes: 0 });
        }),
      ),
  );
});

const MINUTE_MS = 60_000;

/** A post that is due `dueInMinutes` from now. */
const schedulePost = (id: string, dueInMinutes = 0) =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const nowMs = yield* Clock.currentTimeMillis;
    yield* store.enqueueJob({
      fingerprint: null,
      id,
      kind: "publishPost",
      maxAttempts: 3,
      payloadJson: "{}",
      runAtMs: nowMs + dueInMinutes * MINUTE_MS,
      targetRef: id,
      workspaceId: "ws_overdue",
    });
  });

const expectOverdueGauge = (count: number) =>
  Effect.map(Metric.value(overduePosts), ({ value }) => {
    expect(value).toBe(count);
  });

describe("the check for overdue scheduled posts", () => {
  it.effect("counts what is still waiting or running more than 10 minutes after it was due", () =>
    withFreshMetrics(
      Effect.gen(function* () {
        const capture = makeLogCapture();
        const store = yield* OperationalStore;
        yield* schedulePost("claimed_and_lost");
        yield* store.claimDueJobs("publishPost", { limit: 1 });
        yield* schedulePost("due_11_minutes_ago");
        yield* schedulePost("done");
        yield* store.completeJob({ jobId: "done", workspaceId: "ws_overdue" });
        yield* schedulePost("due_9_minutes_ago", 2);
        yield* schedulePost("due_later", 60);

        yield* TestClock.adjust("11 minutes");
        yield* Effect.provide(runOverduePostsOnce, capture.layer);

        yield* expectOverdueGauge(2);
        expect(capture.entries).toEqual([
          {
            annotations: {
              oldestOverdueMs: String(11 * MINUTE_MS),
              overdueCount: "2",
              worker: "overdue-posts",
            },
            level: "Warn",
            message: "Scheduled posts are overdue",
          },
        ]);
      }).pipe(Effect.provide(OperationalStoreMemory)),
    ),
  );

  it.effect("leaves out a post that waits for its next attempt, until that is overdue too", () =>
    withFreshMetrics(
      Effect.gen(function* () {
        const capture = makeLogCapture();
        const check = Effect.provide(runOverduePostsOnce, capture.layer);
        const store = yield* OperationalStore;
        yield* schedulePost("rate_limited");
        yield* TestClock.adjust("11 minutes");
        yield* check;
        yield* expectOverdueGauge(1);

        yield* store.claimDueJobs("publishPost", { limit: 1 });
        const nowMs = yield* Clock.currentTimeMillis;
        yield* store.failJob({
          jobId: "rate_limited",
          reason: "The network asked to wait",
          retryAtMs: nowMs + 30 * MINUTE_MS,
          workspaceId: "ws_overdue",
        });
        yield* TestClock.adjust("29 minutes");
        yield* check;
        yield* expectOverdueGauge(0);
        expect(capture.entries).toHaveLength(1);

        yield* TestClock.adjust("12 minutes");
        yield* check;
        yield* expectOverdueGauge(1);
      }).pipe(Effect.provide(OperationalStoreMemory)),
    ),
  );

  it.effect("doesn't call a post late that was scheduled for a time already past", () =>
    withFreshMetrics(
      Effect.gen(function* () {
        yield* schedulePost("backdated", -60);
        yield* runOverduePostsOnce;

        yield* expectOverdueGauge(0);
      }).pipe(Effect.provide(OperationalStoreMemory)),
    ),
  );

  it.effect("keeps the last count when the posts can't be counted", () =>
    withFreshMetrics(
      Effect.gen(function* () {
        const capture = makeLogCapture();
        const store = yield* OperationalStore;
        yield* schedulePost("due_11_minutes_ago");
        yield* TestClock.adjust("11 minutes");
        yield* runOverduePostsOnce;

        yield* runOverduePostsOnce.pipe(
          Effect.provideService(OperationalStore, {
            ...store,
            countOverdueJobs: () =>
              Effect.fail(new OperationalStoreError({ reason: "connection refused" })),
          }),
          Effect.provide(capture.layer),
        );

        yield* expectOverdueGauge(1);
        const failures = yield* Metric.value(
          Metric.withAttributes(workerOpFailuresTotal, {
            operation: "count_overdue_posts",
            worker: "overdue-posts",
          }),
        );
        expect(failures.count).toBe(1);
        expect(capture.entries.map(({ message }) => message)).toEqual([
          "Failed to count overdue scheduled posts",
        ]);
      }).pipe(Effect.provide(OperationalStoreMemory)),
    ),
  );
});
