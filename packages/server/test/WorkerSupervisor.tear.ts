import { EffectHostScheduler } from "@anomaly/tear/host/effect";
import type { Choice, HostCtx } from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import type { PealApi } from "@peal/domain";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import type { AdAdapterRegistry } from "../src/adapters/ads/AdAdapter.ts";
import { AdAdapterRegistryLive, SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import type { SocialAdapterRegistry } from "../src/adapters/social/SocialAdapter.ts";
import type { AuthService } from "../src/auth/AuthService.ts";
import { AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import type { TokenVault } from "../src/auth/TokenVault.ts";
import { TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import type { ServerConfig } from "../src/config/ServerConfig.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import type { ScheduledJobKind } from "../src/db/OperationalStore.ts";
import {
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
} from "../src/db/OperationalStore.ts";
import type { Mailer } from "../src/mail/Mailer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import type { MediaStorage } from "../src/media/MediaStorage.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import type { PublicHttp } from "../src/outbound/PublicHttp.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import type { CommittedDomain } from "../src/runtime/CommittedDomain.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import type { PostHogService } from "../src/telemetry/PostHogService.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import {
  ErasureCascadeLive,
  runErasureOnce,
  runUserCleanupOnce,
} from "../src/workers/ErasureWorker.ts";
import { runLiveVerificationOnce } from "../src/workers/LiveVerificationWorker.ts";
import { runMediaDeletionOnce } from "../src/workers/MediaDeletionWorker.ts";
import { runMetricsSyncAllWorkspacesOnce } from "../src/workers/MetricsSyncWorker.ts";
import { runPostDispatchOnce } from "../src/workers/PostDispatchWorker.ts";
import { runTokenHealthOnce } from "../src/workers/TokenHealthWorker.ts";
import { runWebhookDeliveryOnce } from "../src/workers/WebhookDeliveryWorker.ts";
import { runWithdrawalEmailRetryOnce } from "../src/workers/WithdrawalEmailWorker.ts";
import type { WorkerIntervals } from "../src/workers/WorkerSupervisor.ts";
import { makePealWorkersLive } from "../src/workers/WorkerSupervisor.ts";

const PLANTED_BUG = "sequential-shutdown-and-unisolated-erasure";
const INTERVAL_MS = 100;

const ALL_WORKERS = [
  "post-dispatch",
  "live-verification",
  "webhook-delivery",
  "token-health",
  "metrics-sync",
  "erasure",
  "user-cleanup",
  "media-deletion",
  "withdrawal-email",
] as const;

type WorkerId = (typeof ALL_WORKERS)[number];

/** These run one loop for each group of accounts, all through the same store call. */
const LOOPS_BY_WORKER: Partial<Record<WorkerId, number>> = {
  // One of them is the token health loop, which first looks for logins without an account.
  "metrics-sync": 4,
  "token-health": 2,
};

const loopsOf = (worker: WorkerId): number => LOOPS_BY_WORKER[worker] ?? 1;

const CANARY_WORKERS = [
  "live-verification",
  "token-health",
  "metrics-sync",
  "media-deletion",
  "withdrawal-email",
] as const;

const TARGET_WORKERS = ["post-dispatch", "webhook-delivery", "erasure", "user-cleanup"] as const;
type TargetWorker = (typeof TARGET_WORKERS)[number];

type WorkerMode = "ok" | "fail" | "die" | "interrupt" | "slow" | "draining";
type WorkerHealth = "idle" | "healthy" | "degraded-recoverable" | "degraded";

const WORKER_INTERVALS: WorkerIntervals = {
  erasureInterval: Duration.millis(INTERVAL_MS),
  liveVerificationInterval: Duration.millis(INTERVAL_MS),
  mediaDeletionInterval: Duration.millis(INTERVAL_MS),
  metricsSyncInterval: Duration.millis(INTERVAL_MS),
  postDispatchInterval: Duration.millis(INTERVAL_MS),
  tokenHealthInterval: Duration.millis(INTERVAL_MS),
  webhookDeliveryInterval: Duration.millis(INTERVAL_MS),
  withdrawalEmailInterval: Duration.millis(INTERVAL_MS),
};

type Act =
  | { readonly ms: number; readonly op: "advanceClock" }
  | { readonly mode: WorkerMode; readonly op: "setMode"; readonly worker: TargetWorker }
  | { readonly op: "releaseSlow"; readonly worker: TargetWorker }
  | { readonly op: "releaseDrain"; readonly worker: TargetWorker }
  | { readonly op: "initiateShutdown" }
  | { readonly op: "restart" };

const WorkerIdSchema = Schema.Literals(ALL_WORKERS);

const ReplySchema = Schema.Union([
  Schema.Struct({
    afterGen: Schema.Int,
    afterRunning: Schema.Boolean,
    afterShutdownInProgress: Schema.Boolean,
    afterTicks: Schema.Int,
    beforeGen: Schema.Int,
    beforeRunning: Schema.Boolean,
    beforeShutdownInProgress: Schema.Boolean,
    beforeTicks: Schema.Int,
    kind: Schema.Literal("clockAdvanced"),
  }),
  Schema.Struct({
    kind: Schema.Literal("modeSet"),
    mode: Schema.Literals(["ok", "fail", "die", "interrupt", "slow", "draining"]),
    worker: WorkerIdSchema,
  }),
  Schema.Struct({
    kind: Schema.Literal("gateReleased"),
    released: Schema.Boolean,
    worker: WorkerIdSchema,
  }),
  Schema.Struct({
    drainPendingAtCall: Schema.Boolean,
    initiated: Schema.Boolean,
    kind: Schema.Literal("shutdownInitiated"),
    shutdownInProgress: Schema.Boolean,
  }),
  Schema.Struct({
    generation: Schema.Int,
    kind: Schema.Literal("restarted"),
    restarted: Schema.Boolean,
  }),
]);

interface TickIssue {
  readonly gen: number;
  readonly worker: WorkerId;
}

interface SpacingIssue {
  readonly gap: number;
  readonly gen: number;
  readonly worker: WorkerId;
}

interface Snap {
  readonly activeByWorker: Readonly<Record<WorkerId, number>>;
  readonly activeGeneration: number;
  readonly completedByWorker: Readonly<Record<WorkerId, number>>;
  readonly defectsByWorker: Readonly<Record<WorkerId, number>>;
  readonly drainGatedWorkers: readonly TargetWorker[];
  readonly healthByWorker: Readonly<Record<WorkerId, WorkerHealth>>;
  readonly maxConcurrentByWorker: Readonly<Record<WorkerId, number>>;
  readonly modes: Readonly<Record<WorkerId, WorkerMode>>;
  readonly postShutdownTicks: readonly TickIssue[];
  readonly running: boolean;
  readonly shutdownInProgress: boolean;
  readonly shutdownInitiatedGen: number | null;
  readonly slowGatedWorkers: readonly TargetWorker[];
  readonly spacingViolations: readonly SpacingIssue[];
  readonly startedByWorker: Readonly<Record<WorkerId, number>>;
  readonly startedInCurrentGen: Readonly<Record<WorkerId, number>>;
  readonly stoppedTickCount: number;
  readonly totalLiveTicks: number;
  readonly typedErrorsByWorker: Readonly<Record<WorkerId, number>>;
  readonly unexpectedMidFlightInterrupts: readonly TickIssue[];
  readonly warningsByWorker: Readonly<Record<WorkerId, number>>;
  readonly zombieTickCount: number;
}

interface State {
  readonly hadDefectBeforeRecovery: Record<TargetWorker, boolean>;
  lastObservedRestartGen: number;
  readonly modeByWorker: Record<TargetWorker, WorkerMode>;
  recoveredAfterDefectCount: number;
  restartCount: number;
}

type WorkerStaticDeps =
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
  | PostHogService;

interface SupervisorApp {
  readonly activeByWorker: Map<WorkerId, number>;
  activeGeneration: number;
  activeScope: Scope.Closeable | null;
  readonly baseDeps: Context.Context<WorkerStaticDeps>;
  readonly baseStore: OperationalStore["Service"];
  readonly bug: string | undefined;
  closeFiber: Fiber.Fiber<void, never> | null;
  readonly completedByWorker: Map<WorkerId, number>;
  readonly defectsByWorker: Map<WorkerId, number>;
  readonly drainGates: Map<WorkerId, Deferred.Deferred<void>>;
  readonly healthByWorker: Record<WorkerId, WorkerHealth>;
  readonly interruptedByWorker: Map<WorkerId, number>;
  /** When the idle loops of each worker ended their last tick, oldest first. */
  readonly idleLoopEnds: Map<WorkerId, readonly { readonly gen: number; readonly ms: number }[]>;
  readonly maxConcurrentByWorker: Map<WorkerId, number>;
  readonly modes: Record<WorkerId, WorkerMode>;
  readonly postShutdownTicks: TickIssue[];
  running: boolean;
  readonly sched: EffectHostScheduler;
  shutdownClosingGen: number | null;
  shutdownInProgress: boolean;
  shutdownInitiatedGen: number | null;
  readonly slowGates: Map<WorkerId, Deferred.Deferred<void>>;
  readonly spacingViolations: SpacingIssue[];
  readonly startedByWorker: Map<WorkerId, number>;
  readonly startedInCurrentGen: Map<WorkerId, number>;
  stoppedTickCount: number;
  totalLiveTicks: number;
  readonly typedErrorsByWorker: Map<WorkerId, number>;
  readonly unexpectedMidFlightInterrupts: TickIssue[];
  readonly warningsByWorker: Map<WorkerId, number>;
  zombieTickCount: number;
}

interface SharedStaticRuntime {
  readonly baseDeps: Context.Context<WorkerStaticDeps>;
  readonly baseStore: OperationalStore["Service"];
}

let sharedRuntimePromise: Promise<SharedStaticRuntime> | null = null;

const getSharedStaticRuntime = (): Promise<SharedStaticRuntime> => {
  if (sharedRuntimePromise !== null) {
    return sharedRuntimePromise;
  }

  const silentLogger = Logger.layer([], { mergeWithExisting: false });
  const config = ServerConfigTest();
  const fakeHttp = PublicHttpFake(() => ({ body: "{}", status: 200 }));
  const baseInfra = Layer.mergeAll(
    config,
    fakeHttp,
    OperationalStoreMemory,
    MailerMemory,
    PostHogServiceMemory,
    MediaStorageMemory,
    SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
    AdAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
    AuthServiceMemory,
  );
  const withVault = Layer.mergeAll(baseInfra, TokenVaultLive.pipe(Layer.provide(baseInfra)));
  const externals = Layer.mergeAll(
    SessionLive,
    ErasureCascadeLive,
    ReconnectAlertsLive,
    makePaymentProviderMemory().layer,
    makePublishDispatcherMemory().layer,
    makeAdExecutorMemory().layer,
  ).pipe(Layer.provide(withVault));
  const domain = makePealRuntimeInMemory().layer.pipe(Layer.provide(externals));
  const fullLayer = Layer.mergeAll(withVault, externals, domain).pipe(Layer.provide(silentLogger));

  const scope = Scope.makeUnsafe();
  sharedRuntimePromise = Effect.runPromise(
    Effect.gen(function* () {
      const context = yield* Layer.buildWithScope(fullLayer, scope);
      const baseStore = Context.get(context, OperationalStore);

      return {
        baseDeps: context,
        baseStore,
      };
    }).pipe(Effect.provide(silentLogger)),
  );

  return sharedRuntimePromise;
};

const isWorkerId = (value: string): value is WorkerId =>
  (ALL_WORKERS as readonly string[]).includes(value);

const WORKER_BY_JOB_KIND: Readonly<Record<ScheduledJobKind, WorkerId>> = {
  erasure: "erasure",
  liveVerification: "live-verification",
  mediaDeletion: "media-deletion",
  publishPost: "post-dispatch",
  userCleanup: "user-cleanup",
  webhookDelivery: "webhook-delivery",
  withdrawalEmailRetry: "withdrawal-email",
};

const workerForJobKind = (kind: ScheduledJobKind): WorkerId => WORKER_BY_JOB_KIND[kind];

const makeWorkerRecord = <T>(getValue: (worker: WorkerId) => T): Record<WorkerId, T> => ({
  erasure: getValue("erasure"),
  "live-verification": getValue("live-verification"),
  "media-deletion": getValue("media-deletion"),
  "metrics-sync": getValue("metrics-sync"),
  "post-dispatch": getValue("post-dispatch"),
  "token-health": getValue("token-health"),
  "user-cleanup": getValue("user-cleanup"),
  "webhook-delivery": getValue("webhook-delivery"),
  "withdrawal-email": getValue("withdrawal-email"),
});

const totalStartedTicks = (app: SupervisorApp): number => {
  let sum = 0;
  for (const worker of ALL_WORKERS) {
    sum += app.startedByWorker.get(worker) ?? 0;
  }

  return sum;
};

const executeWorkerHook = (
  app: SupervisorApp,
  gen: number,
  worker: WorkerId,
): Effect.Effect<void, OperationalStoreError> =>
  Effect.suspend(() => {
    const nowMs = Number(app.sched.runtime.nowNs() / 1_000_000n);

    if (gen !== app.activeGeneration) {
      app.zombieTickCount += 1;
    }

    if (!app.running && !app.shutdownInProgress) {
      app.stoppedTickCount += 1;
    }

    if (app.shutdownInitiatedGen === gen) {
      app.postShutdownTicks.push({ gen, worker });
    }

    const idle = (app.idleLoopEnds.get(worker) ?? []).filter((end) => end.gen === gen);
    const [longestIdle] = idle;
    const running = app.activeByWorker.get(worker) ?? 0;
    // Until every loop has ticked once, this can be the first tick of another loop.
    if (longestIdle !== undefined && idle.length + running >= loopsOf(worker)) {
      app.idleLoopEnds.set(worker, idle.slice(1));
      const gap = nowMs - longestIdle.ms;
      if (gap < INTERVAL_MS) {
        app.spacingViolations.push({ gap, gen, worker });
      }
    }

    const mode = app.modes[worker];
    const active = (app.activeByWorker.get(worker) ?? 0) + 1;
    app.activeByWorker.set(worker, active);
    const prevMax = app.maxConcurrentByWorker.get(worker) ?? 0;
    if (active > prevMax) {
      app.maxConcurrentByWorker.set(worker, active);
    }

    app.startedByWorker.set(worker, (app.startedByWorker.get(worker) ?? 0) + 1);
    if (gen === app.activeGeneration) {
      app.startedInCurrentGen.set(worker, (app.startedInCurrentGen.get(worker) ?? 0) + 1);
    }
    app.totalLiveTicks += 1;

    const releaseActive = Effect.sync(() => {
      const current = app.activeByWorker.get(worker) ?? 1;
      app.activeByWorker.set(worker, Math.max(0, current - 1));
      app.totalLiveTicks = Math.max(0, app.totalLiveTicks - 1);
      app.idleLoopEnds.set(worker, [
        ...(app.idleLoopEnds.get(worker) ?? []).filter((end) => end.gen === gen),
        { gen, ms: Number(app.sched.runtime.nowNs() / 1_000_000n) },
      ]);
    });

    const modeHandlers: Readonly<
      Record<WorkerMode, () => Effect.Effect<void, OperationalStoreError>>
    > = {
      die: () =>
        Effect.yieldNow.pipe(
          Effect.andThen(
            Effect.sync(() => {
              app.defectsByWorker.set(worker, (app.defectsByWorker.get(worker) ?? 0) + 1);
              app.healthByWorker[worker] = "degraded";
            }),
          ),
          Effect.andThen(Effect.die(new Error(`synthetic-defect:${worker}`))),
        ),
      draining: () => {
        const gate = Deferred.makeUnsafe<void>();
        app.drainGates.set(worker, gate);

        return Effect.uninterruptible(
          Deferred.await(gate).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                app.completedByWorker.set(worker, (app.completedByWorker.get(worker) ?? 0) + 1);
                app.healthByWorker[worker] = "healthy";
              }),
            ),
            Effect.ensuring(
              Effect.sync(() => {
                if (app.drainGates.get(worker) === gate) {
                  app.drainGates.delete(worker);
                }
              }),
            ),
          ),
        );
      },
      fail: () =>
        Effect.yieldNow.pipe(
          Effect.andThen(
            Effect.sync(() => {
              app.typedErrorsByWorker.set(worker, (app.typedErrorsByWorker.get(worker) ?? 0) + 1);
              app.healthByWorker[worker] = "degraded-recoverable";
            }),
          ),
          Effect.andThen(
            Effect.fail(new OperationalStoreError({ reason: `synthetic-store-error:${worker}` })),
          ),
        ),
      interrupt: () =>
        Effect.yieldNow.pipe(
          Effect.andThen(
            Effect.sync(() => {
              app.defectsByWorker.set(worker, (app.defectsByWorker.get(worker) ?? 0) + 1);
              app.healthByWorker[worker] = "degraded";
            }),
          ),
          Effect.andThen(Effect.interrupt),
        ),
      ok: () =>
        Effect.yieldNow.pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              app.completedByWorker.set(worker, (app.completedByWorker.get(worker) ?? 0) + 1);
              app.healthByWorker[worker] = "healthy";
            }),
          ),
        ),
      slow: () => {
        const gate = Deferred.makeUnsafe<void>();
        app.slowGates.set(worker, gate);

        return Deferred.await(gate).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              app.completedByWorker.set(worker, (app.completedByWorker.get(worker) ?? 0) + 1);
              app.healthByWorker[worker] = "healthy";
            }),
          ),
          Effect.onInterrupt(() =>
            Effect.sync(() => {
              app.interruptedByWorker.set(worker, (app.interruptedByWorker.get(worker) ?? 0) + 1);
              if (app.shutdownClosingGen !== gen) {
                app.unexpectedMidFlightInterrupts.push({ gen, worker });
              }
            }),
          ),
          Effect.ensuring(
            Effect.sync(() => {
              if (app.slowGates.get(worker) === gate) {
                app.slowGates.delete(worker);
              }
            }),
          ),
        );
      },
    };

    return Effect.ensuring(modeHandlers[mode](), releaseActive);
  });

const makeStoreLayerForGeneration = (
  app: SupervisorApp,
  gen: number,
): Layer.Layer<OperationalStore> =>
  Layer.succeed(OperationalStore, {
    ...app.baseStore,
    claimDueJobs: (kind) =>
      executeWorkerHook(app, gen, workerForJobKind(kind)).pipe(Effect.as([] as const)),
    listDistinctTokenWorkspaces: executeWorkerHook(app, gen, "metrics-sync").pipe(
      Effect.as([] as const),
    ),
    listDistinctTokenWorkspacesForParts: () =>
      executeWorkerHook(app, gen, "metrics-sync").pipe(Effect.as([] as const)),
    listExpiringTokens: () =>
      executeWorkerHook(app, gen, "token-health").pipe(Effect.as([] as const)),
  });

const WARNING_MESSAGE_PATTERN = /^Peal worker "([^"]+)" cycle failed$/u;
const LogTupleSchema = Schema.TupleWithRest(Schema.Tuple([Schema.String]), [Schema.Unknown]);

const makeCaptureLoggerLayer = (app: SupervisorApp): Layer.Layer<never> => {
  const captureLogger = Logger.make<unknown, void>((options) => {
    const maybeMessage = Schema.decodeUnknownOption(Schema.String)(options.message);
    let first: string | null = null;
    if (Option.isSome(maybeMessage)) {
      first = maybeMessage.value;
    } else {
      const maybeMessageParts = Schema.decodeUnknownOption(LogTupleSchema)(options.message);
      if (Option.isSome(maybeMessageParts)) {
        first = maybeMessageParts.value[0];
      }
    }
    if (first === null) {
      return;
    }

    const match = WARNING_MESSAGE_PATTERN.exec(first);
    const workerName = match?.[1];
    if (workerName !== undefined && isWorkerId(workerName)) {
      app.warningsByWorker.set(workerName, (app.warningsByWorker.get(workerName) ?? 0) + 1);
    }
  });

  return Logger.layer([captureLogger], { mergeWithExisting: false });
};

const spawnPlantedBugLoop = <R>(
  name: string,
  interval: Duration.Input,
  task: Effect.Effect<unknown, never, R>,
) =>
  task.pipe(
    Effect.catchCause((cause) => Effect.logWarning(`Peal worker "${name}" cycle failed`, cause)),
    Effect.repeat(Schedule.spaced(Duration.fromInputUnsafe(interval))),
    Effect.forkScoped,
    Effect.asVoid,
  );

/**
 * Planted-bug variant reproducing the pre-fix sequential LIFO `Effect.forkScoped` shutdown
 * and unisolated `Effect.all([runErasureOnce(), runUserCleanupOnce()])` over the real workers.
 */
const makePlantedBugWorkersLive = (intervals: WorkerIntervals) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      yield* spawnPlantedBugLoop(
        "post-dispatch",
        intervals.postDispatchInterval ?? "15 seconds",
        runPostDispatchOnce(),
      );
      yield* spawnPlantedBugLoop(
        "live-verification",
        intervals.liveVerificationInterval ?? "60 seconds",
        runLiveVerificationOnce(),
      );
      yield* spawnPlantedBugLoop(
        "webhook-delivery",
        intervals.webhookDeliveryInterval ?? "15 seconds",
        runWebhookDeliveryOnce(),
      );
      yield* spawnPlantedBugLoop(
        "token-health",
        intervals.tokenHealthInterval ?? "15 minutes",
        runTokenHealthOnce(),
      );
      yield* spawnPlantedBugLoop(
        "metrics-sync",
        intervals.metricsSyncInterval ?? "30 minutes",
        runMetricsSyncAllWorkspacesOnce(),
      );
      yield* spawnPlantedBugLoop(
        "erasure",
        intervals.erasureInterval ?? "60 seconds",
        Effect.all([runErasureOnce(), runUserCleanupOnce()], { concurrency: 2 }),
      );
      yield* spawnPlantedBugLoop(
        "media-deletion",
        intervals.mediaDeletionInterval ?? "15 seconds",
        runMediaDeletionOnce(),
      );
      yield* spawnPlantedBugLoop(
        "withdrawal-email",
        intervals.withdrawalEmailInterval ?? "60 seconds",
        runWithdrawalEmailRetryOnce(),
      );
    }),
  );

const startSupervisorEffect = (app: SupervisorApp): Effect.Effect<boolean> =>
  Effect.suspend(() => {
    if (app.running || app.shutdownInProgress) {
      return Effect.succeed(false);
    }

    const nextGen = app.activeGeneration + 1;
    app.activeGeneration = nextGen;
    app.running = true;
    app.shutdownClosingGen = null;
    app.shutdownInitiatedGen = null;
    app.startedInCurrentGen.clear();

    const scope = Scope.makeUnsafe();
    app.activeScope = scope;

    const supervisorLayer =
      app.bug === PLANTED_BUG
        ? makePlantedBugWorkersLive(WORKER_INTERVALS)
        : makePealWorkersLive(WORKER_INTERVALS);

    const envLayer = Layer.mergeAll(
      Layer.succeedContext(app.baseDeps),
      makeStoreLayerForGeneration(app, nextGen),
      makeCaptureLoggerLayer(app),
    );

    return Layer.buildWithScope(supervisorLayer.pipe(Layer.provide(envLayer)), scope).pipe(
      Effect.as(true),
    );
  });

const runActionEffect = (app: SupervisorApp, action: Act): Effect.Effect<typeof ReplySchema.Type> =>
  Match.value(action).pipe(
    Match.discriminatorsExhaustive("op")({
      advanceClock: (act) =>
        Effect.gen(function* () {
          const beforeGen = app.activeGeneration;
          const beforeRunning = app.running;
          const beforeShutdownInProgress = app.shutdownInProgress;
          const beforeTicks = totalStartedTicks(app);
          const targetNs = app.sched.runtime.nowNs() + BigInt(act.ms) * 1_000_000n;
          app.sched.runtime.advanceClockToNs(targetNs);
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;

          return {
            afterGen: app.activeGeneration,
            afterRunning: app.running,
            afterShutdownInProgress: app.shutdownInProgress,
            afterTicks: totalStartedTicks(app),
            beforeGen,
            beforeRunning,
            beforeShutdownInProgress,
            beforeTicks,
            kind: "clockAdvanced" as const,
          };
        }),

      initiateShutdown: () =>
        Effect.gen(function* () {
          const scope = app.activeScope;
          const gen = app.activeGeneration;
          if (scope === null || app.shutdownInProgress) {
            return {
              drainPendingAtCall: app.drainGates.size > 0,
              initiated: false,
              kind: "shutdownInitiated" as const,
              shutdownInProgress: app.shutdownInProgress,
            };
          }

          const drainPendingAtCall = app.drainGates.size > 0;
          app.shutdownInProgress = true;
          app.shutdownClosingGen = gen;

          const closeFiber = yield* Scope.close(scope, Exit.void).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                if (app.activeGeneration === gen) {
                  app.activeScope = null;
                  app.running = false;
                  app.shutdownInProgress = false;
                  app.closeFiber = null;
                }
              }),
            ),
            Effect.forkDetach({ startImmediately: true }),
          );
          app.closeFiber = closeFiber;
          app.shutdownInitiatedGen = gen;
          yield* Effect.yieldNow;

          return {
            drainPendingAtCall,
            initiated: true,
            kind: "shutdownInitiated" as const,
            shutdownInProgress: app.shutdownInProgress,
          };
        }),

      releaseDrain: (act) =>
        Effect.gen(function* () {
          const gate = app.drainGates.get(act.worker);
          if (gate === undefined) {
            return { kind: "gateReleased" as const, released: false, worker: act.worker };
          }

          const released = yield* Deferred.succeed(gate, undefined);
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;

          return { kind: "gateReleased" as const, released, worker: act.worker };
        }),

      releaseSlow: (act) =>
        Effect.gen(function* () {
          const gate = app.slowGates.get(act.worker);
          if (gate === undefined) {
            return { kind: "gateReleased" as const, released: false, worker: act.worker };
          }

          const released = yield* Deferred.succeed(gate, undefined);
          yield* Effect.yieldNow;

          return { kind: "gateReleased" as const, released, worker: act.worker };
        }),

      restart: () =>
        Effect.gen(function* () {
          const restarted = yield* startSupervisorEffect(app);
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;

          return {
            generation: app.activeGeneration,
            kind: "restarted" as const,
            restarted,
          };
        }),

      setMode: (act) =>
        Effect.sync(() => {
          app.modes[act.worker] = act.mode;

          return {
            kind: "modeSet" as const,
            mode: act.mode,
            worker: act.worker,
          };
        }),
    }),
  );

const supervisorHost = host<SupervisorApp, Act, typeof ReplySchema.Type, Snap>({
  act: (app, action) => app.sched.run(runActionEffect(app, action), { label: action.op }),
  close: async (app) => {
    for (const gate of app.slowGates.values()) {
      Deferred.doneUnsafe(gate, Exit.void);
    }
    for (const gate of app.drainGates.values()) {
      Deferred.doneUnsafe(gate, Exit.void);
    }
    if (app.activeScope !== null) {
      app.sched.begin(undefined, false);
      await app.sched.run(Scope.close(app.activeScope, Exit.void), { label: "close" });
    }
    app.sched.teardown();
  },
  observe: (app) => ({
    activeByWorker: makeWorkerRecord((worker) => app.activeByWorker.get(worker) ?? 0),
    activeGeneration: app.activeGeneration,
    completedByWorker: makeWorkerRecord((worker) => app.completedByWorker.get(worker) ?? 0),
    defectsByWorker: makeWorkerRecord((worker) => app.defectsByWorker.get(worker) ?? 0),
    drainGatedWorkers: TARGET_WORKERS.filter((worker) => app.drainGates.has(worker)),
    healthByWorker: makeWorkerRecord((worker) => app.healthByWorker[worker]),
    maxConcurrentByWorker: makeWorkerRecord((worker) => app.maxConcurrentByWorker.get(worker) ?? 0),
    modes: makeWorkerRecord((worker) => app.modes[worker]),
    postShutdownTicks: [...app.postShutdownTicks],
    running: app.running,
    shutdownInProgress: app.shutdownInProgress,
    shutdownInitiatedGen: app.shutdownInitiatedGen,
    slowGatedWorkers: TARGET_WORKERS.filter((worker) => app.slowGates.has(worker)),
    spacingViolations: [...app.spacingViolations],
    startedByWorker: makeWorkerRecord((worker) => app.startedByWorker.get(worker) ?? 0),
    startedInCurrentGen: makeWorkerRecord((worker) => app.startedInCurrentGen.get(worker) ?? 0),
    stoppedTickCount: app.stoppedTickCount,
    totalLiveTicks: app.totalLiveTicks,
    typedErrorsByWorker: makeWorkerRecord((worker) => app.typedErrorsByWorker.get(worker) ?? 0),
    unexpectedMidFlightInterrupts: [...app.unexpectedMidFlightInterrupts],
    warningsByWorker: makeWorkerRecord((worker) => app.warningsByWorker.get(worker) ?? 0),
    zombieTickCount: app.zombieTickCount,
  }),
  open: async (context: HostCtx) => {
    const shared = await getSharedStaticRuntime();
    const sched = new EffectHostScheduler({
      autoAdvance: false,
      maxOpsBeforeYield: 16,
      runtime: { refuseAdjust: false },
      seed: context.seed,
    });

    const app: SupervisorApp = {
      activeByWorker: new Map(),
      activeGeneration: 0,
      activeScope: null,
      baseDeps: shared.baseDeps,
      baseStore: shared.baseStore,
      bug: context.bug,
      closeFiber: null,
      completedByWorker: new Map(),
      defectsByWorker: new Map(),
      drainGates: new Map(),
      healthByWorker: makeWorkerRecord(() => "idle"),
      interruptedByWorker: new Map(),
      idleLoopEnds: new Map(),
      maxConcurrentByWorker: new Map(),
      modes: makeWorkerRecord(() => "ok"),
      postShutdownTicks: [],
      running: false,
      sched,
      shutdownClosingGen: null,
      shutdownInProgress: false,
      shutdownInitiatedGen: null,
      slowGates: new Map(),
      spacingViolations: [],
      startedByWorker: new Map(),
      startedInCurrentGen: new Map(),
      stoppedTickCount: 0,
      totalLiveTicks: 0,
      typedErrorsByWorker: new Map(),
      unexpectedMidFlightInterrupts: [],
      warningsByWorker: new Map(),
      zombieTickCount: 0,
    };

    sched.begin(undefined, false);
    await sched.run(startSupervisorEffect(app), { label: "boot" });
    await sched.settle();

    return app;
  },
  round: (app, actions) =>
    Promise.all(
      actions.map((action, index) =>
        app.sched.run(runActionEffect(app, action), {
          label: `${action.op}#${String(index)}`,
        }),
      ),
    ),
  scheduler: (app) => app.sched,
});

export default test<Act, State, { readonly supervisor: typeof supervisorHost }>({
  act(world, action) {
    if (action.op === "setMode") {
      world.state.modeByWorker[action.worker] = action.mode;
    }

    world.hosts.supervisor.send(action);
  },
  bug: PLANTED_BUG,
  check(world) {
    const snap = world.snapshots.supervisor;

    for (const worker of ALL_WORKERS) {
      assert(
        snap.maxConcurrentByWorker[worker] <= loopsOf(worker),
        "single-flight-no-overlap",
        `Worker ${worker} overlapped execution (maxConcurrent=${String(snap.maxConcurrentByWorker[worker])})`,
      );

      assert(
        snap.warningsByWorker[worker] <= snap.defectsByWorker[worker],
        "no-spurious-warnings-on-clean-shutdown-or-healthy-ticks",
        `Worker ${worker} logged more warnings (${String(snap.warningsByWorker[worker])}) than defects (${String(snap.defectsByWorker[worker])})`,
      );

      if (
        snap.running &&
        !snap.shutdownInProgress &&
        snap.shutdownInitiatedGen !== snap.activeGeneration &&
        snap.activeByWorker[worker] === 0
      ) {
        expect(snap.warningsByWorker[worker], "defects-logged-while-running").toEqual(
          snap.defectsByWorker[worker],
        );
      }
    }

    expect(snap.spacingViolations.length, "spaced-interval-respected").toEqual(0);
    expect(snap.postShutdownTicks.length, "no-new-ticks-after-shutdown-initiated").toEqual(0);
    expect(
      snap.unexpectedMidFlightInterrupts.length,
      "defect-does-not-cancel-sibling-worker",
    ).toEqual(0);
    expect(snap.zombieTickCount, "no-zombie-ticks-from-prior-generation").toEqual(0);
    expect(snap.stoppedTickCount, "no-ticks-while-stopped").toEqual(0);

    for (const canary of CANARY_WORKERS) {
      expect(snap.warningsByWorker[canary], "healthy-canaries-zero-warnings").toEqual(0);
      expect(snap.defectsByWorker[canary], "healthy-canaries-zero-defects").toEqual(0);
      if (snap.activeGeneration >= 1 && snap.running && !snap.shutdownInProgress) {
        assert(
          snap.startedInCurrentGen[canary] >= 1,
          "healthy-canaries-active-in-generation",
          `Canary worker ${canary} failed to start in generation ${String(snap.activeGeneration)}`,
        );
      }
    }

    if (!snap.running && !snap.shutdownInProgress) {
      expect(snap.totalLiveTicks, "zero-active-workers-after-shutdown").toEqual(0);
      for (const worker of ALL_WORKERS) {
        expect(snap.activeByWorker[worker], "zero-per-worker-active-after-shutdown").toEqual(0);
      }
    }

    if (snap.shutdownInProgress && snap.drainGatedWorkers.length === 0) {
      assert(
        false,
        "shutdown-completes-after-drain-released",
        "Shutdown remained in progress even though no uninterruptible drain gates are held",
      );
    }

    if (snap.activeGeneration > 1 && snap.running && !snap.shutdownInProgress) {
      for (const worker of ALL_WORKERS) {
        assert(
          snap.startedInCurrentGen[worker] >= 1,
          "restarted-workers-rearm-and-tick",
          `Worker ${worker} did not re-arm after restart into generation ${String(snap.activeGeneration)}`,
        );
      }
    }

    for (const worker of TARGET_WORKERS) {
      if (
        world.state.hadDefectBeforeRecovery[worker] &&
        snap.modes[worker] === "ok" &&
        snap.activeByWorker[worker] === 0 &&
        snap.healthByWorker[worker] === "healthy"
      ) {
        assert(
          snap.completedByWorker[worker] >= 1,
          "worker-recovers-after-defect",
          `Worker ${worker} reported healthy without completing a tick after recovery`,
        );
      }
    }
  },
  choices(world): Choice<Act>[] {
    const snap = world.snapshots.supervisor;
    const list: Choice<Act>[] = [
      choice<Act>({ ms: 120, op: "advanceClock" }, 3),
      choice<Act>({ ms: 50, op: "advanceClock" }, 1),
    ];

    if (snap.running && !snap.shutdownInProgress) {
      list.push(choice<Act>({ op: "initiateShutdown" }, 2));
    }

    if (!snap.running && !snap.shutdownInProgress) {
      list.push(choice<Act>({ op: "restart" }, 3));
    }

    for (const worker of snap.slowGatedWorkers) {
      list.push(choice<Act>({ op: "releaseSlow", worker }, 3));
    }

    for (const worker of snap.drainGatedWorkers) {
      list.push(choice<Act>({ op: "releaseDrain", worker }, 3));
    }

    const modesToOffer: readonly WorkerMode[] = [
      "ok",
      "fail",
      "die",
      "interrupt",
      "slow",
      "draining",
    ];

    for (const worker of TARGET_WORKERS) {
      for (const mode of modesToOffer) {
        if (snap.modes[worker] !== mode) {
          const weight =
            mode === "draining" || mode === "die" || mode === "slow" || mode === "ok" ? 2 : 1;
          list.push(choice<Act>({ mode, op: "setMode", worker }, weight));
        }
      }
    }

    return list;
  },
  concurrency: 2,
  hosts: { supervisor: supervisorHost },
  id: "worker-supervisor-lifecycle-and-isolation",
  maxSteps: 18,
  reply(world, _sent, rawReply) {
    const maybeReply = Schema.decodeUnknownOption(ReplySchema)(rawReply);
    if (Option.isNone(maybeReply)) {
      return;
    }

    const reply = maybeReply.value;
    const snap = world.snapshots.supervisor;

    const updateRecoveryState = () => {
      for (const worker of TARGET_WORKERS) {
        if (snap.defectsByWorker[worker] > 0) {
          world.state.hadDefectBeforeRecovery[worker] = true;
        }
        if (
          world.state.hadDefectBeforeRecovery[worker] &&
          snap.healthByWorker[worker] === "healthy"
        ) {
          world.state.recoveredAfterDefectCount += 1;
        }
      }
    };

    Match.value(reply).pipe(
      Match.discriminatorsExhaustive("kind")({
        clockAdvanced: (outcome) => {
          if (
            outcome.beforeGen === outcome.afterGen &&
            !outcome.beforeRunning &&
            !outcome.beforeShutdownInProgress &&
            !outcome.afterRunning &&
            !outcome.afterShutdownInProgress
          ) {
            expect(outcome.afterTicks, "clock-advance-while-stopped-triggers-zero-ticks").toEqual(
              outcome.beforeTicks,
            );
          }
        },
        gateReleased: () => {
          updateRecoveryState();
        },
        modeSet: () => {
          updateRecoveryState();
        },
        restarted: (outcome) => {
          if (outcome.restarted) {
            assert(
              outcome.generation > world.state.lastObservedRestartGen,
              "restart-advances-generation",
              `Restart did not advance generation (${String(outcome.generation)} <= ${String(world.state.lastObservedRestartGen)})`,
            );
            world.state.lastObservedRestartGen = outcome.generation;
            world.state.restartCount += 1;
          }
        },
        shutdownInitiated: (outcome) => {
          if (outcome.initiated && outcome.drainPendingAtCall) {
            assert(
              outcome.shutdownInProgress,
              "active-drain-blocks-shutdown-completion",
              "Graceful shutdown completed while an uninterruptible worker drain gate was still held",
            );
          }
        },
      }),
    );
  },
  state: () => ({
    hadDefectBeforeRecovery: {
      erasure: false,
      "post-dispatch": false,
      "user-cleanup": false,
      "webhook-delivery": false,
    },
    lastObservedRestartGen: 1,
    modeByWorker: {
      erasure: "ok",
      "post-dispatch": "ok",
      "user-cleanup": "ok",
      "webhook-delivery": "ok",
    },
    recoveredAfterDefectCount: 0,
    restartCount: 0,
  }),
});
