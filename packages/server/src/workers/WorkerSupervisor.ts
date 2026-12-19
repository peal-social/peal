import type { PealApi } from "@peal/domain";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import type { AdAdapterRegistry } from "../adapters/ads/AdAdapter.ts";
import type { SocialAdapterRegistry } from "../adapters/social/SocialAdapter.ts";
import type { AuthService } from "../auth/AuthService.ts";
import type { TokenVault } from "../auth/TokenVault.ts";
import type { ServerConfig } from "../config/ServerConfig.ts";
import type { OperationalStore } from "../db/OperationalStore.ts";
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

export interface WorkerIntervals {
  readonly erasureInterval?: Duration.Input;
  readonly liveVerificationInterval?: Duration.Input;
  readonly metricsSyncInterval?: Duration.Input;
  readonly postDispatchInterval?: Duration.Input;
  readonly tokenHealthInterval?: Duration.Input;
  readonly webhookDeliveryInterval?: Duration.Input;
}

const spawnSupervisedLoop = <R>(
  name: string,
  interval: Duration.Input,
  task: Effect.Effect<unknown, never, R>,
) =>
  task.pipe(
    Effect.catchCause((cause) => Effect.logWarning(`Peal worker "${name}" cycle failed`, cause)),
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
 * - GDPR operational cascade erasure worker (60s)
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
        yield* Effect.addFinalizer(() => Fiber.interruptAll(fibers));

        const register = <R>(
          name: string,
          interval: Duration.Input,
          task: Effect.Effect<unknown, never, R>,
        ) =>
          spawnSupervisedLoop(name, interval, task).pipe(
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
        );
        yield* register(
          "live-verification",
          intervals.liveVerificationInterval ?? "60 seconds",
          runLiveVerificationOnce(),
        );
        yield* register(
          "webhook-delivery",
          intervals.webhookDeliveryInterval ?? "15 seconds",
          runWebhookDeliveryOnce(),
        );
        yield* register(
          "token-health",
          intervals.tokenHealthInterval ?? "15 minutes",
          runTokenHealthOnce(),
        );
        yield* register(
          "metrics-sync",
          intervals.metricsSyncInterval ?? "30 minutes",
          runMetricsSyncAllWorkspacesOnce,
        );
        const erasureInterval = intervals.erasureInterval ?? "60 seconds";
        yield* register("erasure", erasureInterval, runErasureOnce());
        yield* register("user-cleanup", erasureInterval, runUserCleanupOnce());
      }),
    ),
  );

export const PealWorkersLive = makePealWorkersLive();
