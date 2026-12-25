import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as TestClock from "effect/testing/TestClock";
import { AdAdapterError, AdAdapterRegistry } from "../src/adapters/ads/AdAdapter.ts";
import { SocialAdapterError, SocialAdapterRegistry } from "../src/adapters/social/SocialAdapter.ts";
import { AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { PlatformStoreMemory } from "../src/db/PlatformStore.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import type { PealWorkerName, WorkerIntervals } from "../src/workers/WorkerSupervisor.ts";
import { makePealWorkersLive, workerCyclesTotal } from "../src/workers/WorkerSupervisor.ts";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const BASE_MS = Date.UTC(2026, 11, 25, 0, 0, 0);
const OTHER_WORKER_HORIZON_MS = BASE_MS + 99 * HOUR_MS;
const TRACKED_WORKERS: readonly PealWorkerName[] = [
  "media-deletion",
  "erasure",
  "user-cleanup",
  "account-limits",
];

const waitUntil = (
  label: string,
  predicate: Effect.Effect<boolean>,
  timeoutMs = 15_000,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const deadline = (yield* TestClock.withLive(Clock.currentTimeMillis)) + timeoutMs;
    while ((yield* TestClock.withLive(Clock.currentTimeMillis)) < deadline) {
      if (yield* predicate) {
        return;
      }
      for (let i = 0; i < 8; i += 1) {
        yield* Effect.yieldNow;
        if (yield* predicate) {
          return;
        }
      }
      yield* TestClock.withLive(Effect.sleep("1 millis"));
    }

    if (yield* predicate) {
      return;
    }

    return yield* Effect.die(
      new Error(`Timed out after ${String(timeoutMs)}ms waiting for ${label}`),
    );
  });

const makeCountingHarness = () =>
  Effect.gen(function* () {
    const clock = yield* Clock.Clock;
    yield* TestClock.setTime(BASE_MS);

    let mediaDeletionPolls = 0;
    let erasurePolls = 0;
    let userCleanupPolls = 0;
    let accountLimitsPolls = 0;

    const runtime = makePealRuntimeInMemory({ manual: true });
    const payments = makePaymentProviderMemory();
    const memoryDispatcher = makePublishDispatcherMemory();
    const adExec = makeAdExecutorMemory();

    const countingOperationalStoreLayer = Layer.effect(
      OperationalStore,
      Effect.gen(function* () {
        const inner = yield* OperationalStore;

        return {
          ...inner,
          claimDueJobs: (kind, limit, leaseMs, share) =>
            Effect.suspend(() => {
              if (kind === "mediaDeletion") {
                mediaDeletionPolls += 1;
              } else if (kind === "erasure") {
                erasurePolls += 1;
              } else if (kind === "userCleanup") {
                userCleanupPolls += 1;
              }

              return inner.claimDueJobs(kind, limit, leaseMs, share);
            }),
          listAccountAllowances: Effect.suspend(() => {
            accountLimitsPolls += 1;

            return inner.listAccountAllowances;
          }),
        };
      }),
    ).pipe(Layer.provide(OperationalStoreMemory));

    const socialRegistryLayer = Layer.succeed(SocialAdapterRegistry, {
      all: [],
      get: (platform) => ({
        fetchNativePosts: () => Effect.succeed([]),
        platform,
        publish: () =>
          Effect.fail(
            new SocialAdapterError({
              kind: "network_error",
              platform,
              reason: "unused",
            }),
          ),
        verifyLive: () =>
          Effect.fail(
            new SocialAdapterError({
              kind: "verification_unconfirmed",
              platform,
              reason: "unused",
            }),
          ),
      }),
    });

    const adRegistryLayer = Layer.succeed(AdAdapterRegistry, {
      get: (network) => ({
        applyAndVerify: () =>
          Effect.fail(new AdAdapterError({ kind: "unknown", network, reason: "unused" })),
        fetchCampaignSnapshots: () => Effect.succeed([]),
        network,
        readCampaignBudget: () =>
          Effect.succeed({ active: false, budgetRef: "synthetic-budget", dailyBudgetCents: 0 }),
        rollbackChange: () =>
          Effect.fail(new AdAdapterError({ kind: "unknown", network, reason: "unused" })),
      }),
    });

    const baseInfra = Layer.mergeAll(
      ServerConfigTest({
        apiUrl: "https://api.peal.example",
        appUrl: "https://app.peal.example",
        billingEnabled: true,
      }),
      countingOperationalStoreLayer,
      PlatformStoreMemory,
      MailerMemory,
      PostHogServiceMemory,
      MediaStorageMemory,
      PublicHttpFake(() => ({ body: "{}", status: 200 })),
      AuthServiceMemory,
      socialRegistryLayer,
      adRegistryLayer,
      Layer.succeed(Clock.Clock, clock),
    );
    const vaultLayer = TokenVaultLive.pipe(Layer.provide(baseInfra));
    const infraWithVault = Layer.mergeAll(baseInfra, vaultLayer);
    const externals = Layer.mergeAll(
      SessionLive,
      ErasureCascadeLive,
      ReconnectAlertsLive,
      payments.layer,
      memoryDispatcher.layer,
      adExec.layer,
    ).pipe(Layer.provide(infraWithVault));
    const fullLayer = Layer.mergeAll(
      infraWithVault,
      externals,
      runtime.layer.pipe(Layer.provide(externals)),
    );

    const built = yield* Layer.build(fullLayer);

    return {
      getPolls: () => ({
        accountLimits: accountLimitsPolls,
        erasure: erasurePolls,
        mediaDeletion: mediaDeletionPolls,
        userCleanup: userCleanupPolls,
      }),
      sharedLayer: Layer.succeedContext(built),
    };
  });

const startTrackedWorkersSupervisor = <A>(
  sharedLayer: Layer.Layer<A>,
  override?: Pick<WorkerIntervals, "erasureInterval" | "mediaDeletionInterval">,
) =>
  Effect.gen(function* () {
    const metricRegistry: Metric.MetricRegistry = new Map();
    yield* Layer.build(
      makePealWorkersLive({
        accountBillingInterval: "100 hours",
        ...(override?.erasureInterval !== undefined
          ? { erasureInterval: override.erasureInterval }
          : {}),
        liveVerificationInterval: "100 hours",
        ...(override?.mediaDeletionInterval !== undefined
          ? { mediaDeletionInterval: override.mediaDeletionInterval }
          : {}),
        metricsSyncInterval: "100 hours",
        postDispatchInterval: "100 hours",
        scheduledJobPruneInterval: "100 hours",
        tokenHealthInterval: "100 hours",
        webhookDeliveryInterval: "100 hours",
      }).pipe(Layer.provide(sharedLayer)),
    ).pipe(Effect.provideService(Metric.MetricRegistry, metricRegistry));

    const cycleCountFor = (worker: PealWorkerName) =>
      Metric.value(Metric.withAttributes(workerCyclesTotal, { worker })).pipe(
        Effect.provideService(Metric.MetricRegistry, metricRegistry),
        Effect.map((state) => state.count),
      );

    const getCycles = Effect.gen(function* () {
      const [mediaDeletion, erasure, userCleanup, accountLimits] = yield* Effect.all(
        [
          cycleCountFor("media-deletion"),
          cycleCountFor("erasure"),
          cycleCountFor("user-cleanup"),
          cycleCountFor("account-limits"),
        ],
        { concurrency: 4 },
      );

      return { accountLimits, erasure, mediaDeletion, userCleanup };
    });

    const totalTrackedCycles = getCycles.pipe(
      Effect.map((c) => c.mediaDeletion + c.erasure + c.userCleanup + c.accountLimits),
    );

    const awaitAllSettled = (expectedTotalCycles: number) =>
      waitUntil(
        `tracked workers to reach ${String(expectedTotalCycles)} total cycles and reschedule`,
        Effect.gen(function* () {
          const total = yield* totalTrackedCycles;
          if (total < expectedTotalCycles) {
            return false;
          }

          const state = yield* TestClock.testClockWith((tc) => Effect.sync(() => tc.stateUnsafe()));
          const scheduledTracked = state.sleeps.filter(
            ([deadline]) => deadline > state.timestamp && deadline < OTHER_WORKER_HORIZON_MS,
          );

          return scheduledTracked.length === TRACKED_WORKERS.length;
        }),
      );

    let completedCycles = TRACKED_WORKERS.length;
    yield* awaitAllSettled(completedCycles);

    const advanceTo = (targetMs: number) =>
      Effect.gen(function* () {
        while (true) {
          const state = yield* TestClock.testClockWith((tc) => Effect.sync(() => tc.stateUnsafe()));
          const futureDeadlines = state.sleeps
            .map(([deadline]) => deadline)
            .filter((deadline) => deadline > state.timestamp && deadline < OTHER_WORKER_HORIZON_MS);
          const nextDeadline =
            futureDeadlines.length > 0 ? Math.min(...futureDeadlines) : Number.POSITIVE_INFINITY;

          if (nextDeadline > targetMs) {
            if (targetMs > state.timestamp) {
              yield* TestClock.adjust(targetMs - state.timestamp);
            }
            return;
          }

          const dueCount = futureDeadlines.filter((deadline) => deadline === nextDeadline).length;
          yield* TestClock.adjust(nextDeadline - state.timestamp);
          completedCycles += dueCount;
          yield* awaitAllSettled(completedCycles);
        }
      });

    return {
      advanceTo,
      getCycles,
    };
  });

describe("media-deletion, erasure, user-cleanup, and account-limits worker cadence", () => {
  it.effect(
    "polls media-deletion every 60s, erasure and user-cleanup every 5m, and keeps account-limits at 60s",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const harness = yield* makeCountingHarness();
          const supervisor = yield* startTrackedWorkersSupervisor(harness.sharedLayer);

          const initialPolls = harness.getPolls();
          const initialCycles = yield* supervisor.getCycles;
          expect(initialPolls).toEqual({
            accountLimits: 1,
            erasure: 1,
            mediaDeletion: 1,
            userCleanup: 1,
          });
          expect(initialCycles).toEqual({
            accountLimits: 1,
            erasure: 1,
            mediaDeletion: 1,
            userCleanup: 1,
          });

          yield* supervisor.advanceTo(BASE_MS + HOUR_MS);
          const afterHourPolls = harness.getPolls();
          const afterHourCycles = yield* supervisor.getCycles;
          const hourlyPolls = {
            accountLimits: afterHourPolls.accountLimits - initialPolls.accountLimits,
            erasure: afterHourPolls.erasure - initialPolls.erasure,
            mediaDeletion: afterHourPolls.mediaDeletion - initialPolls.mediaDeletion,
            userCleanup: afterHourPolls.userCleanup - initialPolls.userCleanup,
          };
          const hourlyCycles = {
            accountLimits: afterHourCycles.accountLimits - initialCycles.accountLimits,
            erasure: afterHourCycles.erasure - initialCycles.erasure,
            mediaDeletion: afterHourCycles.mediaDeletion - initialCycles.mediaDeletion,
            userCleanup: afterHourCycles.userCleanup - initialCycles.userCleanup,
          };

          yield* supervisor.advanceTo(BASE_MS + DAY_MS);
          const afterDayPolls = harness.getPolls();
          const afterDayCycles = yield* supervisor.getCycles;
          const dailyPolls = {
            accountLimits: afterDayPolls.accountLimits - initialPolls.accountLimits,
            erasure: afterDayPolls.erasure - initialPolls.erasure,
            mediaDeletion: afterDayPolls.mediaDeletion - initialPolls.mediaDeletion,
            userCleanup: afterDayPolls.userCleanup - initialPolls.userCleanup,
          };
          const dailyCycles = {
            accountLimits: afterDayCycles.accountLimits - initialCycles.accountLimits,
            erasure: afterDayCycles.erasure - initialCycles.erasure,
            mediaDeletion: afterDayCycles.mediaDeletion - initialCycles.mediaDeletion,
            userCleanup: afterDayCycles.userCleanup - initialCycles.userCleanup,
          };

          const combinedDeletionErasureDaily =
            dailyPolls.mediaDeletion + dailyPolls.erasure + dailyPolls.userCleanup;

          expect({
            combinedDeletionErasureDaily,
            dailyCycles,
            dailyPolls,
            hourlyCycles,
            hourlyPolls,
          }).toEqual({
            combinedDeletionErasureDaily: 2016,
            dailyCycles: {
              accountLimits: 1440,
              erasure: 288,
              mediaDeletion: 1440,
              userCleanup: 288,
            },
            dailyPolls: {
              accountLimits: 1440,
              erasure: 288,
              mediaDeletion: 1440,
              userCleanup: 288,
            },
            hourlyCycles: {
              accountLimits: 60,
              erasure: 12,
              mediaDeletion: 60,
              userCleanup: 12,
            },
            hourlyPolls: {
              accountLimits: 60,
              erasure: 12,
              mediaDeletion: 60,
              userCleanup: 12,
            },
          });
        }),
      ),
  );

  it.effect(
    "keeps erasureInterval and mediaDeletionInterval overridable for callers and tests",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const harness = yield* makeCountingHarness();
          const supervisor = yield* startTrackedWorkersSupervisor(harness.sharedLayer, {
            erasureInterval: "60 seconds",
            mediaDeletionInterval: "15 seconds",
          });

          const initialPolls = harness.getPolls();
          const initialCycles = yield* supervisor.getCycles;

          yield* supervisor.advanceTo(BASE_MS + HOUR_MS);
          const afterHourPolls = harness.getPolls();
          const afterHourCycles = yield* supervisor.getCycles;

          expect({
            cycles: {
              accountLimits: afterHourCycles.accountLimits - initialCycles.accountLimits,
              erasure: afterHourCycles.erasure - initialCycles.erasure,
              mediaDeletion: afterHourCycles.mediaDeletion - initialCycles.mediaDeletion,
              userCleanup: afterHourCycles.userCleanup - initialCycles.userCleanup,
            },
            polls: {
              accountLimits: afterHourPolls.accountLimits - initialPolls.accountLimits,
              erasure: afterHourPolls.erasure - initialPolls.erasure,
              mediaDeletion: afterHourPolls.mediaDeletion - initialPolls.mediaDeletion,
              userCleanup: afterHourPolls.userCleanup - initialPolls.userCleanup,
            },
          }).toEqual({
            cycles: {
              accountLimits: 60,
              erasure: 60,
              mediaDeletion: 240,
              userCleanup: 60,
            },
            polls: {
              accountLimits: 60,
              erasure: 60,
              mediaDeletion: 240,
              userCleanup: 60,
            },
          });
        }),
      ),
  );
});
