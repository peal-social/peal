import { describe, expect, it } from "@effect/vitest";
import {
  ApprovePostResponseDto,
  ConnectSocialAccount,
  CreatePost,
  CreateWorkspace,
  InitiateMediaUploadDto,
  MarkMediaReady,
  MediaReadyDto,
  PealApi,
  RecordTargetOutcome,
  ReserveMediaUpload,
  RetryPostTargetResponseDto,
  SchedulePost,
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
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import type {
  PublishPostInput,
  SocialMediaAttachment,
} from "../src/adapters/social/SocialAdapter.ts";
import { SocialAdapterError, SocialAdapterRegistry } from "../src/adapters/social/SocialAdapter.ts";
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
import { makeMemoryPlatformStore, PlatformStore } from "../src/db/PlatformStore.ts";
import { syncDomainCommandPayload } from "../src/http/DomainSync.ts";
import { PealServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory, resolveMediaPublicUrl } from "../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { makeAdExecutorMemory, makePealRuntimeInMemory } from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { publishJobId, publishTargetRetryJobId } from "../src/workers/JobIds.ts";
import { PublishDispatcherLive, runPostDispatchOnce } from "../src/workers/PostDispatchWorker.ts";

interface PublishCallRecord {
  readonly externalAccountId: string;
  readonly media: readonly SocialMediaAttachment[];
  readonly platform: SocialPlatform;
  readonly text: string;
}

const ErrorEnvelopeSchema = Schema.Struct({
  error: Schema.Struct({
    code: Schema.String,
    message: Schema.String,
    retryable: Schema.Boolean,
  }),
});

const InitiateMediaEnvelope = Schema.Struct({ data: InitiateMediaUploadDto });
const MediaReadyEnvelope = Schema.Struct({ data: MediaReadyDto });
const ApproveEnvelope = Schema.Struct({ data: ApprovePostResponseDto });
const RetryTargetEnvelope = Schema.Struct({ data: RetryPostTargetResponseDto });

type TestSocialAdapter = ReturnType<SocialAdapterRegistry["Service"]["get"]>;

const makeTestAdapter = (
  platform: SocialPlatform,
  onPublish: (input: PublishPostInput) => Effect.Effect<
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
): TestSocialAdapter => ({
  fetchNativePosts: () => Effect.succeed([]),
  platform,
  publish: onPublish,
  verifyLive: (_credentials, externalPostId) =>
    Effect.succeed({
      externalPostId,
      platform,
      publiclyVisible: true,
      verified: true,
    }),
});

const makeHarness = (options?: {
  readonly onPublish?: (
    platform: SocialPlatform,
    input: PublishPostInput,
  ) => Effect.Effect<void, SocialAdapterError>;
  readonly wrapPealClient?: (
    base: (typeof PealApi.Client)["Service"],
  ) => (typeof PealApi.Client)["Service"];
  readonly wrapStore?: (base: OperationalStoreShape) => OperationalStoreShape;
}) => {
  const calls: PublishCallRecord[] = [];
  const runtime = makePealRuntimeInMemory();

  const adapterFor = (platform: SocialPlatform): TestSocialAdapter =>
    makeTestAdapter(platform, (input) =>
      Effect.gen(function* () {
        if (options?.onPublish !== undefined) {
          yield* options.onPublish(platform, input);
        }

        calls.push({
          externalAccountId: input.credentials.externalAccountId,
          media: [...input.media],
          platform,
          text: input.text,
        });
        return {
          externalPostId: `ext_${platform}_${String(calls.length)}`,
          liveVerified: true,
          mode: "direct" as const,
          permalink: `https://${platform}.example/posts/${String(calls.length)}`,
          platform,
          threadIds: [],
          warnings: [],
        };
      }),
    );

  const registryLayer = Layer.succeed(SocialAdapterRegistry, {
    all: [],
    get: adapterFor,
  });

  const wrapStore = options?.wrapStore;
  const storeLayer =
    wrapStore !== undefined
      ? Layer.effect(
          OperationalStore,
          Effect.map(OperationalStore, (base) => wrapStore(base)),
        ).pipe(Layer.provide(OperationalStoreMemory))
      : OperationalStoreMemory;

  const platformStoreLayer = Layer.effect(PlatformStore, makeMemoryPlatformStore);

  const core = Layer.mergeAll(
    PublicHttpFake(() => ({ body: "{}", status: 200 })),
    AuthServiceMemory,
    storeLayer,
    platformStoreLayer,
    MediaStorageMemory,
    MailerMemory,
    PostHogServiceMemory,
    registryLayer,
    ServerConfigTest({
      apiUrl: "https://api.peal.example",
      appUrl: "https://app.peal.example",
    }),
  );

  const infra = Layer.mergeAll(core, TokenVaultLive.pipe(Layer.provide(core)));

  const externals = Layer.mergeAll(
    SessionLive,
    ErasureNotifierLive,
    ReconnectAlertsLive,
    makePaymentProviderMemory().layer,
    PublishDispatcherLive,
    makeAdExecutorMemory().layer,
  ).pipe(Layer.provide(infra));

  const domainBase = runtime.layer.pipe(Layer.provide(externals));
  const wrapPealClient = options?.wrapPealClient;
  const domainLayer =
    wrapPealClient !== undefined
      ? Layer.mergeAll(
          domainBase,
          Layer.effect(
            PealApi.Client,
            Effect.map(PealApi.Client, (base) => wrapPealClient(base)),
          ).pipe(Layer.provide(domainBase)),
        )
      : domainBase;

  const fullLayer = Layer.mergeAll(infra, externals, domainLayer);

  const buildWithHttp = Effect.gen(function* () {
    const sharedCtx = yield* Layer.build(fullLayer);
    const sharedLayer = Layer.succeedContext(sharedCtx);
    const httpLayer = PealServerRoutes.pipe(Layer.provide(sharedLayer));
    const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, { disableLogger: true });
    yield* Effect.addFinalizer(() => Effect.promise(dispose));

    return { handler, sharedLayer };
  });

  return { buildWithHttp, calls, fullLayer, runtime };
};

const waitForJob = (
  runtime: ReturnType<typeof makePealRuntimeInMemory>,
  jobId: string,
  useTestClock = false,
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
      if (useTestClock) {
        yield* TestClock.adjust("5 millis");
      } else {
        yield* Effect.sleep(Duration.millis(5));
      }
      yield* runtime.control.drain;
      job = yield* store.getJob(jobId);
    }

    return job;
  });

const seedWorkspaceWithTwoAccounts = (input: {
  readonly ownerId?: string;
  readonly workspaceId: string;
}) =>
  Effect.gen(function* () {
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;
    const vault = yield* TokenVault;

    const wsId = WorkspaceId.make(input.workspaceId);
    const ownerId = UserId.make(input.ownerId ?? `usr_${input.workspaceId}`);
    const socA = SocialAccountId.make(`soc_a_${input.workspaceId}`);
    const socB = SocialAccountId.make(`soc_b_${input.workspaceId}`);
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

    for (const [socId, extId] of [
      [socA, `ext_a_${input.workspaceId}`],
      [socB, `ext_b_${input.workspaceId}`],
    ] as const) {
      yield* peal.ConnectSocialAccount(
        new ConnectSocialAccount({
          displayName: extId,
          externalAccountId: extId,
          handle: `@${extId}`,
          loginKind: null,
          platform: "bluesky",
          socialAccountId: socId,
          tokenExpiresAt: null,
          vaultRef: `vault:${input.workspaceId}:${socId}`,
          workspaceId: wsId,
        }),
        { headers: ownerHeaders },
      );
      yield* vault.storeSocialCredential({
        accountRefId: socId,
        credentials: {
          accessToken: Redacted.make(`tok_${socId}`),
          externalAccountId: extId,
          handle: `@${extId}`,
          serviceUrl: "https://bsky.social",
        },
        expiresAtMs: null,
        platform: "bluesky",
        refreshToken: null,
        scopes: "publish",
        workspaceId: input.workspaceId,
        xAnalyticsOptIn: false,
      });
    }

    return { ownerHeaders, ownerId, ownerToken, socA, socB, wsId };
  });

describe("PR-08b: Partial-failure target preservation, media persistence & REST post actions", () => {
  describe("Finding 1: Retrying a partially failed post never duplicates or freezes settled targets", () => {
    const runPartialRetryCase = (label: string, delayHours: number, editBeforeRetry: boolean) =>
      it.effect(label, () => {
        let failB = true;
        const harness = makeHarness({
          onPublish: (platform, input) => {
            if (input.credentials.externalAccountId.startsWith("ext_b_") && failB) {
              return Effect.fail(
                new SocialAdapterError({
                  kind: "content_rejected",
                  platform,
                  reason: "422 rejected on B",
                }),
              );
            }
            return Effect.void;
          },
        });

        return Effect.gen(function* () {
          yield* TestClock.adjust("100 hours");
          const peal = yield* PealApi.Client;
          const wsSuffix = `${String(delayHours)}h_${editBeforeRetry ? "edit" : "noedit"}`;
          const { ownerHeaders, socA, socB, wsId } = yield* seedWorkspaceWithTwoAccounts({
            workspaceId: `ws_partial_${wsSuffix}`,
          });

          const postId = PostId.make(`post_partial_${wsSuffix}`);
          const tgtA = PostTargetId.make("tgt_a");
          const tgtB = PostTargetId.make("tgt_b");
          const targets = [
            { platform: "bluesky" as const, socialAccountId: socA, targetId: tgtA },
            { platform: "bluesky" as const, socialAccountId: socB, targetId: tgtB },
          ];
          const parts = [{ mediaIds: [], text: "Multi-target launch announcement" }];

          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: `idem_${wsSuffix}`,
              parts,
              postId,
              targets,
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );

          const scheduleNow = Effect.gen(function* () {
            const now = yield* DateTime.now;
            yield* peal.SchedulePost(
              new SchedulePost({
                postId,
                scheduledAt: now,
                timeZone: TimeZone.make("UTC"),
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* waitForJob(harness.runtime, publishJobId(wsId, postId).id, true);
            yield* TestClock.adjust("1 minute");
          });

          // Round 1: target A publishes, target B fails permanently -> partialFailure
          yield* scheduleNow;
          const round1 = yield* runPostDispatchOnce(10);
          expect(round1.publishedTargets).toBe(1);
          expect(round1.failedTargets).toBe(1);
          yield* harness.runtime.control.drain;

          const viewAfterR1 = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
          expect(viewAfterR1?.posts[postId]?.status).toBe("partialFailure");
          expect(
            viewAfterR1?.posts[postId]?.targets?.find((target) => target.targetId === tgtA)?.status,
          ).toBe("published");
          expect(
            viewAfterR1?.posts[postId]?.targets?.find((target) => target.targetId === tgtB)?.status,
          ).toBe("failed");

          // Advance clock (within 23h OR past 23h fingerprint TTL) and allow target B to succeed
          yield* TestClock.adjust(Duration.hours(delayHours));
          failB = false;

          if (editBeforeRetry) {
            yield* peal.UpdatePost(
              new UpdatePost({
                parts: [{ mediaIds: [], text: "Updated copy for target B" }],
                postId,
                targets,
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* harness.runtime.control.drain;
            const viewAfterEdit = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
            expect(viewAfterEdit?.posts[postId]?.status).toBe("draft");
            expect(
              viewAfterEdit?.posts[postId]?.targets?.find((target) => target.targetId === tgtA)
                ?.status,
            ).toBe("published");
            expect(
              viewAfterEdit?.posts[postId]?.targets?.find((target) => target.targetId === tgtB)
                ?.status,
            ).toBe("pending");
          }

          // Round 2: reschedule and dispatch -> ONLY target B publishes, target A is NEVER duplicated, post settles to "published"
          yield* scheduleNow;
          const round2 = yield* runPostDispatchOnce(10);
          expect(round2.publishedTargets).toBe(1);
          expect(round2.deduplicatedTargets).toBe(1);
          expect(round2.failedTargets).toBe(0);
          yield* harness.runtime.control.drain;

          const viewAfterR2 = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
          expect(viewAfterR2?.posts[postId]?.status).toBe("published");
          expect(
            viewAfterR2?.posts[postId]?.targets?.find((target) => target.targetId === tgtA)?.status,
          ).toBe("published");
          expect(
            viewAfterR2?.posts[postId]?.targets?.find((target) => target.targetId === tgtB)?.status,
          ).toBe("published");

          const callsA = harness.calls.filter((call) =>
            call.externalAccountId.startsWith("ext_a_"),
          );
          const callsB = harness.calls.filter((call) =>
            call.externalAccountId.startsWith("ext_b_"),
          );
          expect(callsA).toHaveLength(1);
          expect(callsB).toHaveLength(1);
        }).pipe(Effect.provide(harness.fullLayer));
      });

    runPartialRetryCase("retries after 24h (>23h expired fingerprint) without edit", 24, false);
    runPartialRetryCase(
      "retries within 1h via UpdatePost + SchedulePost without freezing",
      1,
      true,
    );
    runPartialRetryCase(
      "retries after 24h via UpdatePost + SchedulePost without duplicating",
      24,
      true,
    );

    it.effect(
      "recovers pre-migration view without per-target status on attempt 1 when confirmed or unconfirmed same-post fingerprint exists",
      () => {
        const harness = makeHarness({
          wrapPealClient: (base) => ({
            ...base,
            WorkspacePosts: {
              ...base.WorkspacePosts,
              get: (key, options) =>
                base.WorkspacePosts.get(key, options).pipe(
                  Effect.map((view) => {
                    if (view === null) {
                      return null;
                    }
                    const strippedPosts = Record.map(view.posts, (summary) => ({
                      ...summary,
                      ...(summary.targets !== undefined
                        ? {
                            targets: summary.targets.map(({ status: _omitted, ...rest }) => rest),
                          }
                        : {}),
                    }));
                    return { ...view, posts: strippedPosts };
                  }),
                ),
            },
          }),
        });

        return Effect.gen(function* () {
          yield* TestClock.adjust("100 hours");
          const peal = yield* PealApi.Client;
          const store = yield* OperationalStore;
          const { ownerHeaders, socA, wsId } = yield* seedWorkspaceWithTwoAccounts({
            workspaceId: "ws_premig_fp",
          });

          // Case A: confirmed same-post fingerprint on attempt 1 recovers "published" instead of freezing
          const confirmedPostId = PostId.make("post_premig_confirmed");
          const confirmedTargetId = PostTargetId.make("tgt_premig_c");
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: "idem_premig_c",
              parts: [{ mediaIds: [], text: "Confirmed pre-migration recovery" }],
              postId: confirmedPostId,
              targets: [
                { platform: "bluesky", socialAccountId: socA, targetId: confirmedTargetId },
              ],
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );

          // Pre-seed confirmed fingerprint as if a prior attempt published and crashed before RecordTargetOutcome
          const now = yield* DateTime.now;
          yield* peal.SchedulePost(
            new SchedulePost({
              postId: confirmedPostId,
              scheduledAt: now,
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* waitForJob(harness.runtime, publishJobId(wsId, confirmedPostId).id, true);
          yield* TestClock.adjust("1 minute");

          // Dispatch once normally to get confirmed fingerprint, then create a fresh reschedule job with attempts=0
          const firstRun = yield* runPostDispatchOnce(10);
          expect(firstRun.publishedTargets).toBe(1);
          expect(harness.calls).toHaveLength(1);
          yield* harness.runtime.control.drain;

          // Case B: simulate attempt 1 hitting confirmed fingerprint while post is still scheduled (not yet published in aggregate)
          const post2Id = PostId.make("post_premig_c2");
          const tgt2Id = PostTargetId.make("tgt_premig_c2");
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: "idem_premig_c2",
              parts: [{ mediaIds: [], text: "Confirmed attempt-1 recovery" }],
              postId: post2Id,
              targets: [{ platform: "bluesky", socialAccountId: socA, targetId: tgt2Id }],
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );

          const { computePublishFingerprint } = yield* Effect.promise(
            () => import("../src/workers/PostDispatchWorker.ts"),
          );
          const fp2 = yield* computePublishFingerprint({
            mediaUrls: [],
            platform: "bluesky",
            socialAccountId: socA,
            text: "Confirmed attempt-1 recovery",
            workspaceId: wsId,
          });
          yield* store.checkAndRecordFingerprint({
            fingerprint: fp2,
            postId: post2Id,
            targetId: tgt2Id,
            ttlMs: 23 * 60 * 60 * 1000,
            workspaceId: wsId,
          });
          yield* store.confirmPublishFingerprint({
            workspaceId: wsId,
            accountRefId: socA,
            fingerprint: fp2,
          });

          yield* peal.SchedulePost(
            new SchedulePost({
              postId: post2Id,
              scheduledAt: yield* DateTime.now,
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* waitForJob(harness.runtime, publishJobId(wsId, post2Id).id, true);
          yield* TestClock.adjust("1 minute");

          const recoverRun = yield* runPostDispatchOnce(10);
          expect(recoverRun.deduplicatedTargets).toBe(1);
          expect(recoverRun.completedJobs).toBe(1);
          expect(harness.calls).toHaveLength(1);
          yield* harness.runtime.control.drain;

          const post2View = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
          expect(post2View?.posts[post2Id]?.status).toBe("published");

          // Case C: unconfirmed same-post fingerprint on attempt 1 settles to "unconfirmed" instead of freezing
          const post3Id = PostId.make("post_premig_unconf");
          const tgt3Id = PostTargetId.make("tgt_premig_u");
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: "idem_premig_u",
              parts: [{ mediaIds: [], text: "Unconfirmed attempt-1 recovery" }],
              postId: post3Id,
              targets: [{ platform: "bluesky", socialAccountId: socA, targetId: tgt3Id }],
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          const fp3 = yield* computePublishFingerprint({
            mediaUrls: [],
            platform: "bluesky",
            socialAccountId: socA,
            text: "Unconfirmed attempt-1 recovery",
            workspaceId: wsId,
          });
          yield* store.checkAndRecordFingerprint({
            fingerprint: fp3,
            postId: post3Id,
            targetId: tgt3Id,
            ttlMs: 23 * 60 * 60 * 1000,
            workspaceId: wsId,
          });

          yield* peal.SchedulePost(
            new SchedulePost({
              postId: post3Id,
              scheduledAt: yield* DateTime.now,
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* waitForJob(harness.runtime, publishJobId(wsId, post3Id).id, true);
          yield* TestClock.adjust("1 minute");

          const unconfRun = yield* runPostDispatchOnce(10);
          expect(unconfRun.deduplicatedTargets).toBe(1);
          expect(unconfRun.failedTargets).toBe(1);
          yield* harness.runtime.control.drain;

          const post3View = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
          expect(post3View?.posts[post3Id]?.status).toBe("unconfirmed");
        }).pipe(Effect.provide(harness.fullLayer));
      },
    );
  });

  describe("Finding 2: Media uploaded via /v1 or MCP persists to OperationalStore and missing/unreadable media never publishes text-only", () => {
    it.live(
      "persists MediaAsset on /v1 single-PUT and multipart completeMediaUpload (and reverts on transient store failure) so PostDispatchWorker attaches media",
      () => {
        let failNextMediaSave = false;
        const harness = makeHarness({
          wrapStore: (base) => ({
            ...base,
            saveMediaAsset: (record) => {
              if (failNextMediaSave) {
                failNextMediaSave = false;
                return Effect.fail(new OperationalStoreError({ reason: "transient db write err" }));
              }
              return base.saveMediaAsset(record);
            },
          }),
        });

        return Effect.gen(function* () {
          const { handler, sharedLayer } = yield* harness.buildWithHttp;
          yield* Effect.gen(function* () {
            const auth = yield* AuthService;
            const peal = yield* PealApi.Client;
            const store = yield* OperationalStore;
            const { ownerHeaders, ownerId, socA, wsId } = yield* seedWorkspaceWithTwoAccounts({
              workspaceId: "ws_v1_media",
            });

            yield* auth.registerApiKey({
              apiKeyId: ApiKeyId.make("key_v1_media"),
              revoked: false,
              role: "owner",
              scopes: ["workspace:read", "workspace:write", "workspace:publish"],
              secret: "sk_test_synthetic_v1_media",
              userId: ownerId,
              workspaceId: wsId,
            });

            const apiHeaders = {
              authorization: "Bearer sk_test_synthetic_v1_media",
              "content-type": "application/json",
            };

            // 1. Initiate single-PUT upload
            const initRes = yield* Effect.promise(() =>
              handler(
                new Request("https://api.peal.example/v1/media/uploads", {
                  body: JSON.stringify({
                    byteSize: 2048,
                    fileName: "launch-photo.png",
                    mimeType: "image/png",
                  }),
                  headers: apiHeaders,
                  method: "POST",
                }),
              ),
            );
            expect(initRes.status).toBe(200);
            const initJson = yield* Effect.promise(() => initRes.json());
            const initBody = Schema.decodeUnknownSync(InitiateMediaEnvelope)(initJson);
            const singleMediaId = initBody.data.mediaId;

            // Transient saveMediaAsset failure returns 503 and reverts single-PUT session to "open"
            failNextMediaSave = true;
            const failedCompleteRes = yield* Effect.promise(() =>
              handler(
                new Request(`https://api.peal.example/v1/media/uploads/${singleMediaId}/complete`, {
                  body: JSON.stringify({}),
                  headers: apiHeaders,
                  method: "POST",
                }),
              ),
            );
            expect(failedCompleteRes.status).toBe(503);

            // Retry completeMediaUpload succeeds and persists MediaAsset row
            const completeRes = yield* Effect.promise(() =>
              handler(
                new Request(`https://api.peal.example/v1/media/uploads/${singleMediaId}/complete`, {
                  body: JSON.stringify({}),
                  headers: apiHeaders,
                  method: "POST",
                }),
              ),
            );
            expect(completeRes.status).toBe(200);
            const completeJson = yield* Effect.promise(() => completeRes.json());
            const completed = Schema.decodeUnknownSync(MediaReadyEnvelope)(completeJson);
            expect(completed.data.status).toBe("ready");

            const storedSingle = yield* store.getMediaAsset(wsId, singleMediaId);
            expect(storedSingle).not.toBeNull();
            expect(storedSingle?.fileName).toBe("launch-photo.png");
            expect(storedSingle?.contentType).toBe("image/png");
            expect(storedSingle?.byteSize).toBe(2048);
            expect(storedSingle?.publicUrl).toBe(initBody.data.publicUrl);

            // 2. Initiate + complete S3 multipart upload
            const initMultiRes = yield* Effect.promise(() =>
              handler(
                new Request("https://api.peal.example/v1/media/uploads", {
                  body: JSON.stringify({
                    byteSize: 12 * 1024 * 1024,
                    fileName: "demo-clip.mp4",
                    mimeType: "video/mp4",
                    multipart: true,
                  }),
                  headers: apiHeaders,
                  method: "POST",
                }),
              ),
            );
            expect(initMultiRes.status).toBe(200);
            const multiInitJson = yield* Effect.promise(() => initMultiRes.json());
            const multiInit = Schema.decodeUnknownSync(InitiateMediaEnvelope)(multiInitJson);

            const completeMultiRes = yield* Effect.promise(() =>
              handler(
                new Request(
                  `https://api.peal.example/v1/media/uploads/${multiInit.data.mediaId}/complete`,
                  {
                    body: JSON.stringify({
                      parts: [{ etag: '"etag-part-1"', partNumber: 1 }],
                    }),
                    headers: apiHeaders,
                    method: "POST",
                  },
                ),
              ),
            );
            expect(completeMultiRes.status).toBe(200);
            const storedMulti = yield* store.getMediaAsset(wsId, multiInit.data.mediaId);
            expect(storedMulti).not.toBeNull();
            expect(storedMulti?.fileName).toBe("demo-clip.mp4");
            expect(storedMulti?.contentType).toBe("video/mp4");
            expect(storedMulti?.byteSize).toBe(12 * 1024 * 1024);

            // 3. Publish post referencing the /v1-uploaded mediaId -> PostDispatchWorker MUST attach it!
            const postId = PostId.make("post_v1_media_1");
            yield* peal.CreatePost(
              new CreatePost({
                idempotencyKey: "idem_v1_media_1",
                parts: [
                  {
                    mediaIds: [MediaAssetId.make(singleMediaId)],
                    text: "Post with REST-uploaded photo",
                  },
                ],
                postId,
                targets: [
                  {
                    platform: "bluesky",
                    socialAccountId: socA,
                    targetId: PostTargetId.make("tgt_v1_media_1"),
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
            yield* waitForJob(harness.runtime, publishJobId(wsId, postId).id);

            const summary = yield* runPostDispatchOnce(10);
            expect(summary.publishedTargets).toBe(1);
            expect(harness.calls).toHaveLength(1);
            expect(harness.calls[0]?.media).toHaveLength(1);
            expect(harness.calls[0]?.media[0]?.url).toBe(
              `https://cdn.peal.example/${initBody.data.objectKey}`,
            );
            expect(harness.calls[0]?.media[0]?.mimeType).toBe("image/png");
            expect(harness.calls[0]?.media[0]?.byteSize).toBe(2048);
          }).pipe(Effect.provide(sharedLayer));
        }).pipe(Effect.scoped);
      },
    );

    it.live(
      "persists MediaAsset on domain ReserveMediaUpload + MarkMediaReady (MCP/RPC path) without clobbering pre-existing URLs and delivers attachment on publish",
      () => {
        const harness = makeHarness();

        return Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          const store = yield* OperationalStore;
          const { ownerHeaders, socA, wsId } = yield* seedWorkspaceWithTwoAccounts({
            workspaceId: "ws_mcp_media",
          });

          const mediaId = MediaAssetId.make("med_mcp_01");
          const storageKey = `workspaces/${wsId}/media/${mediaId}/diagram.png`;

          // 1. ReserveMediaUpload + MarkMediaReady via domain client (same path as MCP / /rpc / /v1/ReserveMediaUpload)
          yield* peal.ReserveMediaUpload(
            new ReserveMediaUpload({
              byteSize: 4096,
              contentType: "image/png",
              fileName: "diagram.png",
              mediaId,
              storageKey,
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );

          const afterReserve = yield* store.getMediaAsset(wsId, mediaId);
          expect(afterReserve).not.toBeNull();
          expect(afterReserve?.createdAtIso).toMatch(/^\d{4}-\d{2}-\d{2}T/);
          expect(afterReserve?.fileName).toBe("diagram.png");
          expect(afterReserve?.contentType).toBe("image/png");
          expect(afterReserve?.byteSize).toBe(4096);
          expect(afterReserve?.objectKey).toBe(storageKey);
          expect(afterReserve?.publicUrl).toBe(`https://cdn.peal.example/${storageKey}`);

          yield* peal.MarkMediaReady(
            new MarkMediaReady({
              byteSize: 4120,
              durationMs: null,
              height: 720,
              mediaId,
              sha256: "sha256_synthetic_diagram",
              width: 1280,
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );

          // The size from the start of the upload stands, because publishing sets memory aside by it.
          const afterReady = yield* store.getMediaAsset(wsId, mediaId);
          expect(afterReady?.byteSize).toBe(4096);
          expect(afterReady?.publicUrl).toBe(`https://cdn.peal.example/${storageKey}`);

          // Pre-registered local URL is preserved across ReserveMediaUpload sync
          const preRegId = MediaAssetId.make("med_prereg_01");
          const preRegUrl = `/api/media/local/${wsId}/${preRegId}?exp=999999&sig=abc`;
          yield* store.saveMediaAsset({
            byteSize: 512,
            contentType: "image/jpeg",
            createdAtIso: "2026-12-20T00:00:00.000Z",
            fileName: "pre.jpg",
            mediaAssetId: preRegId,
            objectKey: `workspaces/${wsId}/media/${preRegId}/pre.jpg`,
            publicUrl: preRegUrl,
            workspaceId: wsId,
          });
          yield* syncDomainCommandPayload({
            commandName: "ReserveMediaUpload",
            payload: {
              byteSize: 512,
              contentType: "image/jpeg",
              fileName: "pre.jpg",
              mediaId: preRegId,
              storageKey: `workspaces/${wsId}/media/${preRegId}/pre.jpg`,
              workspaceId: wsId,
            },
            version: 1,
          });
          const preserved = yield* store.getMediaAsset(wsId, preRegId);
          expect(preserved?.publicUrl).toBe(preRegUrl);
          expect(preserved?.createdAtIso).toBe("2026-12-20T00:00:00.000Z");

          // MarkMediaReady for an unknown asset logs a warning and returns cleanly without throwing
          yield* syncDomainCommandPayload({
            commandName: "MarkMediaReady",
            payload: {
              byteSize: 100,
              durationMs: null,
              height: null,
              mediaId: "med_missing_sync",
              sha256: "sha256_missing",
              width: null,
              workspaceId: wsId,
            },
            version: 1,
          });

          // Verify resolveMediaPublicUrl across CDN, private S3, endpoint-only, and local configs
          expect(
            resolveMediaPublicUrl(
              {
                apiUrl: "https://api.peal.example",
                s3AccessKeyId: Option.none(),
                s3Bucket: "bkt",
                s3Endpoint: Option.none(),
                s3PublicBaseUrl: Option.some("https://media.peal.example/"),
                s3Region: "auto",
                s3SecretAccessKey: Option.none(),
              },
              {
                mediaAssetId: "med_1",
                storageKey: "workspaces/ws/media/med_1/a.png",
                workspaceId: "ws",
              },
            ),
          ).toBe("https://media.peal.example/workspaces/ws/media/med_1/a.png");

          expect(
            resolveMediaPublicUrl(
              {
                apiUrl: "https://api.peal.example/",
                s3AccessKeyId: Option.some(Redacted.make("ak")),
                s3Bucket: "bkt",
                s3Endpoint: Option.none(),
                s3PublicBaseUrl: Option.none(),
                s3Region: "auto",
                s3SecretAccessKey: Option.some(Redacted.make("sk")),
              },
              {
                mediaAssetId: "med_1",
                storageKey: "workspaces/ws/media/med_1/a.png",
                workspaceId: "ws",
              },
            ),
          ).toBe("https://api.peal.example/api/media/view/ws/med_1");

          expect(
            resolveMediaPublicUrl(
              {
                apiUrl: "https://api.peal.example",
                s3AccessKeyId: Option.none(),
                s3Bucket: "bkt",
                s3Endpoint: Option.some("https://s3.internal.example/"),
                s3PublicBaseUrl: Option.none(),
                s3Region: "auto",
                s3SecretAccessKey: Option.none(),
              },
              {
                mediaAssetId: "med_1",
                storageKey: "workspaces/ws/media/med_1/a.png",
                workspaceId: "ws",
              },
            ),
          ).toBe("https://s3.internal.example/bkt/workspaces/ws/media/med_1/a.png");

          expect(
            resolveMediaPublicUrl(
              {
                apiUrl: "https://api.peal.example",
                s3AccessKeyId: Option.none(),
                s3Bucket: "bkt",
                s3Endpoint: Option.none(),
                s3PublicBaseUrl: Option.none(),
                s3Region: "auto",
                s3SecretAccessKey: Option.none(),
              },
              {
                mediaAssetId: "med_1",
                storageKey: "workspaces/ws/media/med_1/a.png",
                workspaceId: "ws",
              },
            ),
          ).toBe("https://cdn.peal.local/workspaces/ws/media/med_1/a.png");

          // 2. Publish post referencing the MCP-registered mediaId -> adapter receives attachment!
          const postId = PostId.make("post_mcp_media_1");
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: "idem_mcp_media_1",
              parts: [{ mediaIds: [mediaId], text: "Published with MCP-registered media" }],
              postId,
              targets: [
                {
                  platform: "bluesky",
                  socialAccountId: socA,
                  targetId: PostTargetId.make("tgt_mcp_media_1"),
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
          yield* waitForJob(harness.runtime, publishJobId(wsId, postId).id);

          const summary = yield* runPostDispatchOnce(10);
          expect(summary.publishedTargets).toBe(1);
          expect(harness.calls).toHaveLength(1);
          expect(harness.calls[0]?.media).toHaveLength(1);
          expect(harness.calls[0]?.media[0]?.byteSize).toBe(4096);
          expect(harness.calls[0]?.media[0]?.url).toBe(`https://cdn.peal.example/${storageKey}`);
        }).pipe(Effect.provide(harness.fullLayer));
      },
    );

    it.live(
      "fails target permanently when media is missing (never publishes text-only) and retries on transient getMediaAsset store error",
      () => {
        let failMediaRead = false;
        const harness = makeHarness({
          wrapStore: (base) => ({
            ...base,
            listMediaAssetsByIds: (workspaceId, mediaAssetIds) => {
              if (failMediaRead) {
                return Effect.fail(new OperationalStoreError({ reason: "connection reset" }));
              }
              return base.listMediaAssetsByIds(workspaceId, mediaAssetIds);
            },
          }),
        });

        return Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          const store = yield* OperationalStore;
          const { ownerHeaders, socA, wsId } = yield* seedWorkspaceWithTwoAccounts({
            workspaceId: "ws_missing_media",
          });

          const goneMediaIds = ["med_gone_1", "med_gone_a", "med_gone_b"];
          yield* Effect.forEach(
            goneMediaIds,
            (mediaAssetId) =>
              store.saveMediaAsset({
                byteSize: 1024,
                contentType: "image/png",
                createdAtIso: "2026-12-20T00:00:00.000Z",
                fileName: "gone.png",
                mediaAssetId,
                objectKey: `workspaces/${wsId}/media/${mediaAssetId}/gone.png`,
                publicUrl: `https://cdn.peal.local/workspaces/${wsId}/media/${mediaAssetId}/gone.png`,
                workspaceId: wsId,
              }),
            { concurrency: 1 },
          );

          // 1. Media deleted after the post was written -> fails target, ZERO adapter publish calls!
          const missingPostId = PostId.make("post_missing_media_1");
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: "idem_missing_media_1",
              parts: [{ mediaIds: [MediaAssetId.make("med_gone_1")], text: "Look at this photo" }],
              postId: missingPostId,
              targets: [
                {
                  platform: "bluesky",
                  socialAccountId: socA,
                  targetId: PostTargetId.make("tgt_missing_1"),
                },
              ],
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* store.deleteMediaAsset(wsId, "med_gone_1");
          const nowMs = yield* Clock.currentTimeMillis;
          yield* peal.SchedulePost(
            new SchedulePost({
              postId: missingPostId,
              scheduledAt: DateTime.makeUnsafe(nowMs - 1_000),
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* waitForJob(harness.runtime, publishJobId(wsId, missingPostId).id);

          const missingRun = yield* runPostDispatchOnce(10);
          expect(missingRun.publishedTargets).toBe(0);
          expect(missingRun.failedTargets).toBe(1);
          expect(harness.calls).toHaveLength(0);
          yield* harness.runtime.control.drain;

          const missingView = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
          expect(missingView?.posts[missingPostId]?.status).toBe("failed");
          const missingJob = yield* store.getJob(publishJobId(wsId, missingPostId).id);
          expect(missingJob?.status).toBe("failed");
          expect(missingJob?.lastError).toContain("Media asset not found: med_gone_1");

          // 2. Multiple missing media assets -> fails target with plural message, ZERO publish calls!
          const multiMissingPostId = PostId.make("post_missing_media_2");
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: "idem_missing_media_2",
              parts: [
                {
                  mediaIds: [MediaAssetId.make("med_gone_a"), MediaAssetId.make("med_gone_b")],
                  text: "Two missing photos",
                },
              ],
              postId: multiMissingPostId,
              targets: [
                {
                  platform: "bluesky",
                  socialAccountId: socA,
                  targetId: PostTargetId.make("tgt_missing_2"),
                },
              ],
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* store.deleteMediaAsset(wsId, "med_gone_a");
          yield* store.deleteMediaAsset(wsId, "med_gone_b");
          yield* peal.SchedulePost(
            new SchedulePost({
              postId: multiMissingPostId,
              scheduledAt: DateTime.makeUnsafe(nowMs - 1_000),
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* waitForJob(harness.runtime, publishJobId(wsId, multiMissingPostId).id);

          const multiMissingRun = yield* runPostDispatchOnce(10);
          expect(multiMissingRun.failedTargets).toBe(1);
          expect(harness.calls).toHaveLength(0);
          const multiMissingJob = yield* store.getJob(publishJobId(wsId, multiMissingPostId).id);
          expect(multiMissingJob?.lastError).toContain(
            "Media assets not found: med_gone_a, med_gone_b",
          );

          // 3. Transient getMediaAsset store error -> retries job, never publishes text-only, then succeeds on recovery
          const realMediaId = MediaAssetId.make("med_transient_ok");
          yield* store.saveMediaAsset({
            byteSize: 1024,
            contentType: "image/png",
            createdAtIso: "2026-12-20T00:00:00.000Z",
            fileName: "ok.png",
            mediaAssetId: realMediaId,
            objectKey: `workspaces/${wsId}/media/${realMediaId}/ok.png`,
            publicUrl: `https://cdn.peal.local/workspaces/${wsId}/media/${realMediaId}/ok.png`,
            workspaceId: wsId,
          });

          const transientPostId = PostId.make("post_transient_media");
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: "idem_transient_media",
              parts: [{ mediaIds: [realMediaId], text: "Transient media read test" }],
              postId: transientPostId,
              targets: [
                {
                  platform: "bluesky",
                  socialAccountId: socA,
                  targetId: PostTargetId.make("tgt_transient_media"),
                },
              ],
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* peal.SchedulePost(
            new SchedulePost({
              postId: transientPostId,
              scheduledAt: DateTime.makeUnsafe(nowMs - 1_000),
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          const transientJobId = publishJobId(wsId, transientPostId).id;
          yield* waitForJob(harness.runtime, transientJobId);

          failMediaRead = true;
          const transientAttempt1 = yield* runPostDispatchOnce(10);
          expect(transientAttempt1.retriedJobs).toBe(1);
          expect(transientAttempt1.publishedTargets).toBe(0);
          expect(transientAttempt1.failedTargets).toBe(0);
          expect(harness.calls).toHaveLength(0);
          yield* harness.runtime.control.drain;

          // Store recovers -> attempt 2 publishes WITH the media!
          failMediaRead = false;
          yield* store.failJob({
            workspaceId: wsId,
            jobId: transientJobId,
            reason: "retry now",
            retryAtMs: nowMs - 1_000,
          });
          const transientAttempt2 = yield* runPostDispatchOnce(10);
          expect(transientAttempt2.publishedTargets).toBe(1);
          expect(harness.calls).toHaveLength(1);
          expect(harness.calls[0]?.media).toHaveLength(1);
          yield* harness.runtime.control.drain;

          const recoveredView = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
          expect(recoveredView?.posts[transientPostId]?.status).toBe("published");

          // 4. Exhausted transient getMediaAsset errors on final attempt -> settles to "failed", never publishes text-only
          const exhaustedPostId = PostId.make("post_exhausted_media");
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: "idem_exhausted_media",
              parts: [{ mediaIds: [realMediaId], text: "Exhausted media read test" }],
              postId: exhaustedPostId,
              targets: [
                {
                  platform: "bluesky",
                  socialAccountId: socA,
                  targetId: PostTargetId.make("tgt_exhausted_media"),
                },
              ],
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          const exhaustedJobId = publishJobId(wsId, exhaustedPostId).id;
          yield* peal.SchedulePost(
            new SchedulePost({
              postId: exhaustedPostId,
              scheduledAt: DateTime.makeUnsafe(nowMs - 1_000),
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* waitForJob(harness.runtime, exhaustedJobId);
          // Re-enqueue with maxAttempts = 1 so attempt 1 is the final attempt
          yield* store.failJob({
            workspaceId: wsId,
            jobId: exhaustedJobId,
            reason: "prep",
            retryAtMs: null,
          });
          yield* store.enqueueJob({
            fingerprint: null,
            id: exhaustedJobId,
            kind: "publishPost",
            maxAttempts: 1,
            payloadJson: JSON.stringify({ postId: exhaustedPostId, workspaceId: wsId }),
            runAtMs: nowMs - 1_000,
            targetRef: exhaustedPostId,
            workspaceId: wsId,
          });

          failMediaRead = true;
          const exhaustedRun = yield* runPostDispatchOnce(10);
          expect(exhaustedRun.retriedJobs).toBe(0);
          expect(exhaustedRun.failedTargets).toBe(1);
          expect(harness.calls).toHaveLength(1);
          yield* harness.runtime.control.drain;

          const exhaustedView = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
          expect(exhaustedView?.posts[exhaustedPostId]?.status).toBe("failed");
        }).pipe(Effect.provide(harness.fullLayer));
      },
    );

    it.live(
      "loads all 4 media assets for a multi-media post in a single store lookup during dispatch",
      () => {
        let singleLookups = 0;
        let batchLookups = 0;
        let counting = false;
        const harness = makeHarness({
          wrapStore: (base) => ({
            ...base,
            getMediaAsset: (workspaceId, mediaAssetId) => {
              if (counting) {
                singleLookups += 1;
              }
              return base.getMediaAsset(workspaceId, mediaAssetId);
            },
            listMediaAssetsByIds: (workspaceId, mediaAssetIds) => {
              if (counting) {
                batchLookups += 1;
              }
              return base.listMediaAssetsByIds(workspaceId, mediaAssetIds);
            },
          }),
        });

        return Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          const store = yield* OperationalStore;
          const { ownerHeaders, socA, wsId } = yield* seedWorkspaceWithTwoAccounts({
            workspaceId: "ws_batch_media_dispatch",
          });

          const mediaIds = ["med_b1", "med_b2", "med_b3", "med_b4"].map((id) =>
            MediaAssetId.make(id),
          );
          yield* Effect.forEach(
            mediaIds,
            (mediaAssetId) =>
              store.saveMediaAsset({
                byteSize: 1024,
                contentType: "image/png",
                createdAtIso: "2026-12-20T00:00:00.000Z",
                fileName: `${mediaAssetId}.png`,
                mediaAssetId,
                objectKey: `workspaces/${wsId}/media/${mediaAssetId}/${mediaAssetId}.png`,
                publicUrl: `https://cdn.peal.local/workspaces/${wsId}/media/${mediaAssetId}/${mediaAssetId}.png`,
                workspaceId: wsId,
              }),
            { concurrency: 1 },
          );

          const postId = PostId.make("post_batch_media_4");
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: "idem_batch_media_4",
              parts: [{ mediaIds, text: "Carousel with four images" }],
              postId,
              targets: [
                {
                  platform: "bluesky",
                  socialAccountId: socA,
                  targetId: PostTargetId.make("tgt_batch_media_4"),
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
          yield* waitForJob(harness.runtime, publishJobId(wsId, postId).id);

          counting = true;
          const run = yield* runPostDispatchOnce(10);
          counting = false;

          expect(run.publishedTargets).toBe(1);
          expect(harness.calls).toHaveLength(1);
          expect(harness.calls[0]?.media).toHaveLength(4);
          expect(singleLookups).toBe(0);
          expect(batchLookups).toBe(1);
        }).pipe(Effect.provide(harness.fullLayer));
      },
    );
  });

  describe("Finding 3: POST /v1/posts/:id/approve and POST /v1/posts/:id/targets/:id/retry enforce existence, state, and dispatch real commands", () => {
    it.live(
      "wires POST /v1/posts/:id/approve to ReviewPost (404 missing/cross-tenant, 403 non-human/viewer, 409 non-editable, 200 approves post)",
      () => {
        const harness = makeHarness();

        return Effect.gen(function* () {
          const { handler, sharedLayer } = yield* harness.buildWithHttp;
          yield* Effect.gen(function* () {
            const auth = yield* AuthService;
            const peal = yield* PealApi.Client;
            const { ownerHeaders, ownerId, ownerToken, socA, wsId } =
              yield* seedWorkspaceWithTwoAccounts({ workspaceId: "ws_rest_approve" });
            const otherWs = yield* seedWorkspaceWithTwoAccounts({
              workspaceId: "ws_rest_approve_other",
            });

            const editorId = UserId.make("usr_editor_approve");
            yield* auth.registerSession({
              email: "editor@peal.example",
              role: "editor",
              secondFactor: true,
              token: "tok_editor_approve",
              userId: editorId,
              workspaceId: wsId,
            });
            yield* auth.registerApiKey({
              apiKeyId: ApiKeyId.make("key_rest_approve"),
              revoked: false,
              role: "owner",
              scopes: ["workspace:read", "workspace:write", "workspace:publish"],
              secret: "sk_test_synthetic_approve",
              userId: ownerId,
              workspaceId: wsId,
            });

            const humanHeaders = {
              authorization: `Bearer ${ownerToken}`,
              origin: "https://app.peal.example",
            };

            // 1. Missing post -> 404
            const missingRes = yield* Effect.promise(() =>
              handler(
                new Request("https://api.peal.example/v1/posts/post_nonexistent/approve", {
                  body: JSON.stringify({ revision: 0 }),
                  headers: { ...humanHeaders, "content-type": "application/json" },
                  method: "POST",
                }),
              ),
            );
            expect(missingRes.status).toBe(404);

            // 2. Post in another workspace -> 404
            const otherPostId = PostId.make("post_other_ws_1");
            yield* peal.CreatePost(
              new CreatePost({
                idempotencyKey: "idem_other_ws_1",
                parts: [{ mediaIds: [], text: "Other workspace draft" }],
                postId: otherPostId,
                targets: [
                  {
                    platform: "bluesky",
                    socialAccountId: otherWs.socA,
                    targetId: PostTargetId.make("tgt_other_1"),
                  },
                ],
                workspaceId: otherWs.wsId,
              }),
              { headers: otherWs.ownerHeaders },
            );
            yield* harness.runtime.control.drain;

            const crossWsRes = yield* Effect.promise(() =>
              handler(
                new Request(`https://api.peal.example/v1/posts/${otherPostId}/approve`, {
                  body: JSON.stringify({ revision: 0 }),
                  headers: { ...humanHeaders, "content-type": "application/json" },
                  method: "POST",
                }),
              ),
            );
            expect(crossWsRes.status).toBe(404);

            // 3. Create YouTube draft post in target workspace
            const ytPostId = PostId.make("post_yt_approve_1");
            const store = yield* OperationalStore;
            const ytVideoId = MediaAssetId.make("med_yt_approve_video");
            yield* store.saveMediaAsset({
              byteSize: 4096,
              contentType: "video/mp4",
              createdAtIso: "2026-12-20T00:00:00.000Z",
              fileName: "trailer.mp4",
              mediaAssetId: ytVideoId,
              objectKey: `workspaces/${wsId}/media/${ytVideoId}/trailer.mp4`,
              publicUrl: `https://cdn.peal.example/workspaces/${wsId}/media/${ytVideoId}/trailer.mp4`,
              workspaceId: wsId,
            });

            yield* peal.CreatePost(
              new CreatePost({
                idempotencyKey: "idem_yt_approve_1",
                parts: [{ mediaIds: [ytVideoId], text: "YouTube release trailer" }],
                postId: ytPostId,
                targets: [
                  {
                    platform: "youtube",
                    socialAccountId: socA,
                    targetId: PostTargetId.make("tgt_yt_approve_1"),
                  },
                ],
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* harness.runtime.control.drain;

            // API key -> 403 HUMAN_SESSION_REQUIRED
            const apiKeyRes = yield* Effect.promise(() =>
              handler(
                new Request(`https://api.peal.example/v1/posts/${ytPostId}/approve`, {
                  body: JSON.stringify({ revision: 0 }),
                  headers: {
                    authorization: "Bearer sk_test_synthetic_approve",
                    "content-type": "application/json",
                  },
                  method: "POST",
                }),
              ),
            );
            expect(apiKeyRes.status).toBe(403);
            const apiKeyJson = yield* Effect.promise(() => apiKeyRes.json());
            expect(Schema.decodeUnknownSync(ErrorEnvelopeSchema)(apiKeyJson).error.code).toBe(
              "HUMAN_SESSION_REQUIRED",
            );

            // Editor human session lacks posts:review capability -> 403 FORBIDDEN_SCOPE
            const editorRes = yield* Effect.promise(() =>
              handler(
                new Request(`https://api.peal.example/v1/posts/${ytPostId}/approve`, {
                  body: JSON.stringify({ revision: 0 }),
                  headers: {
                    "content-type": "application/json",
                    authorization: "Bearer tok_editor_approve",
                    origin: "https://app.peal.example",
                  },
                  method: "POST",
                }),
              ),
            );
            expect(editorRes.status).toBe(403);

            // Valid human owner approves -> 200 and domain ReviewPost transitions post to "approved"
            const okRes = yield* Effect.promise(() =>
              handler(
                new Request(`https://api.peal.example/v1/posts/${ytPostId}/approve`, {
                  body: JSON.stringify({ revision: 0 }),
                  headers: { ...humanHeaders, "content-type": "application/json" },
                  method: "POST",
                }),
              ),
            );
            expect(okRes.status).toBe(200);
            const okJson = yield* Effect.promise(() => okRes.json());
            const approved = Schema.decodeUnknownSync(ApproveEnvelope)(okJson);
            expect(approved.data).toEqual({
              approvedBy: ownerId,
              postId: ytPostId,
              status: "approved",
            });

            yield* harness.runtime.control.drain;
            const postView = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
            expect(postView?.posts[ytPostId]?.status).toBe("approved");

            // Now API key CAN schedule the human-approved YouTube post!
            const nowMs = yield* Clock.currentTimeMillis;
            yield* peal.SchedulePost(
              new SchedulePost({
                postId: ytPostId,
                scheduledAt: DateTime.makeUnsafe(nowMs + 60_000),
                timeZone: TimeZone.make("UTC"),
                workspaceId: wsId,
              }),
              { headers: { authorization: "Bearer sk_test_synthetic_approve" } },
            );

            // 4. Non-editable post (publishing) -> 409 CONFLICT
            const sysHeaders = yield* auth.internalSystemHeaders("test");
            yield* peal.StartPostPublishing(
              new StartPostPublishing({ postId: ytPostId, workspaceId: wsId }),
              { headers: sysHeaders },
            );
            yield* harness.runtime.control.drain;

            const nonEditableRes = yield* Effect.promise(() =>
              handler(
                new Request(`https://api.peal.example/v1/posts/${ytPostId}/approve`, {
                  body: JSON.stringify({ revision: 0 }),
                  headers: { ...humanHeaders, "content-type": "application/json" },
                  method: "POST",
                }),
              ),
            );
            expect(nonEditableRes.status).toBe(409);
          }).pipe(Effect.provide(sharedLayer));
        }).pipe(Effect.scoped);
      },
    );

    it.live(
      "wires POST /v1/posts/:id/targets/:id/retry to SchedulePost (404 missing, 409 non-retryable/already-published, 200 retries only failed target without duplicating published target)",
      () => {
        let failB = true;
        const harness = makeHarness({
          onPublish: (platform, input) => {
            if (input.credentials.externalAccountId.startsWith("ext_b_") && failB) {
              return Effect.fail(
                new SocialAdapterError({
                  kind: "content_rejected",
                  platform,
                  reason: "422 rejected on B",
                }),
              );
            }
            return Effect.void;
          },
        });

        return Effect.gen(function* () {
          const { handler, sharedLayer } = yield* harness.buildWithHttp;
          yield* Effect.gen(function* () {
            const auth = yield* AuthService;
            const peal = yield* PealApi.Client;
            const store = yield* OperationalStore;
            const { ownerHeaders, ownerId, socA, socB, wsId } = yield* seedWorkspaceWithTwoAccounts(
              { workspaceId: "ws_rest_retry" },
            );

            yield* auth.registerApiKey({
              apiKeyId: ApiKeyId.make("key_rest_retry_pub"),
              revoked: false,
              role: "owner",
              scopes: ["workspace:read", "workspace:write", "workspace:publish"],
              secret: "sk_test_synthetic_retry_pub",
              userId: ownerId,
              workspaceId: wsId,
            });
            yield* auth.registerApiKey({
              apiKeyId: ApiKeyId.make("key_rest_retry_write"),
              revoked: false,
              role: "owner",
              scopes: ["workspace:read", "workspace:write"],
              secret: "sk_test_synthetic_retry_write",
              userId: ownerId,
              workspaceId: wsId,
            });

            const pubHeaders = { authorization: "Bearer sk_test_synthetic_retry_pub" };
            const writeOnlyHeaders = { authorization: "Bearer sk_test_synthetic_retry_write" };

            // 1. Missing post -> 404 (not 200 queued!)
            const missingPostRes = yield* Effect.promise(() =>
              handler(
                new Request("https://api.peal.example/v1/posts/post_missing/targets/tgt_1/retry", {
                  headers: pubHeaders,
                  method: "POST",
                }),
              ),
            );
            expect(missingPostRes.status).toBe(404);

            // 2. Create a 2-target post -> draft status is NOT retryable (409)
            const postId = PostId.make("post_retry_rest_1");
            const tgtA = PostTargetId.make("tgt_retry_a");
            const tgtB = PostTargetId.make("tgt_retry_b");
            yield* peal.CreatePost(
              new CreatePost({
                idempotencyKey: "idem_retry_rest_1",
                parts: [{ mediaIds: [], text: "REST single-target retry test" }],
                postId,
                targets: [
                  { platform: "bluesky", socialAccountId: socA, targetId: tgtA },
                  { platform: "bluesky", socialAccountId: socB, targetId: tgtB },
                ],
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* harness.runtime.control.drain;

            // Missing target on existing post -> 404
            const missingTargetRes = yield* Effect.promise(() =>
              handler(
                new Request(
                  `https://api.peal.example/v1/posts/${postId}/targets/tgt_unknown/retry`,
                  { headers: pubHeaders, method: "POST" },
                ),
              ),
            );
            expect(missingTargetRes.status).toBe(404);

            // workspace:write only -> 403
            const forbiddenScopeRes = yield* Effect.promise(() =>
              handler(
                new Request(`https://api.peal.example/v1/posts/${postId}/targets/${tgtB}/retry`, {
                  headers: writeOnlyHeaders,
                  method: "POST",
                }),
              ),
            );
            expect(forbiddenScopeRes.status).toBe(403);

            // Draft post is not in a retryable failed state -> 409 CONFLICT
            const draftRetryRes = yield* Effect.promise(() =>
              handler(
                new Request(`https://api.peal.example/v1/posts/${postId}/targets/${tgtB}/retry`, {
                  headers: pubHeaders,
                  method: "POST",
                }),
              ),
            );
            expect(draftRetryRes.status).toBe(409);

            // 3. Dispatch Round 1 -> tgtA published, tgtB failed -> partialFailure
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
            yield* waitForJob(harness.runtime, publishJobId(wsId, postId).id);

            const r1 = yield* runPostDispatchOnce(10);
            expect(r1.publishedTargets).toBe(1);
            expect(r1.failedTargets).toBe(1);
            yield* harness.runtime.control.drain;

            // Retrying already-published tgtA -> 409 TARGET_ALREADY_PUBLISHED
            const alreadyPublishedRes = yield* Effect.promise(() =>
              handler(
                new Request(`https://api.peal.example/v1/posts/${postId}/targets/${tgtA}/retry`, {
                  headers: pubHeaders,
                  method: "POST",
                }),
              ),
            );
            expect(alreadyPublishedRes.status).toBe(409);
            const alreadyPublishedJson = yield* Effect.promise(() => alreadyPublishedRes.json());
            expect(
              Schema.decodeUnknownSync(ErrorEnvelopeSchema)(alreadyPublishedJson).error.code,
            ).toBe("TARGET_ALREADY_PUBLISHED");

            // 4. Retrying failed tgtB -> 200 queued, commits SchedulePost, re-arms publish job, and dispatches ONLY tgtB!
            failB = false;
            const retryBRes = yield* Effect.promise(() =>
              handler(
                new Request(`https://api.peal.example/v1/posts/${postId}/targets/${tgtB}/retry`, {
                  headers: pubHeaders,
                  method: "POST",
                }),
              ),
            );
            expect(retryBRes.status).toBe(200);
            const retryBJson = yield* Effect.promise(() => retryBRes.json());
            const retryBody = Schema.decodeUnknownSync(RetryTargetEnvelope)(retryBJson);
            expect(retryBody.data).toEqual({
              postId,
              status: "queued",
              targetId: tgtB,
            });

            // Verify WorkspacePosts reflects "publishing" (preserving original scheduledAt) and single-target retry job is enqueued
            yield* harness.runtime.control.drain;
            const retriedView = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
            const retriedPost = retriedView?.posts[postId];
            expect(retriedPost?.status).toBe("publishing");
            expect(retriedPost?.scheduledAt).toEqual(DateTime.makeUnsafe(nowMs - 1_000));

            const retryJob = yield* waitForJob(
              harness.runtime,
              publishTargetRetryJobId({ postId, round: 2, targetId: tgtB, workspaceId: wsId }).id,
            );
            expect(retryJob?.status).toBe("pending");

            // Wait slightly past scheduledAt so job is due, then dispatch Round 2 (ONLY tgtB runs!)
            yield* Effect.sleep(Duration.millis(15));
            const r2 = yield* runPostDispatchOnce(10);
            expect(r2.publishedTargets).toBe(1);
            expect(r2.deduplicatedTargets).toBe(0);
            expect(r2.failedTargets).toBe(0);
            yield* harness.runtime.control.drain;

            const finalView = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
            expect(finalView?.posts[postId]?.status).toBe("published");
            expect(
              harness.calls.filter((call) => call.externalAccountId.startsWith("ext_a_")),
            ).toHaveLength(1);
            expect(
              harness.calls.filter((call) => call.externalAccountId.startsWith("ext_b_")),
            ).toHaveLength(1);

            // 5. Retrying an unconfirmed target -> 409 CONFLICT
            const unconfPostId = PostId.make("post_retry_unconf");
            const unconfTgt = PostTargetId.make("tgt_retry_unconf");
            yield* peal.CreatePost(
              new CreatePost({
                idempotencyKey: "idem_retry_unconf",
                parts: [{ mediaIds: [], text: "Unconfirmed target test" }],
                postId: unconfPostId,
                targets: [{ platform: "bluesky", socialAccountId: socA, targetId: unconfTgt }],
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* peal.SchedulePost(
              new SchedulePost({
                postId: unconfPostId,
                scheduledAt: DateTime.makeUnsafe(nowMs + 60_000),
                timeZone: TimeZone.make("UTC"),
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            const sysHeaders = yield* auth.internalSystemHeaders("test");
            yield* peal.StartPostPublishing(
              new StartPostPublishing({ postId: unconfPostId, workspaceId: wsId }),
              { headers: sysHeaders },
            );
            yield* peal.RecordTargetOutcome(
              new RecordTargetOutcome({
                failureReason: "ambiguous network error",
                liveVerification: "unknown",
                permalink: null,
                platformPostId: null,
                postId: unconfPostId,
                status: "unconfirmed",
                targetId: unconfTgt,
                workspaceId: wsId,
              }),
              { headers: sysHeaders },
            );
            yield* harness.runtime.control.drain;

            const unconfRetryRes = yield* Effect.promise(() =>
              handler(
                new Request(
                  `https://api.peal.example/v1/posts/${unconfPostId}/targets/${unconfTgt}/retry`,
                  { headers: pubHeaders, method: "POST" },
                ),
              ),
            );
            expect(unconfRetryRes.status).toBe(409);

            // 6. Retrying any target on a fully published post -> 409 TARGET_ALREADY_PUBLISHED
            const fullyPublishedRetryRes = yield* Effect.promise(() =>
              handler(
                new Request(`https://api.peal.example/v1/posts/${postId}/targets/${tgtB}/retry`, {
                  headers: pubHeaders,
                  method: "POST",
                }),
              ),
            );
            expect(fullyPublishedRetryRes.status).toBe(409);
            const fullyPublishedJson = yield* Effect.promise(() => fullyPublishedRetryRes.json());
            expect(
              Schema.decodeUnknownSync(ErrorEnvelopeSchema)(fullyPublishedJson).error.code,
            ).toBe("TARGET_ALREADY_PUBLISHED");

            // Verify retry job completed in OperationalStore for the single-target retry post
            const completedRetryJob = yield* store.getJob(
              publishTargetRetryJobId({ postId, round: 2, targetId: tgtB, workspaceId: wsId }).id,
            );
            expect(completedRetryJob?.status).toBe("completed");
          }).pipe(Effect.provide(sharedLayer));
        }).pipe(Effect.scoped);
      },
    );

    it.live(
      "isolates single-target RetryTarget when multiple targets failed without touching sibling failed targets or scheduledAt",
      () => {
        let failA = true;
        const harness = makeHarness({
          onPublish: (platform, input) => {
            if (input.credentials.externalAccountId.startsWith("ext_a_") && failA) {
              return Effect.fail(
                new SocialAdapterError({
                  kind: "content_rejected",
                  platform,
                  reason: "422 rejected on A",
                }),
              );
            }
            if (input.credentials.externalAccountId.startsWith("ext_b_")) {
              return Effect.fail(
                new SocialAdapterError({
                  kind: "content_rejected",
                  platform,
                  reason: "422 rejected on B",
                }),
              );
            }

            return Effect.void;
          },
        });

        return Effect.gen(function* () {
          const { handler, sharedLayer } = yield* harness.buildWithHttp;
          yield* Effect.gen(function* () {
            const auth = yield* AuthService;
            const peal = yield* PealApi.Client;
            const { ownerHeaders, ownerId, socA, socB, wsId } = yield* seedWorkspaceWithTwoAccounts(
              { workspaceId: "ws_rest_retry_iso" },
            );

            yield* auth.registerApiKey({
              apiKeyId: ApiKeyId.make("key_rest_retry_iso"),
              revoked: false,
              role: "owner",
              scopes: ["workspace:read", "workspace:write", "workspace:publish"],
              secret: "sk_test_synthetic_retry_iso",
              userId: ownerId,
              workspaceId: wsId,
            });
            const pubHeaders = { authorization: "Bearer sk_test_synthetic_retry_iso" };

            const postId = PostId.make("post_retry_iso_1");
            const tgtA = PostTargetId.make("tgt_iso_a");
            const tgtB = PostTargetId.make("tgt_iso_b");
            yield* peal.CreatePost(
              new CreatePost({
                idempotencyKey: "idem_retry_iso_1",
                parts: [{ mediaIds: [], text: "Sibling isolation retry test" }],
                postId,
                targets: [
                  { platform: "bluesky", socialAccountId: socA, targetId: tgtA },
                  { platform: "bluesky", socialAccountId: socB, targetId: tgtB },
                ],
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );

            const originalScheduledAtMs = (yield* Clock.currentTimeMillis) - 5_000;
            yield* peal.SchedulePost(
              new SchedulePost({
                postId,
                scheduledAt: DateTime.makeUnsafe(originalScheduledAtMs),
                timeZone: TimeZone.make("UTC"),
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* waitForJob(harness.runtime, publishJobId(wsId, postId).id);

            // Round 1: both tgtA and tgtB fail
            const round1 = yield* runPostDispatchOnce(10);
            expect(round1.failedTargets).toBe(2);
            yield* harness.runtime.control.drain;

            const failedCallsBefore = harness.calls.length;
            failA = false;

            // Retry ONLY tgtA
            const retryRes = yield* Effect.promise(() =>
              handler(
                new Request(`https://api.peal.example/v1/posts/${postId}/targets/${tgtA}/retry`, {
                  headers: pubHeaders,
                  method: "POST",
                }),
              ),
            );
            expect(retryRes.status).toBe(200);
            yield* waitForJob(
              harness.runtime,
              publishTargetRetryJobId({ postId, round: 2, targetId: tgtA, workspaceId: wsId }).id,
            );
            yield* Effect.sleep(Duration.millis(15));

            // Round 2: ONLY tgtA is dispatched; tgtB stays failed and is never re-invoked!
            const round2 = yield* runPostDispatchOnce(10);
            expect(round2.publishedTargets).toBe(1);
            expect(round2.failedTargets).toBe(0);
            expect(harness.calls.length).toBe(failedCallsBefore + 1);
            expect(harness.calls.at(-1)?.externalAccountId.startsWith("ext_a_")).toBe(true);
            yield* harness.runtime.control.drain;

            const view = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
            const post = view?.posts[postId];
            expect(post?.status).toBe("partialFailure");
            expect(post?.scheduledAt).toEqual(DateTime.makeUnsafe(originalScheduledAtMs));
            expect(post?.targets?.find((target) => target.targetId === tgtA)?.status).toBe(
              "published",
            );
            expect(post?.targets?.find((target) => target.targetId === tgtB)?.status).toBe(
              "failed",
            );
            expect(post?.targets?.find((target) => target.targetId === tgtB)?.failureReason).toBe(
              "422 rejected on B",
            );
          }).pipe(Effect.provide(sharedLayer));
        }).pipe(Effect.scoped);
      },
    );

    it.live(
      "rejects invalid posts on POST /v1/SchedulePost with HTTP 422 PostValidationFailed (300-char X, text-only Instagram, 3-part LinkedIn)",
      () => {
        const harness = makeHarness();

        return Effect.gen(function* () {
          const { handler, sharedLayer } = yield* harness.buildWithHttp;
          yield* Effect.gen(function* () {
            const auth = yield* AuthService;
            const peal = yield* PealApi.Client;
            const { ownerHeaders, ownerId, socA, wsId } = yield* seedWorkspaceWithTwoAccounts({
              workspaceId: "ws_sched_validate_422",
            });

            yield* auth.registerApiKey({
              apiKeyId: ApiKeyId.make("key_sched_validate_422"),
              revoked: false,
              role: "owner",
              scopes: ["workspace:read", "workspace:write", "workspace:publish"],
              secret: "sk_test_synthetic_sched_422",
              userId: ownerId,
              workspaceId: wsId,
            });
            const pubHeaders = {
              authorization: "Bearer sk_test_synthetic_sched_422",
              "content-type": "application/json",
            };
            const scheduledAtIso = "2027-01-15T12:00:00.000Z";

            const scheduleOverHttp = (postId: string) =>
              Effect.promise(() =>
                handler(
                  new Request("https://api.peal.example/v1/SchedulePost", {
                    body: JSON.stringify({
                      input: {
                        postId,
                        scheduledAt: scheduledAtIso,
                        timeZone: "UTC",
                        workspaceId: wsId,
                      },
                    }),
                    headers: pubHeaders,
                    method: "POST",
                  }),
                ),
              );

            // 1. 300-char X tweet -> 422 text_too_long
            const xPostId = PostId.make("post_val_x_long");
            yield* peal.CreatePost(
              new CreatePost({
                idempotencyKey: "idem_val_x_long",
                parts: [{ mediaIds: [], text: "x".repeat(300) }],
                postId: xPostId,
                targets: [
                  { platform: "x", socialAccountId: socA, targetId: PostTargetId.make("tgt_vx") },
                ],
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            const xRes = yield* scheduleOverHttp(xPostId);
            expect(xRes.status).toBe(422);
            const xJson = yield* Effect.promise(() => xRes.text());
            expect(xJson).toContain("PostValidationFailed");
            expect(xJson).toContain("text_too_long");

            // 2. Text-only Instagram post -> 422 media_required
            const igPostId = PostId.make("post_val_ig_nomedia");
            yield* peal.CreatePost(
              new CreatePost({
                idempotencyKey: "idem_val_ig_nomedia",
                parts: [{ mediaIds: [], text: "Instagram without media" }],
                postId: igPostId,
                targets: [
                  {
                    platform: "instagram",
                    socialAccountId: socA,
                    targetId: PostTargetId.make("tgt_vig"),
                  },
                ],
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            const igRes = yield* scheduleOverHttp(igPostId);
            expect(igRes.status).toBe(422);
            const igJson = yield* Effect.promise(() => igRes.text());
            expect(igJson).toContain("PostValidationFailed");
            expect(igJson).toContain("media_required");

            // 3. 3-part LinkedIn post -> 422 too_many_follow_ups
            const liPostId = PostId.make("post_val_li_3parts");
            yield* peal.CreatePost(
              new CreatePost({
                idempotencyKey: "idem_val_li_3parts",
                parts: [
                  { mediaIds: [], text: "Part 1" },
                  { mediaIds: [], text: "Part 2" },
                  { mediaIds: [], text: "Part 3" },
                ],
                postId: liPostId,
                targets: [
                  {
                    platform: "linkedin",
                    socialAccountId: socA,
                    targetId: PostTargetId.make("tgt_vli"),
                  },
                ],
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            const liRes = yield* scheduleOverHttp(liPostId);
            expect(liRes.status).toBe(422);
            const liJson = yield* Effect.promise(() => liRes.text());
            expect(liJson).toContain("PostValidationFailed");
            expect(liJson).toContain("too_many_follow_ups");
          }).pipe(Effect.provide(sharedLayer));
        }).pipe(Effect.scoped);
      },
    );
  });
});
