import { describe, expect, it } from "@effect/vitest";
import {
  ConnectSocialAccount,
  CreatePost,
  CreateWorkspace,
  PealApi,
  PublishDispatcher,
  RecordTargetOutcome,
  SchedulePost,
  StartPostPublishing,
} from "@peal/domain";
import {
  MediaAssetId,
  PostId,
  PostTargetId,
  SocialAccountId,
  UserId,
  WorkspaceId,
} from "@peal/shared/Ids";
import { MAX_BINARY_UPLOAD_VIDEO_BYTES } from "@peal/shared/PostText";
import type { TargetOptions } from "@peal/shared/TargetOptions";
import { TimeZone } from "@peal/shared/TimeZone";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { makeFacebookAdapter } from "../src/adapters/social/FacebookAdapter.ts";
import { makeInstagramAdapter } from "../src/adapters/social/InstagramAdapter.ts";
import {
  escapeLinkedInCommentary,
  makeLinkedInAdapter,
} from "../src/adapters/social/LinkedInAdapter.ts";
import { MAX_SOCIAL_MEDIA_BYTES } from "../src/adapters/social/MediaFetch.ts";
import type { SocialCredentials } from "../src/adapters/social/SocialAdapter.ts";
import { SocialAdapterRegistry } from "../src/adapters/social/SocialAdapter.ts";
import { makeThreadsAdapter } from "../src/adapters/social/ThreadsAdapter.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { PlatformStore, PlatformStoreMemory } from "../src/db/PlatformStore.ts";
import { Mailer, MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { paidDailyMailLimit, takeOwnerMail } from "../src/mail/UserMail.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import type { PublicHttp } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { runLiveVerificationOnce } from "../src/workers/LiveVerificationWorker.ts";
import {
  LiveVerificationPayloadSchema,
  PublishDispatcherLive,
} from "../src/workers/PostDispatchWorker.ts";
import {
  WEBHOOK_MAX_ATTEMPTS,
  WEBHOOK_RETRY_BACKOFF_SECONDS,
  runWebhookDeliveryOnce,
} from "../src/workers/WebhookDeliveryWorker.ts";

const makeTestRuntimeContext = (id: string) =>
  Layer.succeed(RuntimeContext, {
    Type: "Peal.TestRuntimeContext",
    env: {},
    get: <T>() => Effect.succeed<T | undefined>(undefined),
    id,
    set: (key: string) => Effect.succeed(key),
  });

const makeCreds = (externalAccountId: string, handle: string): SocialCredentials => ({
  accessToken: Redacted.make("tok_synthetic_test_credential"),
  externalAccountId,
  handle,
});

const decodeRequestText = (request: HttpClientRequest.HttpClientRequest): string =>
  request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";

const makeLiveVerifyHarness = (fakeHttpLayer: Layer.Layer<PublicHttp | HttpClient.HttpClient>) => {
  const base = Layer.mergeAll(
    ServerConfigTest(),
    OperationalStoreMemory,
    MailerMemory,
    MediaStorageMemory,
    PostHogServiceMemory,
    Logger.layer([]),
  );
  const betterAuthLayer = PealBetterAuthLive.pipe(Layer.provide(base));
  const vaultLayer = TokenVaultLive.pipe(Layer.provide(base));
  const authServiceLayer = AuthServiceLive.pipe(
    Layer.provide(Layer.mergeAll(base, betterAuthLayer)),
  );
  const sessionLayer = SessionLive.pipe(Layer.provide(authServiceLayer));
  const reconnectAlertsLayer = ReconnectAlertsLive.pipe(Layer.provide(base));
  const erasureLayer = ErasureCascadeLive.pipe(Layer.provide(base));
  const infra = Layer.mergeAll(
    base,
    betterAuthLayer,
    vaultLayer,
    authServiceLayer,
    sessionLayer,
    reconnectAlertsLayer,
    erasureLayer,
  );
  const runtime = makePealRuntimeInMemory();
  const payments = makePaymentProviderMemory();
  const executor = makeAdExecutorMemory();
  const publishMemory = makePublishDispatcherMemory();
  const adaptersLayer = SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttpLayer));
  const deps = Layer.mergeAll(
    infra,
    adaptersLayer,
    payments.layer,
    executor.layer,
    publishMemory.layer,
  );
  const fullLayer = Layer.mergeAll(deps, runtime.layer.pipe(Layer.provide(deps)));

  return { fullLayer, runtime };
};

describe("Webhook retries/dedup, live verification visibility, LinkedIn escaping, permalinks, and video caps", () => {
  it.effect(
    "D22: webhook delivery honors the full 8-step backoff schedule (10s -> 15h) before quarantining to DLQ",
    () =>
      Effect.gen(function* () {
        const wsId = WorkspaceId.make("ws_wh_backoff");
        const postId = PostId.make("post_wh_backoff");
        const fakeHttp = PublicHttpFake(() => ({ body: "Upstream 503", status: 503 }));
        const storeLayer = OperationalStoreMemory;
        const platformLayer = PlatformStoreMemory;
        const dispatcherLayer = PublishDispatcherLive.pipe(Layer.provide(storeLayer));
        const fullLayer = Layer.mergeAll(
          storeLayer,
          platformLayer,
          dispatcherLayer,
          fakeHttp,
          makeTestRuntimeContext("test-wh-backoff"),
          Logger.layer([]),
        );

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          const platformStore = yield* PlatformStore;
          const dispatcher = yield* PublishDispatcher;

          yield* store.saveWebhookEndpoint({
            createdAtIso: "2026-01-01T00:00:00.000Z",
            events: ["post.published"],
            id: "ep_backoff",
            revoked: false,
            secretCiphertext: "whsec_c3ludGhldGljX3NlY3JldF8x",
            url: "https://hooks.peal.example/backoff",
            workspaceId: wsId,
          });

          yield* dispatcher.emitWebhook({
            eventType: "post.published",
            postId,
            workspaceId: wsId,
          });

          const initialJob = yield* store.getJob(`wh:${wsId}:ep_backoff:${postId}:post.published`);
          expect(initialJob?.maxAttempts).toBe(WEBHOOK_MAX_ATTEMPTS);
          expect(WEBHOOK_MAX_ATTEMPTS).toBe(9);

          const observedDelaysSeconds: number[] = [];

          for (let attempt = 1; attempt <= WEBHOOK_RETRY_BACKOFF_SECONDS.length; attempt += 1) {
            const beforeMs = yield* Clock.currentTimeMillis;
            const summary = yield* runWebhookDeliveryOnce(10);
            expect(summary.retried).toBe(1);
            expect(summary.quarantined).toBe(0);

            const afterJob = yield* store.getJob(`wh:${wsId}:ep_backoff:${postId}:post.published`);
            expect(afterJob?.status).toBe("pending");
            expect(afterJob?.attempts).toBe(attempt);

            const delaySeconds = Math.round(((afterJob?.runAtMs ?? 0) - beforeMs) / 1000);
            observedDelaysSeconds.push(delaySeconds);

            yield* TestClock.adjust(Duration.seconds(delaySeconds));
          }

          expect(observedDelaysSeconds).toEqual([...WEBHOOK_RETRY_BACKOFF_SECONDS]);

          // Final attempt (9th) exhausts retry budget and quarantines to DLQ
          const finalSummary = yield* runWebhookDeliveryOnce(10);
          expect(finalSummary.retried).toBe(0);
          expect(finalSummary.quarantined).toBe(1);
          expect(finalSummary.failed).toBe(1);

          const deadJob = yield* store.getJob(`wh:${wsId}:ep_backoff:${postId}:post.published`);
          expect(deadJob?.status).toBe("failed");
          expect(deadJob?.attempts).toBe(WEBHOOK_MAX_ATTEMPTS);

          const dlqEntries = yield* platformStore.listWebhookDlq(wsId);
          expect(dlqEntries).toHaveLength(1);
        }).pipe(Effect.provide(fullLayer));
      }),
  );

  it.effect(
    "D23: repeat webhook events for rescheduled/retried posts deliver with fresh occurrence IDs while deduplicating in-flight replays",
    () =>
      Effect.gen(function* () {
        const wsId = WorkspaceId.make("ws_wh_repeat");
        const postId = PostId.make("post_wh_repeat");
        const deliveredWebhookIds: string[] = [];
        const deliveredEventIds: string[] = [];

        const EnvelopeSchema = Schema.fromJsonString(
          Schema.Struct({
            event_id: Schema.String,
            type: Schema.String,
          }),
        );

        const fakeHttp = PublicHttpFake((request) => {
          const webhookId = request.headers["webhook-id"] ?? "";
          deliveredWebhookIds.push(webhookId);
          const maybeEnvelope = Schema.decodeOption(EnvelopeSchema)(decodeRequestText(request));
          if (maybeEnvelope._tag === "Some") {
            deliveredEventIds.push(maybeEnvelope.value.event_id);
          }
          return { body: '{"ok":true}', status: 200 };
        });
        const storeLayer = OperationalStoreMemory;
        const platformLayer = PlatformStoreMemory;
        const dispatcherLayer = PublishDispatcherLive.pipe(Layer.provide(storeLayer));
        const fullLayer = Layer.mergeAll(
          storeLayer,
          platformLayer,
          dispatcherLayer,
          fakeHttp,
          makeTestRuntimeContext("test-wh-repeat"),
          Logger.layer([]),
        );

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          const dispatcher = yield* PublishDispatcher;

          yield* store.saveWebhookEndpoint({
            createdAtIso: "2026-01-01T00:00:00.000Z",
            events: ["post.scheduled", "post.failed"],
            id: "ep_repeat",
            revoked: false,
            secretCiphertext: "whsec_c3ludGhldGljX3NlY3JldF8y",
            url: "https://hooks.peal.example/repeat",
            workspaceId: wsId,
          });

          // 1st schedule -> delivered
          yield* dispatcher.emitWebhook({
            eventType: "post.scheduled",
            postId,
            workspaceId: wsId,
          });
          const firstRun = yield* runWebhookDeliveryOnce(10);
          expect(firstRun.delivered).toBe(1);

          // 2nd schedule (post edited and rescheduled) -> must NOT be dropped
          yield* TestClock.adjust("5 seconds");
          yield* dispatcher.emitWebhook({
            eventType: "post.scheduled",
            postId,
            workspaceId: wsId,
          });
          // Duplicate in-flight replay before delivery completes -> must deduplicate onto occurrence 2
          yield* TestClock.adjust("2 seconds");
          yield* dispatcher.emitWebhook({
            eventType: "post.scheduled",
            postId,
            workspaceId: wsId,
          });

          const secondRun = yield* runWebhookDeliveryOnce(10);
          expect(secondRun.delivered).toBe(1);

          expect(deliveredWebhookIds).toEqual([
            `wh:${wsId}:ep_repeat:${postId}:post.scheduled`,
            `wh:${wsId}:ep_repeat:${postId}:post.scheduled:2`,
          ]);
          expect(deliveredEventIds).toEqual([
            `evt_ep_repeat_${postId}_post.scheduled`,
            `evt_ep_repeat_${postId}_post.scheduled_2`,
          ]);

          // Also verify post.failed repeat after a completed delivery
          yield* dispatcher.emitWebhook({
            eventType: "post.failed",
            postId,
            workspaceId: wsId,
          });
          expect((yield* runWebhookDeliveryOnce(10)).delivered).toBe(1);

          yield* dispatcher.emitWebhook({
            eventType: "post.failed",
            postId,
            workspaceId: wsId,
          });
          expect((yield* runWebhookDeliveryOnce(10)).delivered).toBe(1);

          expect(deliveredWebhookIds.slice(2)).toEqual([
            `wh:${wsId}:ep_repeat:${postId}:post.failed`,
            `wh:${wsId}:ep_repeat:${postId}:post.failed:2`,
          ]);
        }).pipe(Effect.provide(fullLayer));
      }),
  );

  it.effect(
    "D19: LiveVerificationWorker suppresses false alerts for intentional YouTube/TikTok privacy & drafts and defers processing TikTok videos",
    () =>
      Effect.gen(function* () {
        let youtubePrivacy = "private";
        let tiktokStatus = "PROCESSING_UPLOAD";
        let tiktokPublicIds: readonly string[] = [];

        const fakeHttp = PublicHttpFake((request) => {
          const url = new URL(request.url);
          if (
            (url.hostname === "youtube.googleapis.com" || url.hostname === "www.googleapis.com") &&
            url.pathname.endsWith("/videos")
          ) {
            const videoId = url.searchParams.get("id") ?? "yt_vid_1";
            return {
              body: JSON.stringify({
                items: [{ id: videoId, status: { privacyStatus: youtubePrivacy } }],
              }),
              status: 200,
            };
          }
          if (
            url.hostname === "open.tiktokapis.com" &&
            url.pathname === "/v2/post/publish/status/fetch/"
          ) {
            return {
              body: JSON.stringify({
                data: {
                  publicaly_available_post_id: tiktokPublicIds,
                  status: tiktokStatus,
                },
                error: { code: "ok", message: "" },
              }),
              status: 200,
            };
          }
          return { body: "{}", status: 200 };
        });

        const { fullLayer, runtime } = makeLiveVerifyHarness(fakeHttp);

        yield* Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          const auth = yield* AuthService;
          const store = yield* OperationalStore;
          const vault = yield* TokenVault;
          const mailer = yield* Mailer;

          const wsId = WorkspaceId.make("ws_lv_d19");
          const ownerId = UserId.make("usr_lv_d19");
          const ytSocId = SocialAccountId.make("soc_lv_yt");
          const ttSocId = SocialAccountId.make("soc_lv_tt");

          yield* store.upsertMembership({
            email: "owner@peal.test",
            mfaEnabled: true,
            name: "Owner",
            role: "owner",
            userId: ownerId,
            workspaceId: wsId,
          });
          yield* auth.registerSession({
            secondFactor: true,
            token: "tok_person_lv_d19",
            userId: ownerId,
          });
          yield* auth.registerSession({
            role: "owner",
            secondFactor: true,
            token: "tok_owner_lv_d19",
            userId: ownerId,
            workspaceId: wsId,
          });
          const personHeaders = Headers.fromInput({ authorization: "Bearer tok_person_lv_d19" });
          const ownerHeaders = Headers.fromInput({ authorization: "Bearer tok_owner_lv_d19" });

          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "Live Verify D19",
              ownerId,
              slug: "ws-lv-d19",
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: personHeaders },
          );
          for (const [socId, platform, extId, handle] of [
            [ytSocId, "youtube", "UC_d19", "D19Channel"],
            [ttSocId, "tiktok", "tt_d19", "@d19creator"],
          ] as const) {
            yield* peal.ConnectSocialAccount(
              new ConnectSocialAccount({
                displayName: handle,
                externalAccountId: extId,
                handle,
                loginKind: null,
                platform,
                socialAccountId: socId,
                tokenExpiresAt: null,
                vaultRef: `vault:${wsId}:${socId}`,
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* vault.storeSocialCredential({
              accountRefId: socId,
              credentials: {
                accessToken: Redacted.make("tok_synthetic_lv_d19"),
                externalAccountId: extId,
                handle,
              },
              expiresAtMs: null,
              platform,
              refreshToken: null,
              scopes: "publish",
              workspaceId: wsId,
              xAnalyticsOptIn: false,
            });
          }

          const videoId = MediaAssetId.make("med_lv_d19_video");
          yield* store.saveMediaAsset({
            byteSize: 2048,
            contentType: "video/mp4",
            createdAtIso: "2026-12-20T00:00:00.000Z",
            fileName: "d19.mp4",
            mediaAssetId: videoId,
            objectKey: `workspaces/${wsId}/media/${videoId}/d19.mp4`,
            publicUrl: `https://cdn.peal.example/workspaces/${wsId}/media/${videoId}/d19.mp4`,
            workspaceId: wsId,
          });

          const seedPublishedTarget = (args: {
            readonly externalPostId: string;
            readonly maxAttempts: number;
            readonly options: TargetOptions;
            readonly platform: "youtube" | "tiktok";
            readonly postId: string;
            readonly socialAccountId: SocialAccountId;
            readonly targetId: string;
          }) =>
            Effect.gen(function* () {
              const pId = PostId.make(args.postId);
              const tId = PostTargetId.make(args.targetId);
              const nowMs = yield* Clock.currentTimeMillis;

              yield* peal.CreatePost(
                new CreatePost({
                  idempotencyKey: `idem_${args.postId}`,
                  parts: [{ mediaIds: [videoId], text: "D19 visibility verification test" }],
                  postId: pId,
                  targets: [
                    {
                      options: args.options,
                      platform: args.platform,
                      socialAccountId: args.socialAccountId,
                      targetId: tId,
                    },
                  ],
                  workspaceId: wsId,
                }),
                { headers: ownerHeaders },
              );
              yield* peal.SchedulePost(
                new SchedulePost({
                  postId: pId,
                  revision: 0,
                  scheduledAt: DateTime.makeUnsafe(nowMs + 1000),
                  timeZone: TimeZone.make("UTC"),
                  workspaceId: wsId,
                }),
                { headers: ownerHeaders },
              );
              const sysHeaders = yield* auth.internalSystemHeaders("post-dispatch-worker");
              yield* peal.StartPostPublishing(
                new StartPostPublishing({ postId: pId, workspaceId: wsId }),
                { headers: sysHeaders },
              );
              yield* peal.RecordTargetOutcome(
                new RecordTargetOutcome({
                  failureReason: null,
                  liveVerification: "pending",
                  permalink: "https://example.test/v",
                  platformPostId: args.externalPostId,
                  postId: pId,
                  status: "published",
                  targetId: tId,
                  workspaceId: wsId,
                }),
                { headers: sysHeaders },
              );
              yield* runtime.control.drain;

              const payloadJson = yield* Schema.encodeEffect(LiveVerificationPayloadSchema)({
                externalPostId: args.externalPostId,
                platform: args.platform,
                postId: pId,
                socialAccountId: args.socialAccountId,
                targetId: tId,
                targetOptions: args.options,
                workspaceId: wsId,
              });
              const jobId = `verify:${wsId}:${pId}:${tId}`;
              yield* store.enqueueJob({
                fingerprint: null,
                id: jobId,
                kind: "liveVerification",
                maxAttempts: args.maxAttempts,
                payloadJson,
                runAtMs: nowMs - 1000,
                targetRef: tId,
                workspaceId: wsId,
              });

              return jobId;
            });

          // 1. Intentional YouTube private -> no alert, restrictedCount === 0
          youtubePrivacy = "private";
          const ytPrivJob = yield* seedPublishedTarget({
            externalPostId: "yt_private_1",
            maxAttempts: 3,
            options: { platform: "youtube", privacy: "private" },
            platform: "youtube",
            postId: "post_yt_priv",
            socialAccountId: ytSocId,
            targetId: "tgt_yt_priv",
          });
          const s1 = yield* runLiveVerificationOnce(10);
          expect(s1.restrictedCount).toBe(0);
          expect((yield* store.getJob(ytPrivJob))?.status).toBe("completed");
          expect((yield* mailer.getSentEmails).length).toBe(0);

          // 2. Intentional YouTube unlisted -> no alert, restrictedCount === 0
          youtubePrivacy = "unlisted";
          const ytUnlistedJob = yield* seedPublishedTarget({
            externalPostId: "yt_unlisted_1",
            maxAttempts: 3,
            options: { platform: "youtube", privacy: "unlisted" },
            platform: "youtube",
            postId: "post_yt_unlisted",
            socialAccountId: ytSocId,
            targetId: "tgt_yt_unlisted",
          });
          const s2 = yield* runLiveVerificationOnce(10);
          expect(s2.restrictedCount).toBe(0);
          expect((yield* store.getJob(ytUnlistedJob))?.status).toBe("completed");
          expect((yield* mailer.getSentEmails).length).toBe(0);

          // 3. Intentional TikTok SELF_ONLY -> no alert
          tiktokStatus = "PUBLISH_COMPLETE";
          tiktokPublicIds = [];
          const ttSelfJob = yield* seedPublishedTarget({
            externalPostId: "tt_self_1",
            maxAttempts: 3,
            options: {
              deliveryMode: "directPost",
              platform: "tiktok",
              privacyLevel: "SELF_ONLY",
            },
            platform: "tiktok",
            postId: "post_tt_self",
            socialAccountId: ttSocId,
            targetId: "tgt_tt_self",
          });
          const s3 = yield* runLiveVerificationOnce(10);
          expect(s3.restrictedCount).toBe(0);
          expect((yield* store.getJob(ttSelfJob))?.status).toBe("completed");
          expect((yield* mailer.getSentEmails).length).toBe(0);

          // 4. Intentional TikTok draftInbox -> SEND_TO_USER_INBOX -> no alert
          tiktokStatus = "SEND_TO_USER_INBOX";
          tiktokPublicIds = [];
          const ttInboxJob = yield* seedPublishedTarget({
            externalPostId: "tt_inbox_1",
            maxAttempts: 3,
            options: { deliveryMode: "draftInbox", platform: "tiktok" },
            platform: "tiktok",
            postId: "post_tt_inbox",
            socialAccountId: ttSocId,
            targetId: "tgt_tt_inbox",
          });
          const s4 = yield* runLiveVerificationOnce(10);
          expect(s4.restrictedCount).toBe(0);
          expect((yield* store.getJob(ttInboxJob))?.status).toBe("completed");
          expect((yield* mailer.getSentEmails).length).toBe(0);

          // 4b. R3-F12: Intentional TikTok draftInbox where creator completed the draft
          // (PUBLISH_COMPLETE with no public ID) -> no alert
          tiktokStatus = "PUBLISH_COMPLETE";
          tiktokPublicIds = [];
          const ttInboxCompleteJob = yield* seedPublishedTarget({
            externalPostId: "tt_inbox_complete_1",
            maxAttempts: 3,
            options: { deliveryMode: "draftInbox", platform: "tiktok" },
            platform: "tiktok",
            postId: "post_tt_inbox_complete",
            socialAccountId: ttSocId,
            targetId: "tgt_tt_inbox_complete",
          });
          const s4b = yield* runLiveVerificationOnce(10);
          expect(s4b.restrictedCount).toBe(0);
          expect((yield* store.getJob(ttInboxCompleteJob))?.status).toBe("completed");
          expect((yield* mailer.getSentEmails).length).toBe(0);

          // 5. TikTok still processing (PROCESSING_UPLOAD) -> defers cleanly via retry, zero alerts,
          //    and when retries exhaust still processing, completes as "unknown" without alerting
          tiktokStatus = "PROCESSING_UPLOAD";
          tiktokPublicIds = [];
          const ttProcJob = yield* seedPublishedTarget({
            externalPostId: "tt_proc_1",
            maxAttempts: 2,
            options: {
              deliveryMode: "directPost",
              platform: "tiktok",
              privacyLevel: "PUBLIC_TO_EVERYONE",
            },
            platform: "tiktok",
            postId: "post_tt_proc",
            socialAccountId: ttSocId,
            targetId: "tgt_tt_proc",
          });
          const s5a = yield* runLiveVerificationOnce(10);
          expect(s5a.restrictedCount).toBe(0);
          const procAfterFirst = yield* store.getJob(ttProcJob);
          expect(procAfterFirst?.status).toBe("pending");
          expect(procAfterFirst?.lastError).toContain("PROCESSING_UPLOAD");
          expect((yield* mailer.getSentEmails).length).toBe(0);

          // Advance past retry backoff; still processing on final attempt -> completes without false alert
          yield* TestClock.adjust("5 minutes");
          const s5b = yield* runLiveVerificationOnce(10);
          expect(s5b.restrictedCount).toBe(0);
          expect((yield* store.getJob(ttProcJob))?.status).toBe("completed");
          expect((yield* mailer.getSentEmails).length).toBe(0);

          // 6. Unexpected downgrade (requested YouTube public, actual private) -> MUST alert owner!
          youtubePrivacy = "private";
          yield* seedPublishedTarget({
            externalPostId: "yt_downgraded_1",
            maxAttempts: 2,
            options: { platform: "youtube", privacy: "public" },
            platform: "youtube",
            postId: "post_yt_down",
            socialAccountId: ytSocId,
            targetId: "tgt_yt_down",
          });
          const s6 = yield* runLiveVerificationOnce(10);
          expect(s6.restrictedCount).toBe(1);
          const downgradeEmails = yield* mailer.getSentEmails;
          expect(downgradeEmails).toHaveLength(1);
          expect(downgradeEmails[0]?.email).toMatchObject({
            failures: [
              {
                failureReason: "This video is private on YouTube, but you set the post to public",
                unconfirmed: true,
              },
            ],
            postPreview: "D19 visibility verification test",
          });

          // 6b. The network gives no reason and the post left the list -> the alert still goes out
          yield* seedPublishedTarget({
            externalPostId: "yt_unlisted_post_1",
            maxAttempts: 2,
            options: { platform: "youtube", privacy: "public" },
            platform: "youtube",
            postId: "post_yt_left_list",
            socialAccountId: ytSocId,
            targetId: "tgt_yt_left_list",
          });
          const registry = yield* SocialAdapterRegistry;
          const s6b = yield* runLiveVerificationOnce(10).pipe(
            Effect.provideService(SocialAdapterRegistry, {
              ...registry,
              get: (platform) => ({
                ...registry.get(platform),
                verifyLive: (_credentials, externalPostId) =>
                  Effect.succeed({
                    externalPostId,
                    platform,
                    publiclyVisible: false,
                    verified: true,
                  }),
              }),
            }),
            Effect.provideService(PealApi.Client, {
              ...peal,
              WorkspacePosts: { ...peal.WorkspacePosts, get: () => Effect.succeed(null) },
            }),
          );
          expect(s6b.restrictedCount).toBe(1);
          const unlistedEmails = yield* mailer.getSentEmails;
          expect(unlistedEmails).toHaveLength(2);
          expect(unlistedEmails[1]?.email).toMatchObject({
            failures: [
              {
                failureReason:
                  "The network accepted this post, but it's private or restricted on your profile.",
              },
            ],
            postPreview: "",
          });

          // 7. The same downgrade once the owner's mail of the day is used up -> no alert
          const to = unlistedEmails[0]?.to ?? "";
          let allowedMails = 0;
          for (let taken = 0; taken < paidDailyMailLimit; taken += 1) {
            const allowed = yield* takeOwnerMail({
              billingEnabled: false,
              sort: "post",
              store,
              to,
              workspaceId: wsId,
            });
            allowedMails += allowed ? 1 : 0;
          }
          // Only the two alerts above counted: a check that finds nothing wrong takes no mail.
          expect(allowedMails).toBe(paidDailyMailLimit - 2);
          yield* seedPublishedTarget({
            externalPostId: "yt_downgraded_2",
            maxAttempts: 2,
            options: { platform: "youtube", privacy: "public" },
            platform: "youtube",
            postId: "post_yt_down_again",
            socialAccountId: ytSocId,
            targetId: "tgt_yt_down_again",
          });
          const s7 = yield* runLiveVerificationOnce(10);
          expect(s7.restrictedCount).toBe(1);
          expect((yield* mailer.getSentEmails).length).toBe(2);
        }).pipe(Effect.provide(fullLayer));
      }),
  );

  it.effect(
    "D24: LinkedIn commentary escapes all little-text reserved characters while preserving #hashtags",
    () =>
      Effect.gen(function* () {
        expect(
          escapeLinkedInCommentary(
            "Launch (v2.0) [beta] {notes} | *bold* _italic_ ~strike~ <tag> @mention \\path #PealLaunch #BuildInPublic",
          ),
        ).toBe(
          "Launch \\(v2.0\\) \\[beta\\] \\{notes\\} \\| \\*bold\\* \\_italic\\_ \\~strike\\~ \\<tag\\> \\@mention \\\\path #PealLaunch #BuildInPublic",
        );

        let sentCommentary = "";
        const fakeHttp = PublicHttpFake((request) => {
          const url = new URL(request.url);
          if (
            url.hostname === "api.linkedin.com" &&
            url.pathname === "/rest/posts" &&
            request.method === "POST"
          ) {
            const maybeLinkedInPost = Schema.decodeOption(
              Schema.fromJsonString(Schema.Struct({ commentary: Schema.String })),
            )(decodeRequestText(request));
            if (maybeLinkedInPost._tag === "Some") {
              sentCommentary = maybeLinkedInPost.value.commentary;
            }
            return {
              body: "{}",
              headers: { "x-restli-id": "urn:li:share:escaped_1" },
              status: 201,
            };
          }
          return { body: "{}", status: 200 };
        });

        yield* Effect.gen(function* () {
          const http = yield* HttpClient.HttpClient;
          const li = makeLinkedInAdapter(http);
          yield* li.publish({
            credentials: makeCreds("urn:li:organization:777", "@northwind"),
            media: [],
            targetOptions: { platform: "linkedin", visibility: "public" },
            text: "Release (Q4) [2026] — 2*3 = 6 #Engineering",
          });
        }).pipe(Effect.provide(fakeHttp));

        expect(sentCommentary).toBe("Release \\(Q4\\) \\[2026\\] — 2\\*3 = 6 #Engineering");
      }),
  );

  it.effect(
    "D25: Instagram & Threads publish return real Graph API permalink/shortcode and native posts use Effect Clock instead of hardcoded 2026-12-15",
    () =>
      Effect.gen(function* () {
        const clockMs = DateTime.toEpochMillis(DateTime.makeUnsafe("2027-03-10T14:22:00.000Z"));
        yield* TestClock.setTime(clockMs);

        const fakeHttp = PublicHttpFake((request) => {
          const url = new URL(request.url);
          // Instagram publish + permalink fetch + native list without timestamp
          if (url.hostname === "graph.facebook.com" && url.pathname.endsWith("/media")) {
            if (request.method === "POST") {
              return { body: JSON.stringify({ id: "ig_c_1" }), status: 200 };
            }
            return {
              body: JSON.stringify({
                data: [{ id: "178900001234", shortcode: "CxShortIG1" }],
              }),
              status: 200,
            };
          }
          if (url.hostname === "graph.facebook.com" && url.pathname.endsWith("/media_publish")) {
            return { body: JSON.stringify({ id: "178900009999" }), status: 200 };
          }
          if (url.hostname === "graph.facebook.com" && url.pathname.endsWith("/178900009999")) {
            return {
              body: JSON.stringify({
                id: "178900009999",
                permalink: "https://www.instagram.com/p/CxRealPerm1/",
                shortcode: "CxRealPerm1",
              }),
              status: 200,
            };
          }
          if (url.hostname === "graph.facebook.com" && url.pathname.endsWith("/published_posts")) {
            return { body: JSON.stringify({ data: [{ id: "pg_post_notime" }] }), status: 200 };
          }

          // Threads publish + shortcode fetch + native list without timestamp
          if (url.hostname === "graph.threads.net" && url.pathname.endsWith("/threads_publish")) {
            return { body: JSON.stringify({ id: "180000008888" }), status: 200 };
          }
          if (
            url.hostname === "graph.threads.net" &&
            request.method === "GET" &&
            url.pathname.endsWith("/th_user_1/threads")
          ) {
            return {
              body: JSON.stringify({
                data: [{ id: "180000001111", shortcode: "CthreadNative1" }],
              }),
              status: 200,
            };
          }
          if (url.hostname === "graph.threads.net" && url.pathname.endsWith("/threads")) {
            return { body: JSON.stringify({ id: "th_c_1" }), status: 200 };
          }
          if (url.hostname === "graph.threads.net" && url.pathname.endsWith("/th_c_1")) {
            return { body: JSON.stringify({ id: "th_c_1", status: "FINISHED" }), status: 200 };
          }
          if (url.hostname === "graph.threads.net" && url.pathname.endsWith("/180000008888")) {
            return {
              body: JSON.stringify({
                id: "180000008888",
                shortcode: "CthreadShort88",
              }),
              status: 200,
            };
          }
          return { body: JSON.stringify({ data: [] }), status: 200 };
        });

        yield* Effect.gen(function* () {
          const http = yield* HttpClient.HttpClient;
          const ig = makeInstagramAdapter(http);
          const th = makeThreadsAdapter(http);
          const fb = makeFacebookAdapter(http);

          const igPub = yield* ig.publish({
            credentials: makeCreds("17841400001", "@northwind"),
            media: [
              {
                byteSize: 100_000,
                mimeType: "image/jpeg",
                url: "https://cdn.peal.example/photo.jpg",
              },
            ],
            targetOptions: { format: "feed", platform: "instagram" },
            text: "IG shortcode permalink test",
          });
          expect(igPub.permalink).toBe("https://www.instagram.com/p/CxRealPerm1/");

          const thPub = yield* th.publish({
            credentials: makeCreds("th_user_1", "@northwind"),
            media: [],
            targetOptions: { platform: "threads" },
            text: "Threads shortcode permalink test",
          });
          expect(thPub.permalink).toBe("https://www.threads.net/@northwind/post/CthreadShort88");

          const igNative = yield* ig.fetchNativePosts(makeCreds("17841400001", "@northwind"));
          expect(igNative[0]?.permalink).toBe("https://www.instagram.com/p/CxShortIG1/");
          expect(igNative[0]?.publishedAtIso).toBe("2027-03-10T14:22:00.000Z");

          const thNative = yield* th.fetchNativePosts(makeCreds("th_user_1", "@northwind"));
          expect(thNative[0]?.permalink).toBe(
            "https://www.threads.net/@northwind/post/CthreadNative1",
          );
          expect(thNative[0]?.publishedAtIso).toBe("2027-03-10T14:22:00.000Z");

          const fbNative = yield* fb.fetchNativePosts(makeCreds("page_1", "Northwind"));
          expect(fbNative[0]?.publishedAtIso).toBe("2027-03-10T14:22:00.000Z");
        }).pipe(Effect.provide(fakeHttp));
      }),
  );

  it("D15: server MAX_SOCIAL_MEDIA_BYTES stays aligned with shared MAX_BINARY_UPLOAD_VIDEO_BYTES", () => {
    expect(MAX_SOCIAL_MEDIA_BYTES).toBe(MAX_BINARY_UPLOAD_VIDEO_BYTES);
    expect(MAX_SOCIAL_MEDIA_BYTES).toBe(100 * 1024 * 1024);
  });
});
