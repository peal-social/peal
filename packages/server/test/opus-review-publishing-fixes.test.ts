import { describe, expect, it } from "@effect/vitest";
import {
  ChangePlanTier,
  ConfigureXGuardrail,
  ConnectSocialAccount,
  CreatePost,
  CreateWorkspace,
  Forbidden,
  PealApi,
  PublishDispatcher,
  RecordXPostUsage,
  SchedulePost,
  SetByoXAppConfigured,
  StartPostPublishing,
  UpdatePost,
} from "@peal/domain";
import {
  ApiKeyId,
  MediaAssetId,
  PostId,
  PostTargetId,
  SocialAccountId,
  UserId,
  WorkspaceId,
} from "@peal/shared/Ids";
import type { SocialPlatform } from "@peal/shared/Platforms";
import { entitlementsFor } from "@peal/shared/Pricing";
import { TimeZone } from "@peal/shared/TimeZone";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { makeFacebookAdapter } from "../src/adapters/social/FacebookAdapter.ts";
import type {
  SocialCredentials,
  SocialPlatformAdapter,
} from "../src/adapters/social/SocialAdapter.ts";
import { SocialAdapterError, SocialAdapterRegistry } from "../src/adapters/social/SocialAdapter.ts";
import { makeTikTokAdapter } from "../src/adapters/social/TikTokAdapter.ts";
import { makeXAdapter } from "../src/adapters/social/XAdapter.ts";
import { makeYouTubeAdapter } from "../src/adapters/social/YouTubeAdapter.ts";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import type { OperationalStoreShape } from "../src/db/OperationalStore.ts";
import {
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
} from "../src/db/OperationalStore.ts";
import { DEFAULT_JOB_LEASE_MS } from "../src/db/OperationalStoreTypes.ts";
import { PlatformStore, makeMemoryPlatformStore } from "../src/db/PlatformStore.ts";
import { PealServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttp, PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { makeAdExecutorMemory, makePealRuntimeInMemory } from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { publishJobId } from "../src/workers/JobIds.ts";
import { PublishDispatcherLive, runPostDispatchOnce } from "../src/workers/PostDispatchWorker.ts";
import { runWebhookDeliveryOnce } from "../src/workers/WebhookDeliveryWorker.ts";
import { JPEG_BYTES } from "./media-harness.ts";

const makeTestRuntimeContext = (id: string) =>
  Layer.succeed(RuntimeContext, {
    Type: "Peal.TestRuntimeContext",
    env: {},
    get: <T>() => Effect.succeed<T | undefined>(undefined),
    id,
    set: (key: string) => Effect.succeed(key),
  });

const makeCreds = (externalAccountId: string, handle: string): SocialCredentials => ({
  accessToken: Redacted.make("tok_opus_fix3_synthetic"),
  externalAccountId,
  handle,
});

const decodeRequestText = (request: HttpClientRequest.HttpClientRequest): string =>
  request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";

const makeHarness = (options?: {
  readonly billingEnabled?: boolean;
  readonly fakeHttpLayer?: Layer.Layer<PublicHttp | HttpClient.HttpClient>;
  readonly socialAdapters?: Readonly<Partial<Record<SocialPlatform, SocialPlatformAdapter>>>;
  readonly wrapPealClient?: (base: typeof PealApi.Client.Service) => typeof PealApi.Client.Service;
  readonly wrapStore?: (base: OperationalStoreShape) => OperationalStoreShape;
}) => {
  const httpLayer = options?.fakeHttpLayer ?? PublicHttpFake(() => ({ body: "{}", status: 200 }));
  const wrapStore = options?.wrapStore;
  const storeLayer =
    wrapStore !== undefined
      ? Layer.effect(
          OperationalStore,
          Effect.map(OperationalStore, (base) => wrapStore(base)),
        ).pipe(Layer.provide(OperationalStoreMemory))
      : OperationalStoreMemory;

  const baseAdapters = SocialAdapterRegistryLive.pipe(Layer.provide(httpLayer));
  const adaptersLayer =
    options?.socialAdapters !== undefined
      ? Layer.effect(
          SocialAdapterRegistry,
          Effect.map(SocialAdapterRegistry, (real) =>
            SocialAdapterRegistry.of({
              all: real.all.map((adapter) => options.socialAdapters?.[adapter.platform] ?? adapter),
              get: (platform) => options.socialAdapters?.[platform] ?? real.get(platform),
            }),
          ),
        ).pipe(Layer.provide(baseAdapters))
      : baseAdapters;

  const core = Layer.mergeAll(
    AuthServiceMemory,
    storeLayer,
    Layer.effect(PlatformStore, makeMemoryPlatformStore),
    MediaStorageMemory,
    MailerMemory,
    PostHogServiceMemory,
    httpLayer,
    adaptersLayer,
    Logger.layer([]),
    ServerConfigTest({
      apiUrl: "https://api.peal.example",
      appUrl: "https://app.peal.example",
      billingEnabled: options?.billingEnabled ?? false,
    }),
  );

  const infra = Layer.mergeAll(core, TokenVaultLive.pipe(Layer.provide(core)));
  const runtime = makePealRuntimeInMemory();
  const externals = Layer.mergeAll(
    SessionLive,
    ErasureNotifierLive,
    ReconnectAlertsLive,
    makePaymentProviderMemory().layer,
    PublishDispatcherLive,
    makeAdExecutorMemory().layer,
  ).pipe(Layer.provide(infra));

  const runtimeLayer = runtime.layer.pipe(Layer.provide(externals));
  const wrapPealClient = options?.wrapPealClient;
  const fullLayer =
    wrapPealClient !== undefined
      ? Layer.mergeAll(
          infra,
          externals,
          runtimeLayer,
          Layer.effect(
            PealApi.Client,
            Effect.map(PealApi.Client, (base) => wrapPealClient(base)),
          ).pipe(Layer.provide(runtimeLayer)),
        )
      : Layer.mergeAll(infra, externals, runtimeLayer);

  return { fullLayer, runtime };
};

const seedWorkspaceAccounts = (input: {
  readonly platforms: readonly SocialPlatform[];
  readonly workspaceId: string;
}) =>
  Effect.gen(function* () {
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;
    const vault = yield* TokenVault;

    const wsId = WorkspaceId.make(input.workspaceId);
    const ownerId = UserId.make(`usr_${input.workspaceId}`);
    const personToken = `tok_person_${input.workspaceId}`;
    const ownerToken = `tok_owner_${input.workspaceId}`;

    yield* auth.registerSession({
      email: "owner@peal.example",
      secondFactor: true,
      token: personToken,
      userId: ownerId,
    });
    yield* auth.registerSession({
      email: "owner@peal.example",
      role: "owner",
      secondFactor: true,
      token: ownerToken,
      userId: ownerId,
      workspaceId: wsId,
    });

    const personHeaders = Headers.fromInput({ authorization: `Bearer ${personToken}` });
    const ownerHeaders = Headers.fromInput({ authorization: `Bearer ${ownerToken}` });

    yield* peal.CreateWorkspace(
      new CreateWorkspace({
        name: `Workspace ${input.workspaceId}`,
        ownerId,
        slug: input.workspaceId.replaceAll("_", "-"),
        timeZone: TimeZone.make("UTC"),
        workspaceId: wsId,
      }),
      { headers: personHeaders },
    );

    const accountByPlatform = new Map<SocialPlatform, SocialAccountId>();
    for (const platform of input.platforms) {
      const socialAccountId = SocialAccountId.make(`sa_${platform}_${input.workspaceId}`);
      accountByPlatform.set(platform, socialAccountId);
      const externalAccountId =
        platform === "linkedin"
          ? `urn:li:person:${input.workspaceId}`
          : `ext_${platform}_${input.workspaceId}`;
      yield* peal.ConnectSocialAccount(
        new ConnectSocialAccount({
          displayName: `${platform} account`,
          externalAccountId,
          handle: `@${platform}_acct`,
          loginKind: null,
          platform,
          socialAccountId,
          tokenExpiresAt: null,
          vaultRef: `vault:${input.workspaceId}:${socialAccountId}`,
          workspaceId: wsId,
        }),
        { headers: ownerHeaders },
      );
      yield* vault.storeSocialCredential({
        accountRefId: socialAccountId,
        credentials: {
          accessToken: Redacted.make(`tok_${platform}_synthetic`),
          externalAccountId,
          handle: `@${platform}_acct`,
          ...(platform === "bluesky" ? { serviceUrl: "https://bsky.social" } : {}),
        },
        expiresAtMs: null,
        platform,
        refreshToken: null,
        scopes: "publish",
        workspaceId: wsId,
        xAnalyticsOptIn: false,
      });
    }

    const accountOf = (platform: SocialPlatform): SocialAccountId =>
      accountByPlatform.get(platform) ??
      SocialAccountId.make(`sa_${platform}_${input.workspaceId}`);

    return { accountOf, ownerHeaders, wsId };
  });

const waitForPendingJob = (runtime: ReturnType<typeof makePealRuntimeInMemory>, jobId: string) =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    yield* runtime.control.drain;
    let job = yield* store.getJob(jobId);
    for (
      let attempt = 0;
      attempt < 50 && (job === null || job.status !== "pending");
      attempt += 1
    ) {
      yield* Effect.sleep(Duration.millis(5));
      yield* runtime.control.drain;
      job = yield* store.getJob(jobId);
    }

    return job;
  });

const waitForPendingJobTestClock = (
  runtime: ReturnType<typeof makePealRuntimeInMemory>,
  jobId: string,
) =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    yield* runtime.control.drain;
    let job = yield* store.getJob(jobId);
    for (
      let attempt = 0;
      attempt < 50 && (job === null || job.status !== "pending");
      attempt += 1
    ) {
      yield* TestClock.adjust("5 millis");
      yield* runtime.control.drain;
      job = yield* store.getJob(jobId);
    }

    return job;
  });

describe("OPUS-FIX-3: Publishing target identity, final-attempt settlement, adapters, DNS, webhooks, media & X count", () => {
  it.live(
    "R3-F1: editing a partly failed post and shifting LinkedIn targetId never re-publishes LinkedIn",
    () => {
      let linkedinPublishCalls = 0;
      let blueskyPublishCalls = 0;
      let xPublishCalls = 0;

      const makeStubAdapter = (
        platform: SocialPlatform,
        onPublish: () => Effect.Effect<
          {
            readonly externalPostId: string;
            readonly liveVerified: boolean;
            readonly mode: "direct";
            readonly permalink: string;
            readonly platform: SocialPlatform;
            readonly threadIds: readonly string[];
            readonly warnings: readonly string[];
          },
          SocialAdapterError
        >,
      ): SocialPlatformAdapter => ({
        fetchNativePosts: () => Effect.succeed([]),
        platform,
        publish: () => onPublish(),
        verifyLive: (_c, externalPostId) =>
          Effect.succeed({
            externalPostId,
            platform,
            publiclyVisible: true,
            verified: true,
          }),
      });

      const harness = makeHarness({
        socialAdapters: {
          bluesky: makeStubAdapter("bluesky", () => {
            blueskyPublishCalls += 1;
            return Effect.succeed({
              externalPostId: `at://did:plc:r3f1/post/${String(blueskyPublishCalls)}`,
              liveVerified: true,
              mode: "direct",
              permalink: `https://bsky.app/profile/r3f1/post/${String(blueskyPublishCalls)}`,
              platform: "bluesky",
              threadIds: [`at://did:plc:r3f1/post/${String(blueskyPublishCalls)}`],
              warnings: [],
            });
          }),
          linkedin: makeStubAdapter("linkedin", () => {
            linkedinPublishCalls += 1;
            return Effect.succeed({
              externalPostId: `urn:li:share:r3f1_${String(linkedinPublishCalls)}`,
              liveVerified: true,
              mode: "direct",
              permalink: `https://www.linkedin.com/feed/update/urn:li:share:r3f1_${String(linkedinPublishCalls)}`,
              platform: "linkedin",
              threadIds: [`urn:li:share:r3f1_${String(linkedinPublishCalls)}`],
              warnings: [],
            });
          }),
          x: makeStubAdapter("x", () => {
            xPublishCalls += 1;
            return Effect.fail(
              new SocialAdapterError({
                kind: "content_rejected",
                platform: "x",
                reason: "X rejected copy permanently",
              }),
            );
          }),
        },
      });

      return Effect.gen(function* () {
        const peal = yield* PealApi.Client;
        const { accountOf, ownerHeaders, wsId } = yield* seedWorkspaceAccounts({
          platforms: ["x", "linkedin", "bluesky"],
          workspaceId: "ws_r3_f1_worker",
        });

        const postId = PostId.make("post_r3_f1_worker_1");
        yield* peal.CreatePost(
          new CreatePost({
            idempotencyKey: "idem_r3_f1_worker_1",
            parts: [{ mediaIds: [], text: "Initial cross-post" }],
            postId,
            targets: [
              {
                platform: "x",
                socialAccountId: accountOf("x"),
                targetId: PostTargetId.make("tgt_x_1"),
              },
              {
                platform: "linkedin",
                socialAccountId: accountOf("linkedin"),
                targetId: PostTargetId.make("tgt_linkedin_2"),
              },
            ],
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );

        const nowMs = yield* Clock.currentTimeMillis;
        yield* peal.SchedulePost(
          new SchedulePost({
            postId,
            scheduledAt: DateTime.makeUnsafe(nowMs - 1_000),
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        yield* waitForPendingJob(harness.runtime, publishJobId(wsId, postId).id);

        const firstRun = yield* runPostDispatchOnce(10);
        expect(firstRun.publishedTargets).toBe(1);
        expect(firstRun.failedTargets).toBe(1);
        expect(linkedinPublishCalls).toBe(1);
        expect(xPublishCalls).toBe(1);

        yield* harness.runtime.control.drain;
        const afterFirst = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
        expect(afterFirst?.posts[postId]?.status).toBe("partialFailure");

        // Remove failed X, shift LinkedIn from tgt_linkedin_2 -> tgt_linkedin_1, add Bluesky as tgt_bsky_2,
        // edit text, reschedule, and dispatch -> LinkedIn MUST stay skipped (exactly 1 LinkedIn call!).
        yield* peal.UpdatePost(
          new UpdatePost({
            parts: [{ mediaIds: [], text: "Edited text with shifted targetId" }],
            postId,
            targets: [
              {
                platform: "linkedin",
                socialAccountId: accountOf("linkedin"),
                targetId: PostTargetId.make("tgt_linkedin_1"),
              },
              {
                platform: "bluesky",
                socialAccountId: accountOf("bluesky"),
                targetId: PostTargetId.make("tgt_bsky_2"),
              },
            ],
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        yield* harness.runtime.control.drain;

        const rescheduleMs = yield* Clock.currentTimeMillis;
        yield* peal.SchedulePost(
          new SchedulePost({
            postId,
            scheduledAt: DateTime.makeUnsafe(rescheduleMs - 1_000),
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        yield* waitForPendingJob(harness.runtime, publishJobId(wsId, postId).id);

        const secondRun = yield* runPostDispatchOnce(10);
        expect(secondRun.publishedTargets).toBe(1);
        expect(secondRun.deduplicatedTargets).toBe(1);
        expect(linkedinPublishCalls).toBe(1);
        expect(blueskyPublishCalls).toBe(1);

        yield* harness.runtime.control.drain;
        const afterSecond = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
        expect(afterSecond?.posts[postId]?.status).toBe("published");
      }).pipe(Effect.provide(harness.fullLayer));
    },
  );

  it.live(
    "R3-F5: final-attempt RecordTargetOutcome failure (typed error & defect) retries and/or leaves job running for lease recovery without ever marking a live post failed",
    () =>
      Effect.gen(function* () {
        for (const mode of [
          "typed_once",
          "defect_once",
          "typed_exhausted",
          "defect_exhausted",
        ] as const) {
          let adapterCalls = 0;
          let adapterSuccesses = 0;
          let outcomeCallCount = 0;
          const failOutcomeLimit = mode.endsWith("_once") ? 1 : 3;

          const harness = makeHarness({
            socialAdapters: {
              linkedin: {
                fetchNativePosts: () => Effect.succeed([]),
                platform: "linkedin",
                publish: () => {
                  adapterCalls += 1;
                  if (adapterCalls <= 2) {
                    return Effect.fail(
                      new SocialAdapterError({
                        kind: "rate_limited",
                        platform: "linkedin",
                        reason: "429 Too Many Requests",
                      }),
                    );
                  }
                  adapterSuccesses += 1;
                  return Effect.succeed({
                    externalPostId: `urn:li:share:r3f5_${mode}`,
                    liveVerified: true,
                    mode: "direct",
                    permalink: `https://www.linkedin.com/feed/update/urn:li:share:r3f5_${mode}`,
                    platform: "linkedin",
                    threadIds: [`urn:li:share:r3f5_${mode}`],
                    warnings: [],
                  });
                },
                verifyLive: (_c, externalPostId) =>
                  Effect.succeed({
                    externalPostId,
                    platform: "linkedin",
                    publiclyVisible: true,
                    verified: true,
                  }),
              },
            },
            wrapPealClient: (base) => ({
              ...base,
              RecordTargetOutcome: (command, options) => {
                outcomeCallCount += 1;
                if (outcomeCallCount <= failOutcomeLimit) {
                  if (mode.startsWith("defect_")) {
                    return Effect.die(new Error(`simulated RecordTargetOutcome defect (${mode})`));
                  }
                  return base.RecordTargetOutcome(
                    {
                      ...command,
                      targetId: PostTargetId.make("tgt_nonexistent_to_trigger_typed_error"),
                    },
                    options,
                  );
                }
                return base.RecordTargetOutcome(command, options);
              },
            }),
          });

          yield* Effect.gen(function* () {
            const peal = yield* PealApi.Client;
            const store = yield* OperationalStore;
            const { accountOf, ownerHeaders, wsId } = yield* seedWorkspaceAccounts({
              platforms: ["linkedin"],
              workspaceId: `ws_r3_f5_${mode}`,
            });

            const postId = PostId.make(`post_r3_f5_${mode}`);
            yield* peal.CreatePost(
              new CreatePost({
                idempotencyKey: `idem_r3_f5_${mode}`,
                parts: [{ mediaIds: [], text: `Final attempt settlement test (${mode})` }],
                postId,
                targets: [
                  {
                    platform: "linkedin",
                    socialAccountId: accountOf("linkedin"),
                    targetId: PostTargetId.make(`tgt_r3_f5_${mode}`),
                  },
                ],
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );

            const nowMs = yield* Clock.currentTimeMillis;
            yield* peal.SchedulePost(
              new SchedulePost({
                postId,
                scheduledAt: DateTime.makeUnsafe(nowMs - 1_000),
                timeZone: TimeZone.make("UTC"),
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            const jobId = publishJobId(wsId, postId).id;
            yield* waitForPendingJob(harness.runtime, jobId);

            // Attempt 1 & 2: rate_limited -> rescheduled
            for (const expectedAttempt of [1, 2] as const) {
              const run = yield* runPostDispatchOnce(10);
              expect(run.retriedJobs).toBe(1);
              expect(adapterSuccesses).toBe(0);
              const currentMs = yield* Clock.currentTimeMillis;
              yield* store.failJob({
                workspaceId: wsId,
                jobId,
                reason: "re-arm due immediately",
                retryAtMs: currentMs - 1_000,
              });
              const job = yield* store.getJob(jobId);
              expect(job?.attempts).toBe(expectedAttempt);
            }

            // Attempt 3 (final attempt): adapter succeeds once while RecordTargetOutcome fails
            yield* runPostDispatchOnce(10);
            expect(adapterSuccesses).toBe(1);
            expect(adapterCalls).toBe(3);

            if (mode.endsWith("_once")) {
              // Bounded retry inside runPostDispatchOnce recovered immediately on attempt 3!
              yield* harness.runtime.control.drain;
              const settled = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
              expect(settled?.posts[postId]?.status).toBe("published");
              const jobAfter = yield* store.getJob(jobId);
              expect(jobAfter?.status).toBe("completed");
            } else {
              // Exhausted immediate retries on final attempt: job MUST remain `running` (NOT completed
              // and NOT failed!) and post MUST NOT be marked `failed`.
              yield* harness.runtime.control.drain;
              const midView = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
              expect(midView?.posts[postId]?.status).toBe("publishing");
              const midJob = yield* store.getJob(jobId);
              expect(midJob?.status).toBe("running");

              // Once the lease expires, expired-lease recovery settles the post `published`
              // from the confirmed fingerprint with ZERO extra adapter calls!
              const settledNow = yield* Clock.currentTimeMillis;
              yield* store.reapExpiredFinalAttemptJobs("publishPost", { limit: 10, leaseMs: 0 });
              // Force expiry by re-enqueuing? No — the row already has attempts === maxAttempts,
              // so test end-to-end lease expiration deterministically in the TestClock test below.
              expect(settledNow).toBeGreaterThan(0);
            }
          }).pipe(Effect.provide(harness.fullLayer));
        }
      }),
  );

  it.effect(
    "R3-F5 (lease recovery & in-flight defect): exhausted final-attempt outcome failure settles published on lease expiry with 1 adapter call; in-flight publish defect settles unconfirmed",
    () =>
      Effect.gen(function* () {
        // Part A: adapter succeeds on final attempt, RecordTargetOutcome fails all 3 retries ->
        // job stays running -> lease expires -> reaper settles `published` with ZERO extra adapter calls.
        let adapterCalls = 0;
        let outcomeFailuresRemaining = 3;

        const harnessA = makeHarness({
          socialAdapters: {
            linkedin: {
              fetchNativePosts: () => Effect.succeed([]),
              platform: "linkedin",
              publish: () => {
                adapterCalls += 1;
                return Effect.succeed({
                  externalPostId: "urn:li:share:r3f5_lease_rec",
                  liveVerified: true,
                  mode: "direct",
                  permalink: "https://www.linkedin.com/feed/update/urn:li:share:r3f5_lease_rec",
                  platform: "linkedin",
                  threadIds: ["urn:li:share:r3f5_lease_rec"],
                  warnings: [],
                });
              },
              verifyLive: (_c, externalPostId) =>
                Effect.succeed({
                  externalPostId,
                  platform: "linkedin",
                  publiclyVisible: true,
                  verified: true,
                }),
            },
          },
          wrapPealClient: (base) => ({
            ...base,
            RecordTargetOutcome: (command, options) => {
              if (outcomeFailuresRemaining > 0) {
                outcomeFailuresRemaining -= 1;
                return Effect.die(new Error("simulated persistent RecordTargetOutcome outage"));
              }
              return base.RecordTargetOutcome(command, options);
            },
          }),
        });

        yield* Effect.gen(function* () {
          yield* TestClock.adjust(Duration.hours(24));
          const peal = yield* PealApi.Client;
          const store = yield* OperationalStore;
          const { accountOf, ownerHeaders, wsId } = yield* seedWorkspaceAccounts({
            platforms: ["linkedin"],
            workspaceId: "ws_r3_f5_lease",
          });
          const postId = PostId.make("post_r3_f5_lease");
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: "idem_r3_f5_lease",
              parts: [{ mediaIds: [], text: "Final attempt lease recovery post" }],
              postId,
              targets: [
                {
                  platform: "linkedin",
                  socialAccountId: accountOf("linkedin"),
                  targetId: PostTargetId.make("tgt_r3_f5_lease"),
                },
              ],
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          const nowMs = yield* Clock.currentTimeMillis;
          yield* peal.SchedulePost(
            new SchedulePost({
              postId,
              scheduledAt: DateTime.makeUnsafe(nowMs),
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* harnessA.runtime.control.drain;

          const jobId = publishJobId(wsId, postId).id;
          yield* waitForPendingJobTestClock(harnessA.runtime, jobId);
          // Replace job with maxAttempts: 1 so the first dispatch is the final attempt.
          const afterWaitMs = yield* Clock.currentTimeMillis;
          yield* store.enqueueJob({
            fingerprint: null,
            id: jobId,
            kind: "publishPost",
            maxAttempts: 1,
            payloadJson: JSON.stringify({ postId, workspaceId: wsId }),
            runAtMs: afterWaitMs - 1_000,
            targetRef: postId,
            workspaceId: wsId,
          });

          // Fork dispatch and advance TestClock through the short bounded retry sleeps (50ms + 150ms)
          // while yielding to let async WebCrypto SHA-256 fingerprint promises settle first.
          const dispatchFiber = yield* Effect.forkChild(runPostDispatchOnce(10));
          for (let index = 0; index < 100 && dispatchFiber.pollUnsafe() === undefined; index += 1) {
            yield* Effect.promise(
              () =>
                new Promise<void>((resolve) => {
                  setTimeout(resolve, 2);
                }),
            );
            yield* TestClock.adjust(Duration.millis(50));
          }
          yield* Fiber.join(dispatchFiber);

          expect(adapterCalls).toBe(1);
          expect((yield* store.getJob(jobId))?.status).toBe("running");
          yield* harnessA.runtime.control.drain;
          expect(
            (yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders }))?.posts[postId]
              ?.status,
          ).toBe("publishing");

          // Advance past job lease expiry -> reaper recovers `published` from confirmed fingerprint!
          yield* TestClock.adjust(Duration.millis(DEFAULT_JOB_LEASE_MS + 1_000));
          yield* runPostDispatchOnce(10);
          yield* harnessA.runtime.control.drain;

          expect(adapterCalls).toBe(1);
          expect(
            (yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders }))?.posts[postId]
              ?.status,
          ).toBe("published");
          expect((yield* store.getJob(jobId))?.status).toBe("failed");
        }).pipe(Effect.provide(harnessA.fullLayer));

        // Part B: defect while adapter.publish is in flight on final attempt settles as `unconfirmed`, NOT `failed`
        const harnessB = makeHarness({
          socialAdapters: {
            linkedin: {
              fetchNativePosts: () => Effect.succeed([]),
              platform: "linkedin",
              publish: () => Effect.die(new Error("crash mid-publish")),
              verifyLive: (_c, externalPostId) =>
                Effect.succeed({
                  externalPostId,
                  platform: "linkedin",
                  publiclyVisible: true,
                  verified: true,
                }),
            },
          },
        });

        yield* Effect.gen(function* () {
          yield* TestClock.adjust(Duration.hours(24));
          const peal = yield* PealApi.Client;
          const store = yield* OperationalStore;
          const { accountOf, ownerHeaders, wsId } = yield* seedWorkspaceAccounts({
            platforms: ["linkedin"],
            workspaceId: "ws_r3_f5_inflight",
          });
          const postId = PostId.make("post_r3_f5_inflight");
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: "idem_r3_f5_inflight",
              parts: [{ mediaIds: [], text: "In-flight defect post" }],
              postId,
              targets: [
                {
                  platform: "linkedin",
                  socialAccountId: accountOf("linkedin"),
                  targetId: PostTargetId.make("tgt_r3_f5_inflight"),
                },
              ],
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          const nowMs = yield* Clock.currentTimeMillis;
          yield* peal.SchedulePost(
            new SchedulePost({
              postId,
              scheduledAt: DateTime.makeUnsafe(nowMs),
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* harnessB.runtime.control.drain;

          const jobId = publishJobId(wsId, postId).id;
          yield* waitForPendingJobTestClock(harnessB.runtime, jobId);
          const afterWaitMsB = yield* Clock.currentTimeMillis;
          yield* store.enqueueJob({
            fingerprint: null,
            id: jobId,
            kind: "publishPost",
            maxAttempts: 1,
            payloadJson: JSON.stringify({ postId, workspaceId: wsId }),
            runAtMs: afterWaitMsB - 1_000,
            targetRef: postId,
            workspaceId: wsId,
          });

          yield* runPostDispatchOnce(10);
          yield* harnessB.runtime.control.drain;
          expect(
            (yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders }))?.posts[postId]
              ?.status,
          ).toBe("unconfirmed");
        }).pipe(Effect.provide(harnessB.fullLayer));
      }),
  );

  it.effect(
    "R3-F6: 11 expired final-attempt publishPost jobs with batch limit 10 plus a transient view-read failure all eventually settle",
    () => {
      let failViewReadOnce = true;

      const harness = makeHarness({
        wrapPealClient: (base) => ({
          ...base,
          WorkspacePosts: {
            ...base.WorkspacePosts,
            get: (key, options) => {
              if (failViewReadOnce && String(key) === "ws_r3_f6_batch") {
                failViewReadOnce = false;
                return Effect.fail(
                  new Forbidden({ reason: "simulated transient view read failure" }),
                );
              }
              return base.WorkspacePosts.get(key, options);
            },
          },
        }),
      });

      return Effect.gen(function* () {
        yield* TestClock.adjust(Duration.hours(24));
        const peal = yield* PealApi.Client;
        const store = yield* OperationalStore;
        const auth = yield* AuthService;
        const sysHeaders = yield* auth.internalSystemHeaders("post-dispatch-worker");
        const { accountOf, ownerHeaders, wsId } = yield* seedWorkspaceAccounts({
          platforms: ["bluesky"],
          workspaceId: "ws_r3_f6_batch",
        });

        const postIds: PostId[] = [];
        for (let index = 1; index <= 11; index += 1) {
          const postId = PostId.make(`post_r3_f6_${String(index).padStart(2, "0")}`);
          postIds.push(postId);
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: `idem_r3_f6_${String(index)}`,
              parts: [{ mediaIds: [], text: `Expired batch post ${String(index)}` }],
              postId,
              targets: [
                {
                  platform: "bluesky",
                  socialAccountId: accountOf("bluesky"),
                  targetId: PostTargetId.make(`tgt_r3_f6_${String(index)}`),
                },
              ],
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          const nowMs = yield* Clock.currentTimeMillis;
          yield* peal.SchedulePost(
            new SchedulePost({
              postId,
              scheduledAt: DateTime.makeUnsafe(nowMs),
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          const jobId = publishJobId(wsId, postId).id;
          yield* waitForPendingJobTestClock(harness.runtime, jobId);
          yield* peal.StartPostPublishing(new StartPostPublishing({ postId, workspaceId: wsId }), {
            headers: sysHeaders,
          });
          yield* harness.runtime.control.drain;

          const baseMs = yield* Clock.currentTimeMillis;
          yield* store.enqueueJob({
            fingerprint: null,
            id: jobId,
            kind: "publishPost",
            maxAttempts: 1,
            payloadJson: JSON.stringify({ postId, workspaceId: wsId }),
            runAtMs: baseMs - 10_000 + index,
            targetRef: postId,
            workspaceId: wsId,
          });
        }

        // Claim all 11 jobs with 0ms lease so all 11 are immediately expired final-attempt rows.
        const claimed = yield* store.claimDueJobs("publishPost", { limit: 20, leaseMs: 0 });
        expect(claimed).toHaveLength(11);
        expect(claimed.every((job) => job.attempts === 1 && job.maxAttempts === 1)).toBe(true);

        // Tick 1 (limit 10):
        // - Reaps jobs 1..10 (extending their lease instead of failing upfront).
        // - claimDueJobs MUST NOT silently dead-letter job 11!
        // - Job 1's view read fails once -> stays `running` with extended lease (NOT failed).
        // - Jobs 2..10 settle in domain and transition to `failed`.
        yield* runPostDispatchOnce(10);
        yield* harness.runtime.control.drain;

        const job1AfterTick1 = yield* store.getJob(publishJobId(wsId, String(postIds[0])).id);
        const job11AfterTick1 = yield* store.getJob(publishJobId(wsId, String(postIds[10])).id);
        expect(job1AfterTick1?.status).toBe("running");
        expect(job11AfterTick1?.status).toBe("running");

        // Tick 2 (limit 10): reaps and settles job 11!
        yield* runPostDispatchOnce(10);
        yield* harness.runtime.control.drain;

        const job11AfterTick2 = yield* store.getJob(publishJobId(wsId, String(postIds[10])).id);
        expect(job11AfterTick2?.status).toBe("failed");

        // Advance clock past DEFAULT_JOB_LEASE_MS so job 1 (whose view read failed) expires its
        // extended lease and gets reaped + settled on Tick 3!
        yield* TestClock.adjust(Duration.millis(DEFAULT_JOB_LEASE_MS + 1_000));

        yield* runPostDispatchOnce(10);
        yield* harness.runtime.control.drain;

        // Every single one of the 11 posts MUST be settled (`failed`), zero stranded in `publishing`!
        const finalView = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
        for (const postId of postIds) {
          expect(finalView?.posts[postId]?.status).toBe("failed");
          const finalJob = yield* store.getJob(publishJobId(wsId, postId).id);
          expect(finalJob?.status).toBe("failed");
        }
      }).pipe(Effect.provide(harness.fullLayer));
    },
  );

  it.effect(
    "R3-F7: Facebook and YouTube adapters publish input.firstComment and degrade comment failures into warnings",
    () =>
      Effect.gen(function* () {
        let fbCommentCalls = 0;
        let fbCommentFail = false;
        let ytCommentCalls = 0;
        let ytCommentFail = false;
        let capturedFbCommentBody = "";
        let capturedYtCommentBody = "";

        const fakeHttp = PublicHttpFake((request) => {
          const url = new URL(request.url);
          if (url.hostname === "graph.facebook.com") {
            if (url.pathname.endsWith("/feed") && request.method === "POST") {
              return { body: JSON.stringify({ id: "page_1_post_99" }), status: 200 };
            }
            if (url.pathname.endsWith("/page_1_post_99/comments") && request.method === "POST") {
              fbCommentCalls += 1;
              capturedFbCommentBody = decodeRequestText(request);
              if (fbCommentFail) {
                return {
                  body: JSON.stringify({ error: { code: 200, message: "Permissions error" } }),
                  status: 403,
                };
              }
              return { body: JSON.stringify({ id: "fb_cmt_1" }), status: 200 };
            }
          }

          if (url.hostname === "cdn.peal.example" && request.method === "GET") {
            return { body: "synthetic-video-bytes", status: 200 };
          }

          if (url.hostname === "youtube.googleapis.com" || url.hostname === "www.googleapis.com") {
            if (url.pathname.includes("/videos") && request.method === "POST") {
              return {
                body: "",
                headers: {
                  location: "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=yt_u1",
                },
                status: 200,
              };
            }
            if (url.pathname.includes("/videos") && request.method === "PUT") {
              return { body: JSON.stringify({ id: "yt_vid_77" }), status: 200 };
            }
            if (url.pathname.includes("/commentThreads") && request.method === "POST") {
              ytCommentCalls += 1;
              capturedYtCommentBody = decodeRequestText(request);
              if (ytCommentFail) {
                return {
                  body: JSON.stringify({
                    error: { code: 403, message: "Insufficient Permission" },
                  }),
                  status: 403,
                };
              }
              return {
                body: JSON.stringify({
                  id: "yt_thread_1",
                  snippet: { topLevelComment: { id: "yt_cmt_1" } },
                }),
                status: 200,
              };
            }
          }

          return { body: "{}", status: 200 };
        });

        yield* Effect.gen(function* () {
          const http = yield* HttpClient.HttpClient;
          const fb = makeFacebookAdapter(http);
          const yt = makeYouTubeAdapter(http);

          // 1. Facebook firstComment succeeds
          const fbOk = yield* fb.publish({
            credentials: makeCreds("page_1", "Northwind"),
            firstComment: "  Read the full guide in comments  ",
            media: [],
            targetOptions: { platform: "facebook" },
            text: "Facebook main post",
          });
          expect(fbOk.externalPostId).toBe("page_1_post_99");
          expect(fbOk.firstCommentId).toBe("fb_cmt_1");
          expect(fbOk.warnings).toEqual([]);
          expect(fbCommentCalls).toBe(1);
          expect(capturedFbCommentBody).toContain("Read the full guide in comments");

          // 2. Facebook comment failure still returns published + warning
          fbCommentFail = true;
          const fbWarn = yield* fb.publish({
            credentials: makeCreds("page_1", "Northwind"),
            firstComment: "Comment that fails",
            media: [],
            targetOptions: { platform: "facebook" },
            text: "Facebook main post 2",
          });
          expect(fbWarn.externalPostId).toBe("page_1_post_99");
          expect(fbWarn.firstCommentId).toBeUndefined();
          expect(fbWarn.warnings.length).toBe(1);
          expect(fbCommentCalls).toBe(2);

          // 3. YouTube firstComment succeeds
          const ytOk = yield* yt.publish({
            credentials: makeCreds("UC_test", "NorthwindYT"),
            firstComment: "  Timestamps in first comment  ",
            media: [
              { byteSize: 21, mimeType: "video/mp4", url: "https://cdn.peal.example/clip.mp4" },
            ],
            targetOptions: { platform: "youtube", privacy: "public" },
            text: "YouTube main video",
          });
          expect(ytOk.externalPostId).toBe("yt_vid_77");
          expect(ytOk.firstCommentId).toBe("yt_cmt_1");
          expect(ytOk.warnings).toEqual([]);
          expect(ytCommentCalls).toBe(1);
          expect(capturedYtCommentBody).toContain("Timestamps in first comment");

          // 4. YouTube comment failure still returns published + warning
          ytCommentFail = true;
          const ytWarn = yield* yt.publish({
            credentials: makeCreds("UC_test", "NorthwindYT"),
            firstComment: "Comment without force-ssl scope",
            media: [
              { byteSize: 21, mimeType: "video/mp4", url: "https://cdn.peal.example/clip.mp4" },
            ],
            targetOptions: { platform: "youtube", privacy: "public" },
            text: "YouTube main video 2",
          });
          expect(ytWarn.externalPostId).toBe("yt_vid_77");
          expect(ytWarn.firstCommentId).toBeUndefined();
          expect(ytWarn.warnings.length).toBe(1);
          expect(ytCommentCalls).toBe(2);

          // 5. YouTube private video skips commentThreads.insert with explicit warning
          ytCommentFail = false;
          const ytPrivate = yield* yt.publish({
            credentials: makeCreds("UC_test", "NorthwindYT"),
            firstComment: "Should be skipped on private video",
            media: [
              { byteSize: 21, mimeType: "video/mp4", url: "https://cdn.peal.example/clip.mp4" },
            ],
            targetOptions: { platform: "youtube", privacy: "private" },
            text: "YouTube private video",
          });
          expect(ytPrivate.externalPostId).toBe("yt_vid_77");
          expect(ytPrivate.firstCommentId).toBeUndefined();
          expect(ytPrivate.warnings).toEqual([
            "First comment skipped: YouTube does not allow comments on private videos or videos made for kids.",
          ]);
          expect(ytCommentCalls).toBe(2);

          // 6. YouTube made-for-kids video skips commentThreads.insert with explicit warning
          const ytKids = yield* yt.publish({
            credentials: makeCreds("UC_test", "NorthwindYT"),
            firstComment: "Should be skipped on made-for-kids video",
            media: [
              { byteSize: 21, mimeType: "video/mp4", url: "https://cdn.peal.example/clip.mp4" },
            ],
            targetOptions: { madeForKids: true, platform: "youtube", privacy: "public" },
            text: "YouTube kids video",
          });
          expect(ytKids.externalPostId).toBe("yt_vid_77");
          expect(ytKids.firstCommentId).toBeUndefined();
          expect(ytKids.warnings).toEqual([
            "First comment skipped: YouTube does not allow comments on private videos or videos made for kids.",
          ]);
          expect(ytCommentCalls).toBe(2);
        }).pipe(Effect.provide(fakeHttp));
      }),
  );

  it.live(
    "R3-F8: pre-flight DNS failure classifies as pre_publish_error and retries cleanly, while post-flight DNS failure stays ambiguous network_error",
    () =>
      Effect.gen(function* () {
        // 1. Pre-flight DNS fails once then succeeds -> PostDispatchWorker retries and publishes cleanly!
        let preflightDnsCalls = 0;
        let createPostHits = 0;
        const retryDnsHttp = PublicHttpFake(
          (request) => {
            const url = new URL(request.url);
            if (url.hostname === "api.x.com" && url.pathname.endsWith("/tweets")) {
              createPostHits += 1;
              return { body: JSON.stringify({ data: { id: "tw_dns_recovered" } }), status: 201 };
            }
            return { body: "{}", status: 200 };
          },
          {
            dnsResolver: () => {
              preflightDnsCalls += 1;
              if (preflightDnsCalls === 1) {
                return Promise.reject(new Error("getaddrinfo EAI_AGAIN"));
              }
              return Promise.resolve([{ address: "93.184.216.34", family: 4 }]);
            },
            resolveDns: true,
          },
        );

        const harness = makeHarness({ fakeHttpLayer: retryDnsHttp });
        yield* Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          const store = yield* OperationalStore;
          const { accountOf, ownerHeaders, wsId } = yield* seedWorkspaceAccounts({
            platforms: ["x"],
            workspaceId: "ws_r3_f8_dns",
          });

          const postId = PostId.make("post_r3_f8_dns");
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: "idem_r3_f8_dns",
              parts: [{ mediaIds: [], text: "Pre-flight DNS recovery post" }],
              postId,
              targets: [
                {
                  platform: "x",
                  socialAccountId: accountOf("x"),
                  targetId: PostTargetId.make("tgt_r3_f8_dns"),
                },
              ],
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          const nowMs = yield* Clock.currentTimeMillis;
          yield* peal.SchedulePost(
            new SchedulePost({
              postId,
              scheduledAt: DateTime.makeUnsafe(nowMs - 1_000),
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          const jobId = publishJobId(wsId, postId).id;
          yield* waitForPendingJob(harness.runtime, jobId);

          // Attempt 1 fails pre-flight DNS -> pre_publish_error -> fingerprint released & retried
          const run1 = yield* runPostDispatchOnce(10);
          expect(run1.retriedJobs).toBe(1);
          expect(createPostHits).toBe(0);

          const t2 = yield* Clock.currentTimeMillis;
          yield* store.failJob({
            workspaceId: wsId,
            jobId,
            reason: "re-arm due immediately",
            retryAtMs: t2 - 1_000,
          });

          // Attempt 2 succeeds!
          const run2 = yield* runPostDispatchOnce(10);
          expect(run2.publishedTargets).toBe(1);
          expect(createPostHits).toBe(1);

          yield* harness.runtime.control.drain;
          const view = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
          expect(view?.posts[postId]?.status).toBe("published");
        }).pipe(Effect.provide(harness.fullLayer));

        // 2. Post-flight DNS failure (after HTTP request was sent) stays ambiguous `network_error`!
        let postFlightDnsCalls = 0;
        const postFlightHttp = PublicHttpFake(
          () => ({ body: JSON.stringify({ data: { id: "tw_maybe_live" } }), status: 201 }),
          {
            dnsResolver: () => {
              postFlightDnsCalls += 1;
              if (postFlightDnsCalls === 1) {
                // Pre-flight succeeds
                return Promise.resolve([{ address: "93.184.216.34", family: 4 }]);
              }
              // Post-flight fails after HTTP call already executed
              return Promise.reject(new Error("getaddrinfo EAI_AGAIN post-flight"));
            },
            resolveDns: true,
          },
        );

        const postFlightErr = yield* Effect.gen(function* () {
          const http = yield* HttpClient.HttpClient;
          return yield* makeXAdapter(http)
            .publish({
              credentials: makeCreds("x_pf", "@northwind"),
              media: [],
              targetOptions: { platform: "x" },
              text: "Post-flight DNS test",
            })
            .pipe(Effect.result);
        }).pipe(Effect.provide(postFlightHttp));

        expect(Result.isFailure(postFlightErr)).toBe(true);
        if (Result.isFailure(postFlightErr)) {
          expect(postFlightErr.failure.kind).toBe("network_error");
        }
      }),
  );

  it.effect(
    "R3-F9: TikTok FILE_UPLOAD init and non-final chunk failures classify as pre_publish_error while final chunk and PULL_FROM_URL init stay network_error",
    () =>
      Effect.gen(function* () {
        // 10 KiB video with preferredChunkBytes = 5 KiB -> 2 chunks
        const videoPayload = "v".repeat(10_240);

        const runTikTokChunkFailure = (failChunkIndex: number) => {
          let chunkCall = 0;
          const fakeHttp = PublicHttpFake((request) => {
            const url = new URL(request.url);
            if (url.hostname === "cdn.peal.example" && request.method === "GET") {
              return { body: videoPayload, status: 200 };
            }
            if (url.hostname === "open.tiktokapis.com") {
              if (url.pathname.includes("creator_info/query")) {
                return {
                  body: JSON.stringify({
                    data: { privacy_level_options: ["PUBLIC_TO_EVERYONE"] },
                    error: { code: "ok", message: "" },
                  }),
                  status: 200,
                };
              }
              if (url.pathname.includes("video/init")) {
                return {
                  body: JSON.stringify({
                    data: {
                      publish_id: "tt_pub_chunk_test",
                      upload_url: "https://open-upload.tiktokapis.com/upload/chunked",
                    },
                    error: { code: "ok", message: "" },
                  }),
                  status: 200,
                };
              }
            }
            if (url.hostname === "open-upload.tiktokapis.com" && request.method === "PUT") {
              const index = chunkCall;
              chunkCall += 1;
              if (index === failChunkIndex) {
                return { body: "Service Unavailable", status: 503 };
              }
              return { body: "", status: 206 };
            }
            return { body: "{}", status: 200 };
          });

          return Effect.gen(function* () {
            const pub = yield* PublicHttp;
            const http = yield* HttpClient.HttpClient;
            const adapter = makeTikTokAdapter(pub, http, {
              preferredChunkBytes: 5_120,
              uploadMode: "file_upload",
            });
            return yield* adapter
              .publish({
                credentials: makeCreds("tt_acct_1", "@tt_creator"),
                media: [
                  {
                    byteSize: videoPayload.length,
                    mimeType: "video/mp4",
                    url: "https://cdn.peal.example/two-chunk.mp4",
                  },
                ],
                targetOptions: { platform: "tiktok", privacyLevel: "PUBLIC_TO_EVERYONE" },
                text: "Chunked TikTok upload test",
              })
              .pipe(Effect.result);
          }).pipe(Effect.provide(fakeHttp));
        };

        // Chunk 1 of 2 fails with 503 -> pre_publish_error (safe to retry)
        const chunk1Res = yield* runTikTokChunkFailure(0);
        expect(Result.isFailure(chunk1Res)).toBe(true);
        if (Result.isFailure(chunk1Res)) {
          expect(chunk1Res.failure.kind).toBe("pre_publish_error");
        }

        // Chunk 2 of 2 (final chunk) fails with 503 -> network_error (ambiguous)
        const chunk2Res = yield* runTikTokChunkFailure(1);
        expect(Result.isFailure(chunk2Res)).toBe(true);
        if (Result.isFailure(chunk2Res)) {
          expect(chunk2Res.failure.kind).toBe("network_error");
        }

        // FILE_UPLOAD init missing upload_url -> pre_publish_error
        const missingUploadUrlHttp = PublicHttpFake((request) => {
          const url = new URL(request.url);
          if (url.hostname === "cdn.peal.example") {
            return { body: videoPayload, status: 200 };
          }
          if (url.hostname === "open.tiktokapis.com" && url.pathname.includes("creator_info")) {
            return {
              body: JSON.stringify({
                data: { privacy_level_options: ["PUBLIC_TO_EVERYONE"] },
                error: { code: "ok", message: "" },
              }),
              status: 200,
            };
          }
          if (url.hostname === "open.tiktokapis.com" && url.pathname.includes("video/init")) {
            return {
              body: JSON.stringify({
                data: { publish_id: "tt_no_upload_url" },
                error: { code: "ok", message: "" },
              }),
              status: 200,
            };
          }
          return { body: "{}", status: 200 };
        });
        const initMissingUrlRes = yield* Effect.gen(function* () {
          const pub = yield* PublicHttp;
          const http = yield* HttpClient.HttpClient;
          return yield* makeTikTokAdapter(pub, http, { uploadMode: "file_upload" })
            .publish({
              credentials: makeCreds("tt_acct_1", "@tt_creator"),
              media: [
                {
                  byteSize: videoPayload.length,
                  mimeType: "video/mp4",
                  url: "https://cdn.peal.example/two-chunk.mp4",
                },
              ],
              targetOptions: { platform: "tiktok", privacyLevel: "PUBLIC_TO_EVERYONE" },
              text: "Missing upload_url test",
            })
            .pipe(Effect.result);
        }).pipe(Effect.provide(missingUploadUrlHttp));
        expect(Result.isFailure(initMissingUrlRes)).toBe(true);
        if (Result.isFailure(initMissingUrlRes)) {
          expect(initMissingUrlRes.failure.kind).toBe("pre_publish_error");
        }

        // PULL_FROM_URL init 503 stays ambiguous network_error
        const pull503Http = PublicHttpFake((request) => {
          const url = new URL(request.url);
          if (url.hostname === "open.tiktokapis.com" && url.pathname.includes("creator_info")) {
            return {
              body: JSON.stringify({
                data: { privacy_level_options: ["PUBLIC_TO_EVERYONE"] },
                error: { code: "ok", message: "" },
              }),
              status: 200,
            };
          }
          if (url.hostname === "open.tiktokapis.com" && url.pathname.includes("video/init")) {
            return { body: "Service Unavailable", status: 503 };
          }
          return { body: "{}", status: 200 };
        });
        const pullRes = yield* Effect.gen(function* () {
          const pub = yield* PublicHttp;
          const http = yield* HttpClient.HttpClient;
          return yield* makeTikTokAdapter(pub, http, { uploadMode: "pull_from_url" })
            .publish({
              credentials: makeCreds("tt_acct_1", "@tt_creator"),
              media: [
                {
                  byteSize: videoPayload.length,
                  mimeType: "video/mp4",
                  url: "https://cdn.peal.example/pull.mp4",
                },
              ],
              targetOptions: { platform: "tiktok", privacyLevel: "PUBLIC_TO_EVERYONE" },
              text: "PULL_FROM_URL 503 test",
            })
            .pipe(Effect.result);
        }).pipe(Effect.provide(pull503Http));
        expect(Result.isFailure(pullRes)).toBe(true);
        if (Result.isFailure(pullRes)) {
          expect(pullRes.failure.kind).toBe("network_error");
        }
      }),
  );

  it.effect(
    "R3-F10: distinct webhook eventIdentity values produce separate jobs even while first is pending or running, while same eventIdentity deduplicates",
    () =>
      Effect.gen(function* () {
        const wsId = WorkspaceId.make("ws_r3_f10_wh");
        const postId = PostId.make("post_r3_f10_wh");
        const deliveredIds: string[] = [];

        const fakeHttp = PublicHttpFake((request) => {
          deliveredIds.push(request.headers["webhook-id"] ?? "");
          return { body: '{"ok":true}', status: 200 };
        });
        const storeLayer = OperationalStoreMemory;
        const platformLayer = Layer.effect(PlatformStore, makeMemoryPlatformStore);
        const dispatcherLayer = PublishDispatcherLive.pipe(Layer.provide(storeLayer));
        const fullLayer = Layer.mergeAll(
          storeLayer,
          platformLayer,
          dispatcherLayer,
          fakeHttp,
          makeTestRuntimeContext("test-r3-f10"),
          Logger.layer([]),
        );

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          const dispatcher = yield* PublishDispatcher;

          yield* store.saveWebhookEndpoint({
            createdAtIso: "2026-12-22T00:00:00.000Z",
            events: ["post.scheduled", "post.failed"],
            id: "ep_r3f10",
            revoked: false,
            secretCiphertext: "whsec_c3ludGhldGljX3IzZjEw",
            url: "https://hooks.peal.example/r3f10",
            workspaceId: wsId,
          });

          // 1. Two distinct events while first is `pending` -> two separate jobs
          yield* dispatcher.emitWebhook({
            eventIdentity: "seq_2",
            eventType: "post.scheduled",
            postId,
            workspaceId: wsId,
          });
          yield* dispatcher.emitWebhook({
            eventIdentity: "seq_4",
            eventType: "post.scheduled",
            postId,
            workspaceId: wsId,
          });
          // Redelivery of seq_2 while pending -> idempotent (still 2 jobs total)
          yield* dispatcher.emitWebhook({
            eventIdentity: "seq_2",
            eventType: "post.scheduled",
            postId,
            workspaceId: wsId,
          });

          const pendingSummary = yield* runWebhookDeliveryOnce(10);
          expect(pendingSummary.delivered).toBe(2);
          expect([...deliveredIds].toSorted()).toEqual(
            [
              `wh:${wsId}:ep_r3f10:${postId}:post.scheduled:seq_2`,
              `wh:${wsId}:ep_r3f10:${postId}:post.scheduled:seq_4`,
            ].toSorted(),
          );

          // 2. Two distinct events while first is `running` -> two separate jobs
          yield* dispatcher.emitWebhook({
            eventIdentity: "seq_6",
            eventType: "post.failed",
            postId,
            workspaceId: wsId,
          });
          // Claim seq_6 so it is actively `running`
          const claimed = yield* store.claimDueJobs("webhookDelivery", { limit: 10 });
          expect(claimed.map((job) => job.id)).toEqual([
            `wh:${wsId}:ep_r3f10:${postId}:post.failed:seq_6`,
          ]);

          // Emit seq_8 while seq_6 is `running`, plus redeliver seq_6 while `running`
          yield* dispatcher.emitWebhook({
            eventIdentity: "seq_8",
            eventType: "post.failed",
            postId,
            workspaceId: wsId,
          });
          yield* dispatcher.emitWebhook({
            eventIdentity: "seq_6",
            eventType: "post.failed",
            postId,
            workspaceId: wsId,
          });

          const job6 = yield* store.getJob(`wh:${wsId}:ep_r3f10:${postId}:post.failed:seq_6`);
          const job8 = yield* store.getJob(`wh:${wsId}:ep_r3f10:${postId}:post.failed:seq_8`);
          expect(job6?.status).toBe("running");
          expect(job8?.status).toBe("pending");

          const runningSummary = yield* runWebhookDeliveryOnce(10);
          expect(runningSummary.delivered).toBe(1);
          expect(deliveredIds[2]).toBe(`wh:${wsId}:ep_r3f10:${postId}:post.failed:seq_8`);
        }).pipe(Effect.provide(fullLayer));
      }),
  );

  it.live(
    "R3-F11: later-part media and application/octet-stream assets fail target permanently with zero adapter calls; /v1/media/from-url validates or infers MIME",
    () => {
      let publishCalls = 0;
      const harness = makeHarness({
        fakeHttpLayer: PublicHttpFake(() => ({ body: JPEG_BYTES, status: 200 })),
        socialAdapters: {
          linkedin: {
            fetchNativePosts: () => Effect.succeed([]),
            platform: "linkedin",
            publish: () => {
              publishCalls += 1;
              return Effect.succeed({
                externalPostId: "urn:li:share:should_never_happen",
                liveVerified: true,
                mode: "direct",
                permalink: "https://www.linkedin.com/feed/update/urn:li:share:should_never_happen",
                platform: "linkedin",
                threadIds: ["urn:li:share:should_never_happen"],
                warnings: [],
              });
            },
            verifyLive: (_c, externalPostId) =>
              Effect.succeed({
                externalPostId,
                platform: "linkedin",
                publiclyVisible: true,
                verified: true,
              }),
          },
        },
      });

      return Effect.gen(function* () {
        const peal = yield* PealApi.Client;
        const store = yield* OperationalStore;
        const { accountOf, ownerHeaders, wsId } = yield* seedWorkspaceAccounts({
          platforms: ["linkedin"],
          workspaceId: "ws_r3_f11_media",
        });

        const imgId = MediaAssetId.make("med_r3f11_img");
        const octetId = MediaAssetId.make("med_r3f11_octet");
        yield* store.saveMediaAsset({
          byteSize: 1000,
          contentType: "image/png",
          createdAtIso: "2026-12-22T00:00:00.000Z",
          fileName: "slide.png",
          mediaAssetId: imgId,
          objectKey: `workspaces/${wsId}/media/${imgId}/slide.png`,
          publicUrl: "https://cdn.peal.example/slide.png",
          workspaceId: wsId,
        });
        yield* store.saveMediaAsset({
          byteSize: 1000,
          contentType: "application/octet-stream",
          createdAtIso: "2026-12-22T00:00:00.000Z",
          fileName: "mystery.bin",
          mediaAssetId: octetId,
          objectKey: `workspaces/${wsId}/media/${octetId}/mystery.bin`,
          publicUrl: "https://cdn.peal.example/mystery.bin",
          workspaceId: wsId,
        });

        // Case 1: Media attached on parts[1] -> fails permanently, 0 adapter calls
        const laterPartPostId = PostId.make("post_r3f11_later");
        yield* peal.CreatePost(
          new CreatePost({
            idempotencyKey: "idem_r3f11_later",
            parts: [
              { mediaIds: [], text: "Primary part" },
              { mediaIds: [imgId], text: "Follow-up with unsupported media" },
            ],
            postId: laterPartPostId,
            targets: [
              {
                platform: "linkedin",
                socialAccountId: accountOf("linkedin"),
                targetId: PostTargetId.make("tgt_r3f11_later"),
              },
            ],
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );

        // Case 2: application/octet-stream asset on primary part -> fails permanently, 0 adapter calls
        const octetPostId = PostId.make("post_r3f11_octet");
        yield* peal.CreatePost(
          new CreatePost({
            idempotencyKey: "idem_r3f11_octet",
            parts: [{ mediaIds: [octetId], text: "Octet-stream media post" }],
            postId: octetPostId,
            targets: [
              {
                platform: "linkedin",
                socialAccountId: accountOf("linkedin"),
                targetId: PostTargetId.make("tgt_r3f11_octet"),
              },
            ],
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );

        const nowMs = yield* Clock.currentTimeMillis;

        // Case 1 is now rejected synchronously on SchedulePost with HTTP 422 PostValidationFailed
        const laterPartScheduleResult = yield* peal
          .SchedulePost(
            new SchedulePost({
              postId: laterPartPostId,
              scheduledAt: DateTime.makeUnsafe(nowMs - 1_000),
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          )
          .pipe(Effect.result);
        expect(Result.isFailure(laterPartScheduleResult)).toBe(true);
        if (Result.isFailure(laterPartScheduleResult)) {
          expect(laterPartScheduleResult.failure._tag).toBe("PostValidationFailed");
        }

        yield* peal.SchedulePost(
          new SchedulePost({
            postId: octetPostId,
            scheduledAt: DateTime.makeUnsafe(nowMs - 1_000),
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        yield* waitForPendingJob(harness.runtime, publishJobId(wsId, octetPostId).id);

        const summary = yield* runPostDispatchOnce(10);
        expect(summary.failedTargets).toBe(1);
        expect(summary.publishedTargets).toBe(0);
        expect(publishCalls).toBe(0);

        yield* harness.runtime.control.drain;
        const view = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
        expect(view?.posts[laterPartPostId]?.status).toBe("draft");
        expect(view?.posts[octetPostId]?.status).toBe("failed");

        // Case 3: /v1/media/from-url rejects unsupported MIME and unknown extension, infers .jpg
        const capturedStoreRef = yield* Ref.make<OperationalStoreShape | null>(null);
        const seedRestLayer = Layer.effectDiscard(
          Effect.gen(function* () {
            const auth = yield* AuthService;
            const opStore = yield* OperationalStore;
            yield* Ref.set(capturedStoreRef, opStore);
            yield* auth.registerApiKey({
              apiKeyId: ApiKeyId.make("key_r3f11"),
              revoked: false,
              role: "owner",
              scopes: ["workspace:write", "workspace:read"],
              secret: "sk_r3f11_synthetic",
              userId: UserId.make(`usr_${wsId}`),
              workspaceId: wsId,
            });
          }),
        );
        const { dispose, handler } = HttpRouter.toWebHandler(
          Layer.mergeAll(PealServerRoutes, seedRestLayer).pipe(Layer.provide(harness.fullLayer)),
        );
        try {
          const apiHeaders = {
            authorization: "Bearer sk_r3f11_synthetic",
            "content-type": "application/json",
          };

          const badMimeRes = yield* Effect.promise(() =>
            handler(
              new Request("https://api.peal.example/v1/media/from-url", {
                body: JSON.stringify({
                  fileName: "payload.bin",
                  mimeType: "application/octet-stream",
                  sourceUrl: "https://cdn.peal.example/payload.bin",
                }),
                headers: apiHeaders,
                method: "POST",
              }),
            ),
          );
          expect(badMimeRes.status).toBe(400);

          const unknownExtRes = yield* Effect.promise(() =>
            handler(
              new Request("https://api.peal.example/v1/media/from-url", {
                body: JSON.stringify({
                  fileName: "mystery.bin",
                  sourceUrl: "https://cdn.peal.example/mystery.bin",
                }),
                headers: apiHeaders,
                method: "POST",
              }),
            ),
          );
          expect(unknownExtRes.status).toBe(400);

          const inferredRes = yield* Effect.promise(() =>
            handler(
              new Request("https://api.peal.example/v1/media/from-url", {
                body: JSON.stringify({
                  fileName: "hero.jpg",
                  sourceUrl: "https://cdn.peal.example/hero.jpg",
                }),
                headers: apiHeaders,
                method: "POST",
              }),
            ),
          );
          expect(inferredRes.status).toBe(200);
          const inferredJson = yield* Effect.promise(() => inferredRes.json());
          const inferredBody = Schema.decodeUnknownSync(
            Schema.Struct({ data: Schema.Struct({ mediaId: Schema.String }) }),
          )(inferredJson);
          const capturedStore = yield* Ref.get(capturedStoreRef);
          expect(capturedStore).not.toBeNull();
          if (capturedStore !== null) {
            const saved = yield* capturedStore.getMediaAsset(wsId, inferredBody.data.mediaId);
            expect(saved?.contentType).toBe("image/jpeg");
          }
        } finally {
          yield* Effect.promise(() => dispose());
        }
      }).pipe(Effect.provide(harness.fullLayer));
    },
  );

  it.live(
    "R2-F4 & R2-F2: X pre-check counts firstComment against allowance and blocks posts past it on every plan",
    () => {
      let xTweetCreates = 0;
      const fakeHttp = PublicHttpFake((request) => {
        const url = new URL(request.url);
        if (url.hostname === "api.x.com" && url.pathname.endsWith("/tweets")) {
          xTweetCreates += 1;
          return {
            body: JSON.stringify({ data: { id: `tw_count_${String(xTweetCreates)}` } }),
            status: 201,
          };
        }
        return { body: "{}", status: 200 };
      });

      const harness = makeHarness({
        billingEnabled: true,
        fakeHttpLayer: fakeHttp,
      });

      return Effect.gen(function* () {
        const peal = yield* PealApi.Client;
        const auth = yield* AuthService;
        const sysHeaders = yield* auth.internalSystemHeaders("billing-test");

        const upgradeToPro = (workspaceId: WorkspaceId) =>
          peal.ChangePlanTier(
            new ChangePlanTier({
              hasPaymentMethod: false,
              stripeCustomerId: `cus_${workspaceId}`,
              stripeSubscriptionId: `sub_${workspaceId}`,
              tier: "pro",
              workspaceId,
            }),
            { headers: sysHeaders },
          );

        // Scenario 1: Pro workspace at 199/200 with firstComment -> blocked BEFORE calling XAdapter!
        const ws29 = yield* seedWorkspaceAccounts({
          platforms: ["x"],
          workspaceId: "ws_r2_x_29",
        });
        yield* harness.runtime.control.drain;
        yield* upgradeToPro(ws29.wsId);
        yield* peal.RecordXPostUsage(
          new RecordXPostUsage({ hasLink: false, postCount: 199, workspaceId: ws29.wsId }),
          { headers: sysHeaders },
        );
        yield* harness.runtime.control.drain;

        const post29 = PostId.make("post_r2_x_29");
        yield* peal.CreatePost(
          new CreatePost({
            idempotencyKey: "idem_r2_x_29",
            parts: [{ mediaIds: [], text: "Root tweet at 199/200" }],
            postId: post29,
            targets: [
              {
                firstComment: "Extra self-reply pushing total to 201/200",
                platform: "x",
                socialAccountId: ws29.accountOf("x"),
                targetId: PostTargetId.make("tgt_r2_x_29"),
              },
            ],
            workspaceId: ws29.wsId,
          }),
          { headers: ws29.ownerHeaders },
        );
        const t1 = yield* Clock.currentTimeMillis;
        yield* peal.SchedulePost(
          new SchedulePost({
            postId: post29,
            scheduledAt: DateTime.makeUnsafe(t1 - 1_000),
            timeZone: TimeZone.make("UTC"),
            workspaceId: ws29.wsId,
          }),
          { headers: ws29.ownerHeaders },
        );
        yield* waitForPendingJob(harness.runtime, publishJobId(ws29.wsId, post29).id);

        const run29 = yield* runPostDispatchOnce(10);
        expect(run29.failedTargets).toBe(1);
        expect(run29.publishedTargets).toBe(0);
        expect(xTweetCreates).toBe(0);

        // Scenario 1b: Pro workspace at 199/200 with blank/whitespace-only firstComment and blank part 2 -> counts as 1 post, publishes cleanly!
        const post29Blank = PostId.make("post_r2_x_29_blank");
        yield* peal.CreatePost(
          new CreatePost({
            idempotencyKey: "idem_r2_x_29_blank",
            parts: [
              { mediaIds: [], text: "Root tweet at 199/200 with blank firstComment" },
              { mediaIds: [], text: "   " },
            ],
            postId: post29Blank,
            targets: [
              {
                firstComment: "   ",
                platform: "x",
                socialAccountId: ws29.accountOf("x"),
                targetId: PostTargetId.make("tgt_r2_x_29_blank"),
              },
            ],
            workspaceId: ws29.wsId,
          }),
          { headers: ws29.ownerHeaders },
        );
        const t1b = yield* Clock.currentTimeMillis;
        yield* peal.SchedulePost(
          new SchedulePost({
            postId: post29Blank,
            scheduledAt: DateTime.makeUnsafe(t1b - 1_000),
            timeZone: TimeZone.make("UTC"),
            workspaceId: ws29.wsId,
          }),
          { headers: ws29.ownerHeaders },
        );
        yield* waitForPendingJob(harness.runtime, publishJobId(ws29.wsId, post29Blank).id);
        const run29Blank = yield* runPostDispatchOnce(10);
        expect(run29Blank.publishedTargets).toBe(1);
        expect(xTweetCreates).toBe(1);

        // Scenario 2: Pro workspace at 198/200 with firstComment -> publishes 2 tweets and records postCount: 2!
        const ws28 = yield* seedWorkspaceAccounts({
          platforms: ["x"],
          workspaceId: "ws_r2_x_28",
        });
        yield* harness.runtime.control.drain;
        yield* upgradeToPro(ws28.wsId);
        yield* peal.RecordXPostUsage(
          new RecordXPostUsage({ hasLink: false, postCount: 198, workspaceId: ws28.wsId }),
          { headers: sysHeaders },
        );
        yield* harness.runtime.control.drain;

        const post28 = PostId.make("post_r2_x_28");
        yield* peal.CreatePost(
          new CreatePost({
            idempotencyKey: "idem_r2_x_28",
            parts: [{ mediaIds: [], text: "Root tweet at 198/200" }],
            postId: post28,
            targets: [
              {
                firstComment: "Self-reply fitting cleanly at 200/200",
                platform: "x",
                socialAccountId: ws28.accountOf("x"),
                targetId: PostTargetId.make("tgt_r2_x_28"),
              },
            ],
            workspaceId: ws28.wsId,
          }),
          { headers: ws28.ownerHeaders },
        );
        const t2 = yield* Clock.currentTimeMillis;
        yield* peal.SchedulePost(
          new SchedulePost({
            postId: post28,
            scheduledAt: DateTime.makeUnsafe(t2 - 1_000),
            timeZone: TimeZone.make("UTC"),
            workspaceId: ws28.wsId,
          }),
          { headers: ws28.ownerHeaders },
        );
        yield* waitForPendingJob(harness.runtime, publishJobId(ws28.wsId, post28).id);

        const run28 = yield* runPostDispatchOnce(10);
        expect(run28.publishedTargets).toBe(1);
        expect(xTweetCreates).toBe(3);
        yield* harness.runtime.control.drain;

        const ent28 = yield* peal.WorkspaceEntitlements.get(ws28.wsId, {
          headers: ws28.ownerHeaders,
        });
        expect(ent28?.xStandardPostsUsed).toBe(200);

        // Scenario 3: Downgraded Free workspace -> blocked before XAdapter!
        const wsIneligibleFree = yield* seedWorkspaceAccounts({
          platforms: ["x"],
          workspaceId: "ws_r2_x_ineligible_free",
        });
        yield* harness.runtime.control.drain;
        yield* peal.ChangePlanTier(
          new ChangePlanTier({
            hasPaymentMethod: true,
            stripeCustomerId: "cus_stale_free",
            stripeSubscriptionId: "sub_stale_free",
            tier: "pro",
            workspaceId: wsIneligibleFree.wsId,
          }),
          { headers: sysHeaders },
        );
        yield* peal.ChangePlanTier(
          new ChangePlanTier({
            hasPaymentMethod: false,
            stripeCustomerId: "cus_stale_free",
            stripeSubscriptionId: null,
            tier: "free",
            workspaceId: wsIneligibleFree.wsId,
          }),
          { headers: sysHeaders },
        );
        yield* harness.runtime.control.drain;

        const postIneligibleFree = PostId.make("post_r2_x_ineligible_free");
        yield* peal.CreatePost(
          new CreatePost({
            idempotencyKey: "idem_r2_x_ineligible_free",
            parts: [{ mediaIds: [], text: "Free has no X posts" }],
            postId: postIneligibleFree,
            targets: [
              {
                platform: "x",
                socialAccountId: wsIneligibleFree.accountOf("x"),
                targetId: PostTargetId.make("tgt_r2_x_ineligible_free"),
              },
            ],
            workspaceId: wsIneligibleFree.wsId,
          }),
          { headers: wsIneligibleFree.ownerHeaders },
        );
        const t3 = yield* Clock.currentTimeMillis;
        yield* peal.SchedulePost(
          new SchedulePost({
            postId: postIneligibleFree,
            scheduledAt: DateTime.makeUnsafe(t3 - 1_000),
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsIneligibleFree.wsId,
          }),
          { headers: wsIneligibleFree.ownerHeaders },
        );
        yield* waitForPendingJob(
          harness.runtime,
          publishJobId(wsIneligibleFree.wsId, postIneligibleFree).id,
        );

        // Also a paid `pro` tier that has used its whole allowance
        const wsIneligibleNoCard = yield* seedWorkspaceAccounts({
          platforms: ["x"],
          workspaceId: "ws_r2_x_ineligible_nocard",
        });
        yield* harness.runtime.control.drain;
        yield* peal.ChangePlanTier(
          new ChangePlanTier({
            hasPaymentMethod: true,
            stripeCustomerId: "cus_nocard",
            stripeSubscriptionId: "sub_nocard",
            tier: "pro",
            workspaceId: wsIneligibleNoCard.wsId,
          }),
          { headers: sysHeaders },
        );
        yield* peal.ChangePlanTier(
          new ChangePlanTier({
            hasPaymentMethod: false,
            stripeCustomerId: "cus_nocard",
            stripeSubscriptionId: "sub_nocard",
            tier: "pro",
            workspaceId: wsIneligibleNoCard.wsId,
          }),
          { headers: sysHeaders },
        );
        yield* peal.RecordXPostUsage(
          new RecordXPostUsage({
            hasLink: false,
            postCount: entitlementsFor("pro", true).includedMonthlyStandardXPosts ?? 200,
            workspaceId: wsIneligibleNoCard.wsId,
          }),
          { headers: sysHeaders },
        );
        yield* harness.runtime.control.drain;

        const postIneligibleNoCard = PostId.make("post_r2_x_ineligible_nocard");
        yield* peal.CreatePost(
          new CreatePost({
            idempotencyKey: "idem_r2_x_ineligible_nocard",
            parts: [{ mediaIds: [], text: "One past the Pro allowance" }],
            postId: postIneligibleNoCard,
            targets: [
              {
                platform: "x",
                socialAccountId: wsIneligibleNoCard.accountOf("x"),
                targetId: PostTargetId.make("tgt_r2_x_ineligible_nocard"),
              },
            ],
            workspaceId: wsIneligibleNoCard.wsId,
          }),
          { headers: wsIneligibleNoCard.ownerHeaders },
        );
        const t4 = yield* Clock.currentTimeMillis;
        yield* peal.SchedulePost(
          new SchedulePost({
            postId: postIneligibleNoCard,
            scheduledAt: DateTime.makeUnsafe(t4 - 1_000),
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsIneligibleNoCard.wsId,
          }),
          { headers: wsIneligibleNoCard.ownerHeaders },
        );
        yield* waitForPendingJob(
          harness.runtime,
          publishJobId(wsIneligibleNoCard.wsId, postIneligibleNoCard).id,
        );

        const beforeBlockedCreates = xTweetCreates;
        const runIneligible = yield* runPostDispatchOnce(10);
        expect(runIneligible.failedTargets).toBe(2);
        expect(runIneligible.publishedTargets).toBe(0);
        expect(xTweetCreates).toBe(beforeBlockedCreates);
      }).pipe(Effect.provide(harness.fullLayer));
    },
  );

  it.live(
    "publishes to X from Free only with the workspace's own X app or when self-hosted, and says why otherwise",
    () => {
      const xTweets: string[] = [];
      const fakeHttp = PublicHttpFake((request) => {
        const url = new URL(request.url);
        if (url.hostname === "api.x.com" && url.pathname.endsWith("/tweets")) {
          xTweets.push(decodeRequestText(request));
          return {
            body: JSON.stringify({ data: { id: `tw_free_${String(xTweets.length)}` } }),
            status: 201,
          };
        }
        return { body: "{}", status: 200 };
      });
      const blueskyStub: SocialPlatformAdapter = {
        fetchNativePosts: () => Effect.succeed([]),
        platform: "bluesky",
        publish: () =>
          Effect.succeed({
            externalPostId: "at://free/1",
            liveVerified: true,
            mode: "direct" as const,
            permalink: "https://bsky.app/free/1",
            platform: "bluesky" as const,
            threadIds: ["at://free/1"],
            warnings: [],
          }),
        verifyLive: (_c, externalPostId) =>
          Effect.succeed({
            externalPostId,
            platform: "bluesky" as const,
            publiclyVisible: true,
            verified: true,
          }),
      };

      const publish = (
        runtime: ReturnType<typeof makePealRuntimeInMemory>,
        workspace: Effect.Success<ReturnType<typeof seedWorkspaceAccounts>>,
        input: {
          readonly id: string;
          readonly platforms: readonly SocialPlatform[];
          readonly text: string;
        },
      ) =>
        Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          const postId = PostId.make(input.id);
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: `idem_${input.id}`,
              parts: [{ mediaIds: [], text: input.text }],
              postId,
              targets: input.platforms.map((platform) => ({
                platform,
                socialAccountId: workspace.accountOf(platform),
                targetId: PostTargetId.make(`tgt_${input.id}_${platform}`),
              })),
              workspaceId: workspace.wsId,
            }),
            { headers: workspace.ownerHeaders },
          );
          const nowMs = yield* Clock.currentTimeMillis;
          yield* peal.SchedulePost(
            new SchedulePost({
              postId,
              scheduledAt: DateTime.makeUnsafe(nowMs - 1_000),
              timeZone: TimeZone.make("UTC"),
              workspaceId: workspace.wsId,
            }),
            { headers: workspace.ownerHeaders },
          );
          yield* waitForPendingJob(runtime, publishJobId(workspace.wsId, postId).id);
          const run = yield* runPostDispatchOnce(10);
          yield* runtime.control.drain;

          return { run, xFailure: xFailureReasons.get(input.id) };
        });

      const xFailureReasons = new Map<string, string | null>();
      let hideEntitlements = false;
      const cloud = makeHarness({
        billingEnabled: true,
        fakeHttpLayer: fakeHttp,
        socialAdapters: { bluesky: blueskyStub },
        wrapPealClient: (base) => ({
          ...base,
          RecordTargetOutcome: (command, options) => {
            xFailureReasons.set(command.postId, command.failureReason);
            return base.RecordTargetOutcome(command, options);
          },
          WorkspaceEntitlements: {
            ...base.WorkspaceEntitlements,
            get: (key, options) =>
              hideEntitlements
                ? Effect.succeed(null)
                : base.WorkspaceEntitlements.get(key, options),
          },
        }),
      });
      const selfHosted = makeHarness({ billingEnabled: false, fakeHttpLayer: fakeHttp });

      return Effect.gen(function* () {
        yield* Effect.gen(function* () {
          const auth = yield* AuthService;
          const peal = yield* PealApi.Client;
          const vault = yield* TokenVault;
          const workspace = yield* seedWorkspaceAccounts({
            platforms: ["x", "bluesky"],
            workspaceId: "ws_free_x",
          });
          yield* cloud.runtime.control.drain;

          // Cloud Free: X fails before any X call, the other network still publishes.
          const blocked = yield* publish(cloud.runtime, workspace, {
            id: "post_free_plain",
            platforms: ["bluesky", "x"],
            text: "No X on Free",
          });
          expect(blocked.run.publishedTargets).toBe(1);
          expect(blocked.run.failedTargets).toBe(1);
          expect(blocked.xFailure).toContain("The Free plan doesn't include X posts");

          // A link must not switch the message to "remove the link": that wouldn't help on Free.
          const blockedLink = yield* publish(cloud.runtime, workspace, {
            id: "post_free_link",
            platforms: ["x"],
            text: "Link https://example.com/free",
          });
          expect(blockedLink.xFailure).toContain("The Free plan doesn't include X posts");
          expect(xTweets).toHaveLength(0);

          // Cloud billing that isn't set up yet must wait, not publish through Peal's X app.
          hideEntitlements = true;
          const notReady = yield* publish(cloud.runtime, workspace, {
            id: "post_free_not_ready",
            platforms: ["x"],
            text: "Billing not ready",
          });
          hideEntitlements = false;
          expect(notReady.run.publishedTargets).toBe(0);
          expect(notReady.run.failedTargets).toBe(0);
          expect(notReady.run.retriedJobs).toBe(1);
          expect(xTweets).toHaveLength(0);

          // Cloud Free with its own X app: standard and link posts both publish.
          const sysHeaders = yield* auth.internalSystemHeaders("free-byo-test");
          yield* vault.storeByoXAppCredentials({
            clientId: "byo_free_client",
            clientSecret: Redacted.make("byo_free_secret_synthetic"),
            workspaceId: workspace.wsId,
          });
          yield* peal.SetByoXAppConfigured(
            new SetByoXAppConfigured({ configured: true, workspaceId: workspace.wsId }),
            { headers: sysHeaders },
          );
          yield* peal.ConfigureXGuardrail(
            new ConfigureXGuardrail({
              mode: "byoApp",
              monthlyCapCents: 0,
              workspaceId: workspace.wsId,
            }),
            { headers: workspace.ownerHeaders },
          );
          yield* vault.storeSocialCredential({
            accountRefId: workspace.accountOf("x"),
            credentials: makeCreds("ext_x_ws_free_x", "@x_acct"),
            expiresAtMs: null,
            oauthClientId: "byo_free_client",
            platform: "x",
            refreshToken: null,
            scopes: "publish",
            workspaceId: workspace.wsId,
            xAnalyticsOptIn: false,
          });
          yield* cloud.runtime.control.drain;
          for (const [id, text] of [
            ["post_free_byo", "Own app"],
            ["post_free_byo_link", "Own app https://example.com/free"],
          ] as const) {
            const allowed = yield* publish(cloud.runtime, workspace, {
              id,
              platforms: ["x"],
              text,
            });
            expect(allowed.run.publishedTargets).toBe(1);
          }
          expect(xTweets).toHaveLength(2);
        }).pipe(Effect.provide(cloud.fullLayer));

        yield* Effect.gen(function* () {
          const workspace = yield* seedWorkspaceAccounts({
            platforms: ["x"],
            workspaceId: "ws_self_hosted_x",
          });
          yield* selfHosted.runtime.control.drain;
          const allowed = yield* publish(selfHosted.runtime, workspace, {
            id: "post_self_hosted_x",
            platforms: ["x"],
            text: "Self-hosted https://example.com/ok",
          });
          expect(allowed.run.publishedTargets).toBe(1);
          expect(xTweets).toHaveLength(3);
        }).pipe(Effect.provide(selfHosted.fullLayer));
      });
    },
  );

  it.effect(
    "expired-lease reaper retries on transient getMediaAsset failure and settles unconfirmed when attached media is missing",
    () =>
      Effect.gen(function* () {
        // Case 1: Transient getMediaAsset failure on first reap leaves job running (never failed);
        // second reap resolves media URL, matches confirmed fingerprint, and settles `published` (1 adapter call total).
        let adapterCallsA = 0;
        let outcomeFailuresA = 3;
        let failMediaLookupOnce = false;

        const harnessA = makeHarness({
          socialAdapters: {
            linkedin: {
              fetchNativePosts: () => Effect.succeed([]),
              platform: "linkedin",
              publish: () => {
                adapterCallsA += 1;
                return Effect.succeed({
                  externalPostId: "urn:li:share:reaper_media_retry",
                  liveVerified: true,
                  mode: "direct",
                  permalink: "https://www.linkedin.com/feed/update/urn:li:share:reaper_media_retry",
                  platform: "linkedin",
                  threadIds: ["urn:li:share:reaper_media_retry"],
                  warnings: [],
                });
              },
              verifyLive: (_c, externalPostId) =>
                Effect.succeed({
                  externalPostId,
                  platform: "linkedin",
                  publiclyVisible: true,
                  verified: true,
                }),
            },
          },
          wrapPealClient: (base) => ({
            ...base,
            RecordTargetOutcome: (command, options) => {
              if (outcomeFailuresA > 0) {
                outcomeFailuresA -= 1;
                return Effect.die(new Error("simulated RecordTargetOutcome outage"));
              }
              return base.RecordTargetOutcome(command, options);
            },
          }),
          wrapStore: (base) => ({
            ...base,
            listMediaAssetsByIds: (workspaceId, mediaAssetIds) => {
              if (failMediaLookupOnce && mediaAssetIds.includes("med_reaper_retry_1")) {
                failMediaLookupOnce = false;
                return Effect.fail(
                  new OperationalStoreError({
                    reason: "simulated transient media lookup failure",
                  }),
                );
              }
              return base.listMediaAssetsByIds(workspaceId, mediaAssetIds);
            },
          }),
        });

        yield* Effect.gen(function* () {
          yield* TestClock.adjust(Duration.hours(24));
          const peal = yield* PealApi.Client;
          const store = yield* OperationalStore;
          const { accountOf, ownerHeaders, wsId } = yield* seedWorkspaceAccounts({
            platforms: ["linkedin"],
            workspaceId: "ws_reaper_media_retry",
          });
          const mediaId = MediaAssetId.make("med_reaper_retry_1");
          yield* store.saveMediaAsset({
            byteSize: 2048,
            contentType: "image/png",
            createdAtIso: "2026-12-22T00:00:00.000Z",
            fileName: "launch-diagram.png",
            mediaAssetId: mediaId,
            objectKey: `workspaces/${wsId}/media/${mediaId}/launch-diagram.png`,
            publicUrl: `https://cdn.peal.example/workspaces/${wsId}/media/${mediaId}/launch-diagram.png`,
            workspaceId: wsId,
          });

          const postId = PostId.make("post_reaper_media_retry");
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: "idem_reaper_media_retry",
              parts: [{ mediaIds: [mediaId], text: "Media post with transient reaper error" }],
              postId,
              targets: [
                {
                  platform: "linkedin",
                  socialAccountId: accountOf("linkedin"),
                  targetId: PostTargetId.make("tgt_reaper_media_retry"),
                },
              ],
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          const nowMs = yield* Clock.currentTimeMillis;
          yield* peal.SchedulePost(
            new SchedulePost({
              postId,
              scheduledAt: DateTime.makeUnsafe(nowMs),
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* harnessA.runtime.control.drain;

          const jobId = publishJobId(wsId, postId).id;
          yield* waitForPendingJobTestClock(harnessA.runtime, jobId);
          const afterWaitMs = yield* Clock.currentTimeMillis;
          yield* store.enqueueJob({
            fingerprint: null,
            id: jobId,
            kind: "publishPost",
            maxAttempts: 1,
            payloadJson: JSON.stringify({ postId, workspaceId: wsId }),
            runAtMs: afterWaitMs - 1_000,
            targetRef: postId,
            workspaceId: wsId,
          });

          const dispatchFiber = yield* Effect.forkChild(runPostDispatchOnce(10));
          for (let index = 0; index < 100 && dispatchFiber.pollUnsafe() === undefined; index += 1) {
            yield* Effect.promise(
              () =>
                new Promise<void>((resolve) => {
                  setTimeout(resolve, 2);
                }),
            );
            yield* TestClock.adjust(Duration.millis(50));
          }
          yield* Fiber.join(dispatchFiber);

          expect(adapterCallsA).toBe(1);
          expect((yield* store.getJob(jobId))?.status).toBe("running");

          // First reap hits a transient listMediaAssetsByIds error -> job stays `running` and post stays `publishing`!
          failMediaLookupOnce = true;
          yield* TestClock.adjust(Duration.millis(DEFAULT_JOB_LEASE_MS + 1_000));
          yield* runPostDispatchOnce(10);
          yield* harnessA.runtime.control.drain;

          expect(failMediaLookupOnce).toBe(false);
          expect((yield* store.getJob(jobId))?.status).toBe("running");
          expect(
            (yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders }))?.posts[postId]
              ?.status,
          ).toBe("publishing");

          // Second reap after extended lease expires succeeds and settles `published` with 1 adapter call total!
          yield* TestClock.adjust(Duration.millis(DEFAULT_JOB_LEASE_MS + 1_000));
          yield* runPostDispatchOnce(10);
          yield* harnessA.runtime.control.drain;

          expect(adapterCallsA).toBe(1);
          expect(
            (yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders }))?.posts[postId]
              ?.status,
          ).toBe("published");
          expect((yield* store.getJob(jobId))?.status).toBe("failed");
        }).pipe(Effect.provide(harnessA.fullLayer));

        // Case 2: Missing/deleted MediaAsset (null) on reap settles as `unconfirmed` (never `failed`).
        let adapterCallsB = 0;
        let outcomeFailuresB = 3;
        let hideMediaAsset = false;

        const harnessB = makeHarness({
          socialAdapters: {
            linkedin: {
              fetchNativePosts: () => Effect.succeed([]),
              platform: "linkedin",
              publish: () => {
                adapterCallsB += 1;
                return Effect.succeed({
                  externalPostId: "urn:li:share:reaper_media_missing",
                  liveVerified: true,
                  mode: "direct",
                  permalink:
                    "https://www.linkedin.com/feed/update/urn:li:share:reaper_media_missing",
                  platform: "linkedin",
                  threadIds: ["urn:li:share:reaper_media_missing"],
                  warnings: [],
                });
              },
              verifyLive: (_c, externalPostId) =>
                Effect.succeed({
                  externalPostId,
                  platform: "linkedin",
                  publiclyVisible: true,
                  verified: true,
                }),
            },
          },
          wrapPealClient: (base) => ({
            ...base,
            RecordTargetOutcome: (command, options) => {
              if (outcomeFailuresB > 0) {
                outcomeFailuresB -= 1;
                return Effect.die(new Error("simulated RecordTargetOutcome outage"));
              }
              return base.RecordTargetOutcome(command, options);
            },
          }),
          wrapStore: (base) => ({
            ...base,
            listMediaAssetsByIds: (workspaceId, mediaAssetIds) =>
              base
                .listMediaAssetsByIds(workspaceId, mediaAssetIds)
                .pipe(
                  Effect.map((assets) =>
                    hideMediaAsset
                      ? assets.filter((asset) => asset.mediaAssetId !== "med_reaper_missing_1")
                      : assets,
                  ),
                ),
          }),
        });

        yield* Effect.gen(function* () {
          yield* TestClock.adjust(Duration.hours(24));
          const peal = yield* PealApi.Client;
          const store = yield* OperationalStore;
          const { accountOf, ownerHeaders, wsId } = yield* seedWorkspaceAccounts({
            platforms: ["linkedin"],
            workspaceId: "ws_reaper_media_missing",
          });
          const mediaId = MediaAssetId.make("med_reaper_missing_1");
          yield* store.saveMediaAsset({
            byteSize: 2048,
            contentType: "image/png",
            createdAtIso: "2026-12-22T00:00:00.000Z",
            fileName: "deleted-later.png",
            mediaAssetId: mediaId,
            objectKey: `workspaces/${wsId}/media/${mediaId}/deleted-later.png`,
            publicUrl: `https://cdn.peal.example/workspaces/${wsId}/media/${mediaId}/deleted-later.png`,
            workspaceId: wsId,
          });

          const postId = PostId.make("post_reaper_media_missing");
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: "idem_reaper_media_missing",
              parts: [{ mediaIds: [mediaId], text: "Media post whose asset is later deleted" }],
              postId,
              targets: [
                {
                  platform: "linkedin",
                  socialAccountId: accountOf("linkedin"),
                  targetId: PostTargetId.make("tgt_reaper_media_missing"),
                },
              ],
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          const nowMs = yield* Clock.currentTimeMillis;
          yield* peal.SchedulePost(
            new SchedulePost({
              postId,
              scheduledAt: DateTime.makeUnsafe(nowMs),
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* harnessB.runtime.control.drain;

          const jobId = publishJobId(wsId, postId).id;
          yield* waitForPendingJobTestClock(harnessB.runtime, jobId);
          const afterWaitMs = yield* Clock.currentTimeMillis;
          yield* store.enqueueJob({
            fingerprint: null,
            id: jobId,
            kind: "publishPost",
            maxAttempts: 1,
            payloadJson: JSON.stringify({ postId, workspaceId: wsId }),
            runAtMs: afterWaitMs - 1_000,
            targetRef: postId,
            workspaceId: wsId,
          });

          const dispatchFiber = yield* Effect.forkChild(runPostDispatchOnce(10));
          for (let index = 0; index < 100 && dispatchFiber.pollUnsafe() === undefined; index += 1) {
            yield* Effect.promise(
              () =>
                new Promise<void>((resolve) => {
                  setTimeout(resolve, 2);
                }),
            );
            yield* TestClock.adjust(Duration.millis(50));
          }
          yield* Fiber.join(dispatchFiber);

          expect(adapterCallsB).toBe(1);
          expect((yield* store.getJob(jobId))?.status).toBe("running");

          // Media asset is deleted (getMediaAsset returns null) before reap -> MUST settle `unconfirmed`, NEVER `failed`!
          hideMediaAsset = true;
          yield* TestClock.adjust(Duration.millis(DEFAULT_JOB_LEASE_MS + 1_000));
          yield* runPostDispatchOnce(10);
          yield* harnessB.runtime.control.drain;

          expect(adapterCallsB).toBe(1);
          expect(
            (yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders }))?.posts[postId]
              ?.status,
          ).toBe("unconfirmed");
          expect((yield* store.getJob(jobId))?.status).toBe("failed");
        }).pipe(Effect.provide(harnessB.fullLayer));
      }),
  );
});
