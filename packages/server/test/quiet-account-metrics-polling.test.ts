import { describe, expect, it } from "@effect/vitest";
import {
  ConnectSocialAccount,
  CreatePost,
  CreateWorkspace,
  DisconnectSocialAccount,
  PauseSocialAccount,
  PealApi,
  ResumeSocialAccount,
  SchedulePost,
  SetXAnalyticsOptIn,
} from "@peal/domain";
import { PostId, PostTargetId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import type { SocialPlatform } from "@peal/shared/Platforms";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";
import { AdAdapterError, AdAdapterRegistry } from "../src/adapters/ads/AdAdapter.ts";
import type {
  NativePostMetricRow,
  SocialCredentials,
  SocialPlatformAdapter,
} from "../src/adapters/social/SocialAdapter.ts";
import { SocialAdapterError, SocialAdapterRegistry } from "../src/adapters/social/SocialAdapter.ts";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { PlatformStoreMemory } from "../src/db/PlatformStore.ts";
import { syncDomainCommandPayload } from "../src/http/DomainSync.ts";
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
import {
  runMetricsSyncAllWorkspacesOnce,
  syncWorkspaceMetricsOnce,
} from "../src/workers/MetricsSyncWorker.ts";
import { PublishDispatcherLive, runPostDispatchOnce } from "../src/workers/PostDispatchWorker.ts";
import { makePealWorkersLive, workerCyclesTotal } from "../src/workers/WorkerSupervisor.ts";

const MINUTE_MS = 60 * 1000;
const THIRTY_MIN_MS = 30 * MINUTE_MS;
const HOUR_MS = 60 * MINUTE_MS;
const BASE_MS = Date.UTC(2026, 11, 25, 0, 0, 0);

const makePost = (
  platform: SocialPlatform,
  externalPostId: string,
  publishedAtMs: number,
): NativePostMetricRow => ({
  avgWatchTimeMs: null,
  clicks: 1,
  comments: 0,
  completionRate: null,
  externalPostId,
  impressions: 10,
  likes: 2,
  permalink: `https://example.test/${platform}/${externalPostId}`,
  platform,
  publishedAtIso: DateTime.formatIso(DateTime.makeUnsafe(publishedAtMs)),
  reach: 10,
  saves: 0,
  shares: 0,
  source: "native",
  views: 12,
  watchTimeMs: null,
});

type FetchHandler = (input: {
  readonly credentials: SocialCredentials;
  readonly platform: SocialPlatform;
}) => Effect.Effect<readonly NativePostMetricRow[], SocialAdapterError>;

const makeHarness = (options: {
  readonly fetchNativePosts: FetchHandler;
  readonly useLiveDispatcher?: boolean;
}) =>
  Effect.gen(function* () {
    const clock = yield* Clock.Clock;
    yield* TestClock.setTime(BASE_MS);

    const runtime = makePealRuntimeInMemory({ manual: true });
    const payments = makePaymentProviderMemory();
    const memoryDispatcher = makePublishDispatcherMemory();
    const adExec = makeAdExecutorMemory();
    const publishedCount = { value: 0 };

    const socialRegistryLayer = Layer.succeed(SocialAdapterRegistry, {
      all: [],
      get: (platform): SocialPlatformAdapter => ({
        fetchNativePosts: (credentials) => options.fetchNativePosts({ credentials, platform }),
        platform,
        publish: () =>
          Effect.sync(() => {
            publishedCount.value += 1;

            return {
              externalPostId: `pub_${String(publishedCount.value)}`,
              liveVerified: true,
              mode: "direct" as const,
              permalink: `https://example.test/${platform}/pub_${String(publishedCount.value)}`,
              platform,
              threadIds: [`pub_${String(publishedCount.value)}`],
              warnings: [],
            };
          }),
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
      OperationalStoreMemory,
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
    const dispatcherLayer =
      options.useLiveDispatcher === true ? PublishDispatcherLive : memoryDispatcher.layer;
    const externals = Layer.mergeAll(
      SessionLive,
      ErasureCascadeLive,
      ReconnectAlertsLive,
      payments.layer,
      dispatcherLayer,
      adExec.layer,
    ).pipe(Layer.provide(infraWithVault));
    const fullLayer = Layer.mergeAll(
      infraWithVault,
      externals,
      runtime.layer.pipe(Layer.provide(externals)),
    );

    const built = yield* Layer.build(fullLayer);
    const sharedLayer = Layer.succeedContext(built);

    const workspaceId = WorkspaceId.make("ws_quiet_poll");
    const ownerId = UserId.make("usr_quiet_poll");

    const { auth, opStore, peal, vault } = yield* Effect.gen(function* () {
      return {
        auth: yield* AuthService,
        opStore: yield* OperationalStore,
        peal: yield* PealApi.Client,
        vault: yield* TokenVault,
      };
    }).pipe(Effect.provide(sharedLayer));

    yield* opStore.upsertMembership({
      email: "owner@quiet-poll.example",
      mfaEnabled: true,
      name: "Quiet Poll Owner",
      role: "owner",
      userId: ownerId,
      workspaceId,
    });
    yield* auth.registerSession({
      secondFactor: true,
      token: "tok_person",
      userId: ownerId,
    });
    yield* auth.registerSession({
      role: "owner",
      secondFactor: true,
      token: "tok_owner",
      userId: ownerId,
      workspaceId,
    });

    const personHeaders = Headers.fromInput({ authorization: "Bearer tok_person" });
    const ownerHeaders = Headers.fromInput({ authorization: "Bearer tok_owner" });

    yield* peal.CreateWorkspace(
      new CreateWorkspace({
        name: "Quiet Poll Workspace",
        ownerId,
        slug: "quiet-poll",
        timeZone: TimeZone.make("UTC"),
        workspaceId,
      }),
      { headers: personHeaders },
    );
    yield* runtime.control.drain;

    return {
      auth,
      drain: runtime.control.drain,
      opStore,
      ownerHeaders,
      peal,
      publishedCount,
      sharedLayer,
      vault,
      workspaceId,
    };
  });

const connectSocial = (input: {
  readonly accountId: string;
  readonly ownerHeaders: Headers.Headers;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly platform: SocialPlatform;
  readonly vault: TokenVault["Service"];
  readonly workspaceId: WorkspaceId;
  readonly xAnalyticsOptIn?: boolean;
}) =>
  Effect.gen(function* () {
    const socialAccountId = SocialAccountId.make(input.accountId);
    yield* input.peal.ConnectSocialAccount(
      new ConnectSocialAccount({
        displayName: `Account ${input.accountId}`,
        externalAccountId: `UC_${input.accountId}`,
        handle: `@${input.accountId}`,
        loginKind: null,
        platform: input.platform,
        socialAccountId,
        tokenExpiresAt: null,
        vaultRef: `vault/${input.accountId}`,
        workspaceId: input.workspaceId,
      }),
      { headers: input.ownerHeaders },
    );
    if (input.xAnalyticsOptIn === true) {
      yield* input.peal.SetXAnalyticsOptIn(
        new SetXAnalyticsOptIn({
          enabled: true,
          socialAccountId,
          workspaceId: input.workspaceId,
        }),
        { headers: input.ownerHeaders },
      );
    }
    yield* input.vault.storeSocialCredential({
      accountRefId: input.accountId,
      credentials: {
        accessToken: Redacted.make(`tok_${input.accountId}`),
        externalAccountId: `UC_${input.accountId}`,
        handle: `@${input.accountId}`,
      },
      expiresAtMs: null,
      platform: input.platform,
      refreshToken: null,
      scopes: "read write",
      workspaceId: input.workspaceId,
      xAnalyticsOptIn: input.xAnalyticsOptIn ?? false,
    });

    return socialAccountId;
  });

const METRICS_SYNC_WORKERS = [
  "metrics-sync",
  "metrics-sync-ads",
  "metrics-sync-independent",
] as const;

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

const startMetricsSupervisor = <A>(sharedLayer: Layer.Layer<A>) =>
  Effect.gen(function* () {
    const metricRegistry: Metric.MetricRegistry = new Map();
    yield* Layer.build(
      makePealWorkersLive({
        accountBillingInterval: "100 hours",
        accountLimitsInterval: "100 hours",
        erasureInterval: "100 hours",
        liveVerificationInterval: "100 hours",
        mediaDeletionInterval: "100 hours",
        metricsSyncInterval: "30 minutes",
        overduePostsInterval: "100 hours",
        postDispatchInterval: "100 hours",
        scheduledJobPruneInterval: "100 hours",
        tokenHealthInterval: "100 hours",
        webhookDeliveryInterval: "100 hours",
        withdrawalEmailInterval: "100 hours",
      }).pipe(Layer.provide(sharedLayer)),
    ).pipe(Effect.provideService(Metric.MetricRegistry, metricRegistry));

    const cycleCount = (worker: (typeof METRICS_SYNC_WORKERS)[number] | "post-dispatch") =>
      Metric.value(Metric.withAttributes(workerCyclesTotal, { worker })).pipe(
        Effect.provideService(Metric.MetricRegistry, metricRegistry),
        Effect.map((state) => state.count),
      );

    let completedCycles = 0;

    // Wait until every 30-minute metrics-sync loop has completed `targetCycle` AND parked on
    // its next TestClock sleep so neither assertions nor TestClock.adjust can race an in-flight sweep.
    const awaitCycleComplete = (targetCycle: number) =>
      waitUntil(
        `metrics-sync cycle ${String(targetCycle)} to complete and schedule next sleep`,
        Effect.gen(function* () {
          const counts = yield* Effect.all(
            METRICS_SYNC_WORKERS.map((worker) => cycleCount(worker)),
            { concurrency: 1 },
          );
          if (counts.some((count) => count < targetCycle)) {
            return false;
          }

          const state = yield* TestClock.testClockWith((tc) => Effect.sync(() => tc.stateUnsafe()));
          const nextDeadline = state.timestamp + THIRTY_MIN_MS;
          const scheduledNext = state.sleeps.filter(
            ([deadline]) => deadline === nextDeadline,
          ).length;

          return scheduledNext >= METRICS_SYNC_WORKERS.length;
        }),
      );

    completedCycles = 1;
    yield* awaitCycleComplete(completedCycles);
    yield* waitUntil(
      "initial post-dispatch cycle to settle before advancing TestClock",
      Effect.map(cycleCount("post-dispatch"), (count) => count >= 1),
    );

    return {
      advanceTick: Effect.gen(function* () {
        yield* TestClock.adjust(THIRTY_MIN_MS);
        completedCycles += 1;
        yield* awaitCycleComplete(completedCycles);
      }),
      advanceTickWithoutWaiting: TestClock.adjust(THIRTY_MIN_MS),
      awaitCurrentCycle: Effect.suspend(() => {
        completedCycles += 1;

        return awaitCycleComplete(completedCycles);
      }),
    };
  });

describe("quiet social account metrics polling", () => {
  it.effect(
    "sweeps quiet accounts 12 times/day and active accounts 48 times/day over 24 hours",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fetchCounts = new Map<string, number>();
          const harness = yield* makeHarness({
            fetchNativePosts: ({ credentials, platform }) =>
              Effect.sync(() => {
                fetchCounts.set(
                  credentials.externalAccountId,
                  (fetchCounts.get(credentials.externalAccountId) ?? 0) + 1,
                );
                if (credentials.externalAccountId === "UC_soc_active") {
                  // Return an older post before the recent post so newestPostAt picks the max.
                  return [
                    makePost(platform, "older_vid", BASE_MS - 48 * HOUR_MS),
                    makePost(platform, "recent_vid", BASE_MS),
                  ];
                }

                return [makePost(platform, "old_vid", BASE_MS - 48 * HOUR_MS)];
              }),
          });

          yield* connectSocial({
            accountId: "soc_quiet",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            platform: "youtube",
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* connectSocial({
            accountId: "soc_active",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            platform: "youtube",
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* harness.drain;

          const supervisor = yield* startMetricsSupervisor(harness.sharedLayer);

          for (let tick = 1; tick < 48; tick += 1) {
            yield* supervisor.advanceTick;
          }

          expect(fetchCounts.get("UC_soc_quiet")).toBe(12);
          expect(fetchCounts.get("UC_soc_active")).toBe(48);

          // At t=24h00m (exact 24h age), soc_active becomes quiet: polled at t=24h (lastSyncedAt=23h30m? no,
          // at t=24h nowMs - BASE_MS === 24h so not < 24h and nowMs - 23h30m < 2h -> skipped).
          yield* supervisor.advanceTick;
          expect(fetchCounts.get("UC_soc_active")).toBe(48);

          // Direct manual call still sweeps the quiet account immediately.
          const beforeDirect = fetchCounts.get("UC_soc_quiet") ?? 0;
          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );
          expect(fetchCounts.get("UC_soc_quiet")).toBe(beforeDirect + 1);
        }),
      ),
    30_000,
  );

  it.effect(
    "anchors lastSyncedAt to sweep start time rather than fetch completion time",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fetchTimes: number[] = [];
          const firstFetchEntered = yield* Deferred.make<void>();
          const slowGate = yield* Deferred.make<void>();
          let holdFirstFetch = true;

          const harness = yield* makeHarness({
            fetchNativePosts: ({ platform }) =>
              Effect.gen(function* () {
                const startedAt = yield* Clock.currentTimeMillis;
                fetchTimes.push(startedAt - BASE_MS);
                if (holdFirstFetch) {
                  holdFirstFetch = false;
                  yield* Deferred.succeed(firstFetchEntered, undefined);
                  yield* Deferred.await(slowGate);
                }

                return [makePost(platform, "old_post", BASE_MS - 48 * HOUR_MS)];
              }),
          });

          yield* connectSocial({
            accountId: "soc_inflight",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            platform: "youtube",
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* harness.drain;

          // Start the first scheduled sweep at t=0 and hold its fetch for 1 minute (under the 2m timeout).
          const firstSweep = yield* Effect.forkDetach(
            runMetricsSyncAllWorkspacesOnce(["platforms"], { respectPollingCadence: true }).pipe(
              Effect.provide(harness.sharedLayer),
            ),
          );
          yield* Deferred.await(firstFetchEntered);
          expect(fetchTimes).toEqual([0]);

          yield* TestClock.adjust(MINUTE_MS);
          yield* Deferred.succeed(slowGate, undefined);
          yield* Fiber.join(firstSweep);

          // At t=1h59m (119m after start), still not due.
          yield* TestClock.adjust(2 * HOUR_MS - 2 * MINUTE_MS);
          yield* runMetricsSyncAllWorkspacesOnce(["platforms"], {
            respectPollingCadence: true,
          }).pipe(Effect.provide(harness.sharedLayer));
          expect(fetchTimes).toEqual([0]);

          // At t=2h00m (120m after start, only 119m after completion), due because lastSyncedAt = start time.
          yield* TestClock.adjust(MINUTE_MS);
          yield* runMetricsSyncAllWorkspacesOnce(["platforms"], {
            respectPollingCadence: true,
          }).pipe(Effect.provide(harness.sharedLayer));
          expect(fetchTimes).toEqual([0, 2 * HOUR_MS]);
        }),
      ),
    30_000,
  );

  it.effect(
    "keeps polling on the next 30m sweep when Peal publishes while a fetch is in flight, then cools down after 24h",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const secondFetchEntered = yield* Deferred.make<void>();
          const publishRaceGate = yield* Deferred.make<void>();
          let calls = 0;
          const raceHarness = yield* makeHarness({
            fetchNativePosts: ({ platform }) =>
              Effect.gen(function* () {
                calls += 1;
                if (calls === 2) {
                  yield* Deferred.succeed(secondFetchEntered, undefined);
                  yield* Deferred.await(publishRaceGate);
                }

                return [makePost(platform, "old_post", BASE_MS - 48 * HOUR_MS)];
              }),
            useLiveDispatcher: true,
          });
          const raceAccountId = yield* connectSocial({
            accountId: "soc_race",
            ownerHeaders: raceHarness.ownerHeaders,
            peal: raceHarness.peal,
            platform: "linkedin",
            vault: raceHarness.vault,
            workspaceId: raceHarness.workspaceId,
          });
          const postId = PostId.make("post_race_1");
          yield* raceHarness.peal.CreatePost(
            new CreatePost({
              idempotencyKey: "ik_post_race_1",
              parts: [{ mediaIds: [], text: "Fresh update" }],
              postId,
              targets: [
                {
                  options: { platform: "linkedin" },
                  platform: "linkedin",
                  socialAccountId: raceAccountId,
                  targetId: PostTargetId.make("tgt_race_1"),
                },
              ],
              workspaceId: raceHarness.workspaceId,
            }),
            { headers: raceHarness.ownerHeaders },
          );
          yield* raceHarness.peal.SchedulePost(
            new SchedulePost({
              postId,
              scheduledAt: DateTime.makeUnsafe(BASE_MS + 2 * HOUR_MS),
              timeZone: TimeZone.make("UTC"),
              workspaceId: raceHarness.workspaceId,
            }),
            { headers: raceHarness.ownerHeaders },
          );
          yield* raceHarness.drain;

          const supervisor = yield* startMetricsSupervisor(raceHarness.sharedLayer);
          expect(calls).toBe(1);

          // Advance through quiet skips at t=30m, 1h, 1h30m, then trigger sweep 2 at t=2h which holds on publishRaceGate.
          for (let index = 0; index < 3; index += 1) {
            yield* supervisor.advanceTick;
          }
          yield* supervisor.advanceTickWithoutWaiting;
          yield* Deferred.await(secondFetchEntered);
          expect(calls).toBe(2);

          // Publish a post while sweep 2's fetch is still in flight (at t=2h).
          // The supervisor's own post-dispatch loop can wake on TestClock and claim the job first,
          // so wait for the publish to finish before checking the count.
          yield* runPostDispatchOnce().pipe(Effect.provide(raceHarness.sharedLayer));
          yield* waitUntil(
            "post published",
            Effect.sync(() => raceHarness.publishedCount.value === 1),
          );
          expect(raceHarness.publishedCount.value).toBe(1);

          // Now sweep 2 finishes returning only the old post.
          yield* Deferred.succeed(publishRaceGate, undefined);
          yield* supervisor.awaitCurrentCycle;

          // Next 30m sweep at t=2h30m must still run instead of waiting 2h.
          yield* supervisor.advanceTick;
          expect(calls).toBe(3);

          // Advance 23h30m more to t=26h (exact 24h since publish at t=2h):
          // ticks at 3h..25h30m all run (46 ticks -> calls = 49), then t=26h is quiet and skips.
          for (let index = 0; index < 46; index += 1) {
            yield* supervisor.advanceTick;
          }
          expect(calls).toBe(49);

          yield* supervisor.advanceTick;
          expect(calls).toBe(49);
        }),
      ),
    30_000,
  );

  it.effect(
    "retries at the next 30m sweep when a fetch fails",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let attempts = 0;
          const harness = yield* makeHarness({
            fetchNativePosts: ({ platform }) =>
              Effect.gen(function* () {
                attempts += 1;
                if (attempts === 1 || attempts === 3) {
                  return yield* new SocialAdapterError({
                    kind: "rate_limited",
                    platform,
                    reason: "temporary limit",
                  });
                }

                return [makePost(platform, "old_vid", BASE_MS - 48 * HOUR_MS)];
              }),
          });

          yield* connectSocial({
            accountId: "soc_retry",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            platform: "youtube",
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* harness.drain;

          const supervisor = yield* startMetricsSupervisor(harness.sharedLayer);
          // t=0: attempt 1 fails
          expect(attempts).toBe(1);

          // t=30m: retries immediately -> attempt 2 succeeds
          yield* supervisor.advanceTick;
          expect(attempts).toBe(2);

          // t=1h, 1h30m, 2h: quiet interval skipped until t=2h30m
          yield* supervisor.advanceTick;
          yield* supervisor.advanceTick;
          yield* supervisor.advanceTick;
          expect(attempts).toBe(2);

          // t=2h30m: attempt 3 fails
          yield* supervisor.advanceTick;
          expect(attempts).toBe(3);

          // t=3h: retries at the next 30m sweep -> attempt 4 succeeds
          yield* supervisor.advanceTick;
          expect(attempts).toBe(4);
        }),
      ),
    30_000,
  );

  it.effect(
    "sweeps immediately on a fresh runtime",
    () =>
      Effect.gen(function* () {
        const makeRun = (counts: { value: number }) =>
          Effect.scoped(
            Effect.gen(function* () {
              const harness = yield* makeHarness({
                fetchNativePosts: ({ platform }) =>
                  Effect.sync(() => {
                    counts.value += 1;

                    return [makePost(platform, "old_vid", BASE_MS - 48 * HOUR_MS)];
                  }),
              });

              yield* connectSocial({
                accountId: "soc_restart",
                ownerHeaders: harness.ownerHeaders,
                peal: harness.peal,
                platform: "youtube",
                vault: harness.vault,
                workspaceId: harness.workspaceId,
              });
              yield* harness.drain;

              yield* startMetricsSupervisor(harness.sharedLayer);
            }),
          );

        const firstRuntimeCalls = { value: 0 };
        const secondRuntimeCalls = { value: 0 };
        yield* makeRun(firstRuntimeCalls);
        yield* makeRun(secondRuntimeCalls);

        expect(firstRuntimeCalls.value).toBe(1);
        expect(secondRuntimeCalls.value).toBe(1);
      }),
    30_000,
  );

  it.effect(
    "drops polling state when an account is paused, opted out of X analytics, or disconnected",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const calls = new Map<string, number>();
          const harness = yield* makeHarness({
            fetchNativePosts: ({ credentials, platform }) =>
              Effect.sync(() => {
                calls.set(
                  credentials.externalAccountId,
                  (calls.get(credentials.externalAccountId) ?? 0) + 1,
                );

                return [makePost(platform, "old_post", BASE_MS - 48 * HOUR_MS)];
              }),
          });

          const pausedId = yield* connectSocial({
            accountId: "soc_pause",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            platform: "youtube",
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          const xId = yield* connectSocial({
            accountId: "soc_x_opt",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            platform: "x",
            vault: harness.vault,
            workspaceId: harness.workspaceId,
            xAnalyticsOptIn: true,
          });
          const discId = yield* connectSocial({
            accountId: "soc_disc",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            platform: "youtube",
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          const steadyId = yield* connectSocial({
            accountId: "soc_steady",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            platform: "youtube",
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* harness.drain;

          const supervisor = yield* startMetricsSupervisor(harness.sharedLayer);
          expect(calls.get("UC_soc_pause")).toBe(1);
          expect(calls.get("UC_soc_x_opt")).toBe(1);
          expect(calls.get("UC_soc_disc")).toBe(1);
          expect(calls.get("UC_soc_steady")).toBe(1);

          // Pause, opt out of X analytics, and disconnect before the next sweep.
          yield* harness.opStore.setTokenPaused({
            workspaceId: harness.workspaceId,
            accountRefId: pausedId,
            paused: true,
          });
          yield* harness.peal.SetXAnalyticsOptIn(
            new SetXAnalyticsOptIn({
              enabled: false,
              socialAccountId: xId,
              workspaceId: harness.workspaceId,
            }),
            { headers: harness.ownerHeaders },
          );
          yield* harness.peal.DisconnectSocialAccount(
            new DisconnectSocialAccount({
              socialAccountId: discId,
              workspaceId: harness.workspaceId,
            }),
            { headers: harness.ownerHeaders },
          );
          yield* harness.drain;
          yield* harness.vault.deleteCredential(harness.workspaceId, discId);

          // t=30m sweep observes paused/opted-out/disconnected and drops their entries.
          yield* supervisor.advanceTick;
          expect(calls.get("UC_soc_pause")).toBe(1);
          expect(calls.get("UC_soc_x_opt")).toBe(1);
          expect(calls.get("UC_soc_disc")).toBe(1);
          expect(calls.get("UC_soc_steady")).toBe(1);

          // Resume, opt back in, and reconnect with the same IDs.
          yield* harness.opStore.setTokenPaused({
            workspaceId: harness.workspaceId,
            accountRefId: pausedId,
            paused: false,
          });
          yield* harness.peal.SetXAnalyticsOptIn(
            new SetXAnalyticsOptIn({
              enabled: true,
              socialAccountId: xId,
              workspaceId: harness.workspaceId,
            }),
            { headers: harness.ownerHeaders },
          );
          yield* connectSocial({
            accountId: "soc_disc",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            platform: "youtube",
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* harness.drain;

          // t=1h sweep must poll all three immediately, while soc_steady stays on its 2h cadence.
          yield* supervisor.advanceTick;
          expect(calls.get("UC_soc_pause")).toBe(2);
          expect(calls.get("UC_soc_x_opt")).toBe(2);
          expect(calls.get("UC_soc_disc")).toBe(2);
          expect(calls.get("UC_soc_steady")).toBe(1);

          // Now verify DomainSync clears polling state even without an intervening sweep:
          // pause + resume via DomainSync before the next 30m tick.
          const systemHeaders = yield* harness.auth.internalSystemHeaders("account-limits-worker");
          const pauseReceipt = yield* harness.peal.PauseSocialAccount(
            new PauseSocialAccount({
              socialAccountId: steadyId,
              workspaceId: harness.workspaceId,
            }),
            { headers: systemHeaders },
          );
          const resumeReceipt = yield* harness.peal.ResumeSocialAccount(
            new ResumeSocialAccount({
              socialAccountId: steadyId,
              workspaceId: harness.workspaceId,
            }),
            { headers: harness.ownerHeaders },
          );
          yield* harness.drain;
          yield* syncDomainCommandPayload({
            commandName: "ResumeSocialAccount",
            payload: {
              socialAccountId: steadyId,
              workspaceId: harness.workspaceId,
            },
            version: Math.max(pauseReceipt.version, resumeReceipt.version),
          }).pipe(Effect.provide(harness.sharedLayer));

          // t=1h30m sweep polls steadyId immediately because DomainSync cleared its entry.
          yield* supervisor.advanceTick;
          expect(calls.get("UC_soc_steady")).toBe(2);
        }),
      ),
    30_000,
  );
});
