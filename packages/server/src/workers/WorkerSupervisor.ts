import type { PealApi } from "@peal/domain";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Schedule from "effect/Schedule";
import type { AdAdapterRegistry } from "../adapters/ads/AdAdapter.ts";
import type { SocialAdapterRegistry } from "../adapters/social/SocialAdapter.ts";
import type { AuthService } from "../auth/AuthService.ts";
import type { TokenVault } from "../auth/TokenVault.ts";
import type { ServerConfig } from "../config/ServerConfig.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import type { Mailer } from "../mail/Mailer.ts";
import type { MediaStorage } from "../media/MediaStorage.ts";
import type { PublicHttp } from "../outbound/PublicHttp.ts";
import type { PostHogService } from "../telemetry/PostHogService.ts";
import { runErasureOnce, runUserCleanupOnce } from "./ErasureWorker.ts";
import { runLiveVerificationOnce } from "./LiveVerificationWorker.ts";
import { runMetricsSyncAllWorkspacesOnce } from "./MetricsSyncWorker.ts";
import { runPostDispatchOnce } from "./PostDispatchWorker.ts";
import { runTokenHealthOnce } from "./TokenHealthWorker.ts";
import { runWebhookDeliveryOnce } from "./WebhookDeliveryWorker.ts";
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

export interface ScheduledJobRetentionSummary {
  readonly prunedCount: number;
}

export interface WorkerCycleMetrics {
  readonly annotations: Readonly<Record<string, number>>;
  readonly expired: number;
  readonly failed: number;
  readonly processed: number;
  readonly retried: number;
}

export interface WorkerIntervals {
  readonly erasureInterval?: Duration.Input;
  readonly liveVerificationInterval?: Duration.Input;
  readonly metricsSyncInterval?: Duration.Input;
  readonly postDispatchInterval?: Duration.Input;
  readonly scheduledJobPruneInterval?: Duration.Input;
  readonly tokenHealthInterval?: Duration.Input;
  readonly webhookDeliveryInterval?: Duration.Input;
}

/**
 * Deletes terminal scheduled-job rows older than `retentionMs` (default 30 days) so
 * `peal_scheduled_jobs` does not grow unbounded in PostgreSQL.
 */
export const runScheduledJobRetentionOnce = (
  retentionMs = SCHEDULED_JOB_RETENTION_MS,
): Effect.Effect<ScheduledJobRetentionSummary, never, OperationalStore> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const nowMs = yield* Clock.currentTimeMillis;
    const cutoffMs = nowMs - retentionMs;
    const prunedCount = yield* store.pruneOldScheduledJobs(cutoffMs).pipe(
      orElseWarnWorkerFailure({
        fallback: () => 0,
        message: "Failed to prune expired terminal scheduled job rows",
        operation: "prune_old_scheduled_jobs",
        worker: "scheduled-job-prune",
      }),
    );

    if (prunedCount > 0) {
      yield* Metric.update(scheduledJobsPrunedTotal, prunedCount);
    }

    return { prunedCount };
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

      yield* Effect.all(
        [
          Metric.update(Metric.withAttributes(workerCycleDurationMs, { worker: name }), durationMs),
          Metric.update(Metric.withAttributes(workerCyclesTotal, { worker: name }), 1),
          Metric.update(Metric.withAttributes(workerCycleErrorsTotal, { worker: name }), 1),
        ],
        { concurrency: 3, discard: true },
      );
      yield* Effect.logWarning(`Peal worker "${name}" cycle failed`).pipe(
        Effect.annotateLogs({
          durationMs,
          reason: redactWorkerReason(Cause.pretty(exit.cause)),
          worker: name,
        }),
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

const spawnSupervisedLoop = <Summary, R>(
  name: PealWorkerName,
  interval: Duration.Input,
  task: Effect.Effect<Summary, never, R>,
  summarize: (summary: Summary) => WorkerCycleMetrics,
  isShuttingDown: () => boolean,
) =>
  runSupervisedCycle(name, task, summarize, isShuttingDown).pipe(
    Effect.repeat(Schedule.spaced(Duration.fromInputUnsafe(interval))),
    Effect.forkDetach,
  );

/**
 * Supervises all Peal V2 background workers as scoped fibers inside the server process:
 * - Scheduled post dispatcher (15s) with 23-hour anti-duplicate fingerprinting
 * - Post-publish live visibility verifier (60s) for TikTok & YouTube 5-min checks
 * - Standard Webhooks delivery engine (15s) with SSRF guard & Developer Logs persistence
 * - Proactive OAuth token health scanner (15m) with automatic refresh rotation & deduplicated 7d/3d/expired owner alerts
 * - Organic & Paid Ads metrics + MTD spend ceiling syncer (30m) across all workspaces
 * - GDPR operational cascade erasure worker (60s) and isolated user-cleanup worker (60s)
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
        const fibers: Fiber.Fiber<number, never>[] = [];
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
          spawnSupervisedLoop(name, interval, task, summarize, isShuttingDown).pipe(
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
          "live-verification",
          intervals.liveVerificationInterval ?? "60 seconds",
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
        yield* register(
          "token-health",
          intervals.tokenHealthInterval ?? "15 minutes",
          runTokenHealthOnce(),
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
        yield* register(
          "metrics-sync",
          intervals.metricsSyncInterval ?? "30 minutes",
          runMetricsSyncAllWorkspacesOnce,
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
          "scheduled-job-prune",
          intervals.scheduledJobPruneInterval ?? "1 hour",
          runScheduledJobRetentionOnce(),
          (summary) => ({
            annotations: {
              prunedCount: summary.prunedCount,
            },
            expired: 0,
            failed: 0,
            processed: summary.prunedCount,
            retried: 0,
          }),
        );
      }),
    ),
  );

export const PealWorkersLive = makePealWorkersLive();
