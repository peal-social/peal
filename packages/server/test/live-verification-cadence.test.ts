import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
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
import type { WorkerIntervals } from "../src/workers/WorkerSupervisor.ts";
import { makePealWorkersLive, workerCyclesTotal } from "../src/workers/WorkerSupervisor.ts";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const BASE_MS = Date.UTC(2026, 11, 25, 0, 0, 0);
const OTHER_WORKER_HORIZON_MS = BASE_MS + 99 * HOUR_MS;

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
      yield* TestClock.withLive(Effect.sleep("1 millis"));
      yield* Effect.yieldNow;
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

    let liveVerificationClaimCalls = 0;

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
          claimDueJobs: (kind, { limit, leaseMs, share } = {}) =>
            Effect.suspend(() => {
              if (kind === "liveVerification") {
                liveVerificationClaimCalls += 1;
              }

              return inner.claimDueJobs(kind, { limit, leaseMs, share });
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
        billingEnabled: false,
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
      getLiveVerificationClaimCalls: () => liveVerificationClaimCalls,
      sharedLayer: Layer.succeedContext(built),
    };
  });

/** Starts the workers, where only `worker` runs again within the time a test covers. */
const startSupervisorOf = <A>(
  worker: "live-verification" | "overdue-posts",
  sharedLayer: Layer.Layer<A>,
  override?: Pick<WorkerIntervals, "liveVerificationInterval">,
) =>
  Effect.gen(function* () {
    const metricRegistry: Metric.MetricRegistry = new Map();
    yield* Layer.build(
      makePealWorkersLive({
        accountBillingInterval: "100 hours",
        accountLimitsInterval: "100 hours",
        erasureInterval: "100 hours",
        ...(worker === "live-verification"
          ? { overduePostsInterval: "100 hours" }
          : { liveVerificationInterval: "100 hours" }),
        ...override,
        mediaDeletionInterval: "100 hours",
        metricsSyncInterval: "100 hours",
        postDispatchInterval: "100 hours",
        scheduledJobPruneInterval: "100 hours",
        tokenHealthInterval: "100 hours",
        webhookDeliveryInterval: "100 hours",
        withdrawalEmailInterval: "100 hours",
      }).pipe(Layer.provide(sharedLayer)),
    ).pipe(Effect.provideService(Metric.MetricRegistry, metricRegistry));

    const cycleCount = Metric.value(Metric.withAttributes(workerCyclesTotal, { worker })).pipe(
      Effect.provideService(Metric.MetricRegistry, metricRegistry),
      Effect.map((state) => state.count),
    );

    const awaitCycleAndNextSleep = (expectedCycle: number) =>
      waitUntil(
        `${worker} cycle ${String(expectedCycle)} to complete and schedule next sleep`,
        Effect.gen(function* () {
          const cycles = yield* cycleCount;
          if (cycles < expectedCycle) {
            return false;
          }

          const state = yield* TestClock.testClockWith((tc) => Effect.sync(() => tc.stateUnsafe()));

          return state.sleeps.some(
            ([deadline]) => deadline > state.timestamp && deadline < OTHER_WORKER_HORIZON_MS,
          );
        }),
      );

    let completedCycles = 1;
    yield* awaitCycleAndNextSleep(completedCycles);

    const advanceTo = (targetMs: number) =>
      Effect.gen(function* () {
        while (true) {
          const state = yield* TestClock.testClockWith((tc) => Effect.sync(() => tc.stateUnsafe()));
          const nextDeadlines = state.sleeps
            .map(([deadline]) => deadline)
            .filter((deadline) => deadline > state.timestamp && deadline < OTHER_WORKER_HORIZON_MS);
          const nextDeadline = Array.match(nextDeadlines, {
            onEmpty: () => Number.POSITIVE_INFINITY,
            onNonEmpty: (deadlines) => Math.min(...deadlines),
          });

          if (nextDeadline > targetMs) {
            if (targetMs > state.timestamp) {
              yield* TestClock.adjust(targetMs - state.timestamp);
            }
            return;
          }

          yield* TestClock.adjust(nextDeadline - state.timestamp);
          completedCycles += 1;
          yield* awaitCycleAndNextSleep(completedCycles);
        }
      });

    return {
      advanceTo,
      cycleCount,
    };
  });

describe("live-verification worker cadence", () => {
  it.effect("polls every 5 minutes by default (12/hour, 288/day)", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeCountingHarness();
        const supervisor = yield* startSupervisorOf("live-verification", harness.sharedLayer);

        const initialClaims = harness.getLiveVerificationClaimCalls();
        const initialCycles = yield* supervisor.cycleCount;
        expect(initialClaims).toBe(1);
        expect(initialCycles).toBe(1);

        yield* supervisor.advanceTo(BASE_MS + HOUR_MS);
        const hourlyClaims = harness.getLiveVerificationClaimCalls() - initialClaims;
        const hourlyCycles = (yield* supervisor.cycleCount) - initialCycles;

        yield* supervisor.advanceTo(BASE_MS + DAY_MS);
        const dailyClaims = harness.getLiveVerificationClaimCalls() - initialClaims;
        const dailyCycles = (yield* supervisor.cycleCount) - initialCycles;

        expect({ dailyClaims, dailyCycles, hourlyClaims, hourlyCycles }).toEqual({
          dailyClaims: 288,
          dailyCycles: 288,
          hourlyClaims: 12,
          hourlyCycles: 12,
        });
      }),
    ),
  );

  it.effect("keeps liveVerificationInterval overridable for callers and tests", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeCountingHarness();
        const supervisor = yield* startSupervisorOf("live-verification", harness.sharedLayer, {
          liveVerificationInterval: "60 seconds",
        });

        const initialClaims = harness.getLiveVerificationClaimCalls();
        const initialCycles = yield* supervisor.cycleCount;

        yield* supervisor.advanceTo(BASE_MS + HOUR_MS);
        expect(harness.getLiveVerificationClaimCalls() - initialClaims).toBe(60);
        expect((yield* supervisor.cycleCount) - initialCycles).toBe(60);
      }),
    ),
  );
});

describe("overdue-posts worker cadence", () => {
  it.effect("checks at start and every 5 minutes", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeCountingHarness();
        const supervisor = yield* startSupervisorOf("overdue-posts", harness.sharedLayer);
        const initialCycles = yield* supervisor.cycleCount;

        yield* supervisor.advanceTo(BASE_MS + HOUR_MS);
        const cycles = yield* supervisor.cycleCount;

        expect({ cycles, initialCycles }).toEqual({ cycles: 13, initialCycles: 1 });
      }),
    ),
  );
});
