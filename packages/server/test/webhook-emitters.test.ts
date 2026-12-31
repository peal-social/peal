import { Story } from "@alchemy.run/domain/Story";
import { describe, expect, it } from "@effect/vitest";
import {
  AdChangeProposal,
  AdChangeProposed,
  AdChangeRejected,
  AdChangeWebhooks,
  AdChangeWebhooksLive,
  AdExecutionError,
  AdExecutor,
  Ads,
  AdsHandlers,
  ApproveAdChange,
  CancelPost,
  ConfigureAdAccountWrites,
  ConnectAdAccount,
  ConnectSocialAccount,
  CreatePost,
  CreateReviewBatch,
  CreateWorkspace,
  DisconnectSocialAccount,
  MarkMediaReady,
  MarkNeedsReconnect,
  MarkTokenExpiringSoon,
  PealApi,
  ProposeAdChange,
  PublishDispatcher,
  ReconnectAlerts,
  RecordReviewDecision,
  RecordTargetOutcome,
  RejectAdChange,
  ReserveMediaUpload,
  RollbackAdChange,
  SchedulePost,
  StartPostPublishing,
  WorkspaceAds,
  humanMember,
  CurrentActor,
} from "@peal/domain";
import {
  AdAccountId,
  AdChangeProposalId,
  ApiKeyId,
  MediaAssetId,
  PostId,
  PostTargetId,
  ProfileId,
  ReviewBatchId,
  SocialAccountId,
  UserId,
  WorkspaceId,
} from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import { WebhookDeliveryBody } from "@peal/shared/WebhookEvents";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import {
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
  sha256Hex,
} from "../src/db/OperationalStore.ts";
import { PealServerRoutes } from "../src/http/PealHttpServer.ts";
import { Mailer, MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { PublishDispatcherLive } from "../src/workers/PostDispatchWorker.ts";
import { WebhookDeliveryPayloadSchema } from "../src/workers/WebhookDeliveryWorker.ts";
import { enqueueWorkspaceWebhookEvent } from "../src/workers/WebhookEmitter.ts";
import { PNG_BYTES } from "./media-harness.ts";
import { syncIdleAdAccount } from "./support/adBudget.ts";

const WebhookDeliveryBodyJson = Schema.fromJsonString(WebhookDeliveryBody);

const MediaIdResponseSchema = Schema.Struct({
  data: Schema.Struct({ mediaId: Schema.String }),
});

const DeliveryIdResponseSchema = Schema.Struct({
  data: Schema.Struct({ deliveryId: Schema.String }),
});

const makeTestRuntimeContext = (id: string) =>
  Layer.succeed(RuntimeContext, {
    Type: "Peal.TestRuntimeContext",
    env: {},
    get: <T>() => Effect.succeed<T | undefined>(undefined),
    id,
    set: (key: string) => Effect.succeed(key),
  });

const ALL_18_NEW_EVENT_TYPES = [
  "post.finished",
  "post.partial",
  "review.batch_created",
  "review.decision_recorded",
  "social_account.connected",
  "connection.connected",
  "social_account.disconnected",
  "connection.revoked",
  "social_account.reconnect_required",
  "connection.reauth_required",
  "media.ready",
  "ad_change.proposed",
  "ad_change.approved",
  "ad_change.verified",
  "ad_change.failed",
  "ad_change.rejected",
  "ad_change.rolled_back",
  "ad_change.updated",
] as const;

const ALL_SUBSCRIBED_EVENTS: readonly string[] = [
  "post.scheduled",
  "post.published",
  "post.failed",
  "post.unconfirmed",
  ...ALL_18_NEW_EVENT_TYPES,
];

const decodeJobEnvelope = (payloadJson: string) => {
  const delivery = Schema.decodeSync(WebhookDeliveryPayloadSchema)(payloadJson);
  const envelope = Schema.decodeSync(WebhookDeliveryBodyJson)(delivery.payloadJson);
  return { delivery, envelope };
};

interface TestHarnessOptions {
  readonly adExecutorLayer?: ReturnType<typeof makeAdExecutorMemory>["layer"];
  readonly opStoreOverride?: (
    base: OperationalStore["Service"],
  ) => Partial<OperationalStore["Service"]>;
}

const makeHarness = (options?: TestHarnessOptions) => {
  const runtime = makePealRuntimeInMemory({ manual: true });
  const payments = makePaymentProviderMemory();
  const defaultExecutor = makeAdExecutorMemory();
  const executorLayer = options?.adExecutorLayer ?? defaultExecutor.layer;

  const baseInfra = Layer.mergeAll(
    AuthServiceMemory,
    MailerMemory,
    OperationalStoreMemory,
    MediaStorageMemory,
    PostHogServiceMemory,
    ServerConfigTest({ apiUrl: "https://api.peal.example", appUrl: "https://app.peal.example" }),
    Logger.layer([]),
  );

  const opStoreOverride = options?.opStoreOverride;
  const effectiveStoreLayer =
    opStoreOverride !== undefined
      ? Layer.effect(
          OperationalStore,
          Effect.gen(function* () {
            const base = yield* OperationalStore;

            return { ...base, ...opStoreOverride(base) };
          }),
        ).pipe(Layer.provide(baseInfra))
      : baseInfra;

  const infra = Layer.mergeAll(baseInfra, effectiveStoreLayer);

  const externals = Layer.mergeAll(
    SessionLive,
    ErasureNotifierLive,
    ReconnectAlertsLive,
    PublishDispatcherLive,
    payments.layer,
    executorLayer,
  );

  const deps = Layer.provideMerge(externals, infra);
  const layer = Layer.provideMerge(runtime.layer, deps);

  return { defaultExecutor, layer, runtime };
};

const setupWorkspaceAndAuth = (wsId: WorkspaceId, ownerId: UserId, sessionToken: string) =>
  Effect.gen(function* () {
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;

    yield* auth.registerSession({
      email: "owner@peal.test",
      emailVerified: true,
      role: "owner",
      secondFactor: true,
      token: sessionToken,
      userId: ownerId,
      workspaceId: wsId,
    });

    const ownerHeaders = {
      headers: Headers.fromInput({ authorization: `Bearer ${sessionToken}` }),
    };

    yield* peal.CreateWorkspace(
      new CreateWorkspace({
        name: "Webhook Test WS",
        ownerId,
        slug: wsId.replaceAll("_", "-"),
        timeZone: TimeZone.make("UTC"),
        workspaceId: wsId,
      }),
      ownerHeaders,
    );

    const sysHdrs = yield* auth.internalSystemHeaders("test-worker");
    const systemHeaders = { headers: sysHdrs };

    return { ownerHeaders, systemHeaders };
  });

describe("PR D: domain and REST webhook emitters", () => {
  it.effect(
    "emits all 18 new event types from real domain commands with deterministic job IDs, valid envelopes, and zero secret/text leakage",
    () => {
      const { layer, runtime } = makeHarness({
        adExecutorLayer: AdExecutor.toLayer(
          Effect.succeed({
            applyAndVerify: Effect.fn(function* (args) {
              if (args.proposalId === AdChangeProposalId.make("prop_fail")) {
                return yield* new AdExecutionError({
                  nothingWritten: true,
                  reason: "Meta API budget rejected",
                });
              }

              return {
                liveVerifiedValue: args.proposedValue,
                previousValueSnapshot: "prev",
              };
            }),
            readCampaignBudget: () =>
              Effect.succeed({
                active: false,
                budgetRef: "synthetic-budget",
                dailyBudgetCents: 5000,
              }),
            rollbackChange: () => Effect.succeed({ reverted: true }),
          }),
        ),
      });

      const wsId = WorkspaceId.make("ws_all_18");
      const ownerId = UserId.make("usr_all_18");
      const endpointId = "wh_ep_all_18";
      const profileId = ProfileId.make("prof_all_18");

      return Effect.gen(function* () {
        const peal = yield* PealApi.Client;
        const store = yield* OperationalStore;
        const { ownerHeaders, systemHeaders } = yield* setupWorkspaceAndAuth(
          wsId,
          ownerId,
          "sess_all_18",
        );

        yield* store.saveWebhookEndpoint({
          createdAtIso: "2026-12-22T00:00:00.000Z",
          events: [...ALL_SUBSCRIBED_EVENTS],
          id: endpointId,
          revoked: false,
          secretCiphertext: "whsec_c2VjcmV0X2FsbF8xOA==",
          url: "https://hooks.example.test/all18",
          workspaceId: wsId,
        });

        // 1. Social account: connected -> expiringSoon -> needsReconnect -> disconnected
        const saId = SocialAccountId.make("sa_all_18");
        const tokenExpiry = DateTime.makeUnsafe("2026-12-30T00:00:00.000Z");
        yield* peal.ConnectSocialAccount(
          new ConnectSocialAccount({
            displayName: "Peal LinkedIn",
            externalAccountId: "urn:li:org:18",
            handle: "peal-li",
            loginKind: "linkedinPage",
            platform: "linkedin",
            profileId,
            socialAccountId: saId,
            tokenExpiresAt: tokenExpiry,
            vaultRef: "vault:li:18",
            workspaceId: wsId,
          }),
          ownerHeaders,
        );
        yield* peal.MarkTokenExpiringSoon(
          new MarkTokenExpiringSoon({
            expiresAt: tokenExpiry,
            socialAccountId: saId,
            workspaceId: wsId,
          }),
          systemHeaders,
        );
        yield* peal.MarkNeedsReconnect(
          new MarkNeedsReconnect({
            reason: "Refresh token revoked",
            socialAccountId: saId,
            workspaceId: wsId,
          }),
          systemHeaders,
        );
        yield* peal.DisconnectSocialAccount(
          new DisconnectSocialAccount({ socialAccountId: saId, workspaceId: wsId }),
          ownerHeaders,
        );

        // 2. MediaAsset: ReserveMediaUpload -> MarkMediaReady
        const mediaId = MediaAssetId.make("med_all_18");
        yield* peal.ReserveMediaUpload(
          new ReserveMediaUpload({
            byteSize: 2048,
            contentType: "image/png",
            fileName: "slide.png",
            mediaId,
            storageKey: `workspaces/${wsId}/media/${mediaId}/slide.png`,
            workspaceId: wsId,
          }),
          ownerHeaders,
        );
        yield* peal.MarkMediaReady(
          new MarkMediaReady({
            byteSize: 2048,
            durationMs: null,
            height: 720,
            mediaId,
            sha256: "sha256_all_18",
            width: 1280,
            workspaceId: wsId,
          }),
          ownerHeaders,
        );

        // 3. Post: partialFailure (emits post.finished + post.partial + post.failed) + PostCancelled (emits NO post.finished)
        const postId = PostId.make("post_all_18");
        const cancelledPostId = PostId.make("post_cancelled_18");
        const tgtOk = PostTargetId.make("tgt_ok_18");
        const tgtErr = PostTargetId.make("tgt_err_18");
        const secretPostBody = "PRIVATE_POST_COPY_DO_NOT_LEAK_999";

        yield* peal.CreatePost(
          new CreatePost({
            idempotencyKey: "idem_all_18",
            parts: [{ mediaIds: [mediaId], text: secretPostBody }],
            postId,
            targets: [
              { platform: "linkedin", socialAccountId: saId, targetId: tgtOk },
              {
                platform: "x",
                socialAccountId: SocialAccountId.make("sa_x_18"),
                targetId: tgtErr,
              },
            ],
            workspaceId: wsId,
          }),
          ownerHeaders,
        );
        yield* peal.SchedulePost(
          new SchedulePost({
            postId,
            scheduledAt: DateTime.makeUnsafe("2026-12-23T10:00:00.000Z"),
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
          ownerHeaders,
        );
        yield* peal.StartPostPublishing(
          new StartPostPublishing({ postId, workspaceId: wsId }),
          systemHeaders,
        );
        yield* peal.RecordTargetOutcome(
          new RecordTargetOutcome({
            failureReason: null,
            liveVerification: "verifiedPublic",
            permalink: "https://linkedin.com/posts/18",
            platformPostId: "li_18",
            postId,
            status: "published",
            targetId: tgtOk,
            workspaceId: wsId,
          }),
          systemHeaders,
        );
        yield* peal.RecordTargetOutcome(
          new RecordTargetOutcome({
            failureReason: "X 422 rejected",
            liveVerification: "unknown",
            permalink: null,
            platformPostId: null,
            postId,
            status: "failed",
            targetId: tgtErr,
            workspaceId: wsId,
          }),
          systemHeaders,
        );

        yield* peal.CreatePost(
          new CreatePost({
            idempotencyKey: "idem_cancel_18",
            parts: [{ mediaIds: [], text: "Cancelled draft" }],
            postId: cancelledPostId,
            targets: [{ platform: "linkedin", socialAccountId: saId, targetId: tgtOk }],
            workspaceId: wsId,
          }),
          ownerHeaders,
        );
        yield* peal.CancelPost(
          new CancelPost({ postId: cancelledPostId, workspaceId: wsId }),
          ownerHeaders,
        );

        // 4. ReviewBatch: CreateReviewBatch + visitor RecordReviewDecision (no login)
        const auth = yield* AuthService;
        const batchId = ReviewBatchId.make("rev_all_18");
        const batchReceipt = yield* peal.CreateReviewBatch(
          new CreateReviewBatch({
            expiresAt: DateTime.add(DateTime.nowUnsafe(), { days: 7 }),
            postIds: [postId],
            reviewBatchId: batchId,
            title: "Confidential Q1 Campaign",
            workspaceId: wsId,
          }),
          ownerHeaders,
        );
        const reviewRawToken = batchReceipt.reply.reviewUrl?.split("/review/")[1] ?? "";
        const reviewTokenDigest = yield* sha256Hex(reviewRawToken);
        yield* auth.registerVisitorToken({
          digest: reviewTokenDigest,
          rawToken: reviewRawToken,
        });
        yield* peal.RecordReviewDecision(
          new RecordReviewDecision({
            comment: "PRIVATE_REVIEW_COMMENT_DO_NOT_LEAK",
            decision: "approved",
            postId,
            reviewBatchId: batchId,
            reviewerName: "PRIVATE_REVIEWER_NAME_DO_NOT_LEAK",
            revision: 0,
            tokenDigest: reviewTokenDigest,
          }),
          { headers: Headers.fromInput({ "x-peal-review-token": reviewRawToken }) },
        );

        // 5. AdChangeProposal: proposed, approved, verified, rolled_back, failed, rejected, updated
        const adAccountId = AdAccountId.make("ad_all_18");
        yield* peal.ConnectAdAccount(
          new ConnectAdAccount({
            adAccountId,
            currency: "USD",
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Meta Ads 18",
            externalAccountId: "act_18",
            network: "meta",
            vaultRef: "vault:meta:18",
            workspaceId: wsId,
          }),
          ownerHeaders,
        );
        yield* syncIdleAdAccount(wsId, adAccountId);
        yield* peal.ConfigureAdAccountWrites(
          new ConfigureAdAccountWrites({
            adAccountId,
            dailyBudgetCapCents: 10_000,
            enableWrites: true,
            monthlySpendCeilingCents: 500_000,
            workspaceId: wsId,
          }),
          ownerHeaders,
        );

        const propRollback = AdChangeProposalId.make("prop_ok");
        const propFail = AdChangeProposalId.make("prop_fail");
        const propReject = AdChangeProposalId.make("prop_reject");
        const secretRationale = "PRIVATE_AD_RATIONALE_DO_NOT_LEAK";

        for (const [propId, targetRef] of [
          [propRollback, "campaign:c_ok"],
          [propFail, "campaign:c_fail"],
          [propReject, "campaign:c_reject"],
        ] as const) {
          yield* peal.ProposeAdChange(
            new ProposeAdChange({
              adAccountId,
              campaignId: null,
              currentValue: "$50/day",
              estimatedDailySpendDeltaCents: 1000,
              field: "dailyBudgetCents",
              kind: "updateBudget",
              linkedPostId: null,
              network: "meta",
              proposalId: propId,
              proposedDailyBudgetCents: 6000,
              proposedValue: "$60/day",
              rationale: secretRationale,
              targetRef,
              workspaceId: wsId,
            }),
            ownerHeaders,
          );
        }

        yield* runtime.control.drain;
        yield* peal.ApproveAdChange(
          new ApproveAdChange({
            adAccountId,
            expectedDailyBudgetCents: 6000,
            proposalId: propRollback,
            workspaceId: wsId,
          }),
          ownerHeaders,
        );
        yield* peal.ApproveAdChange(
          new ApproveAdChange({
            adAccountId,
            expectedDailyBudgetCents: 6000,
            proposalId: propFail,
            workspaceId: wsId,
          }),
          ownerHeaders,
        );
        yield* peal.RejectAdChange(
          new RejectAdChange({
            proposalId: propReject,
            reason: "PRIVATE_REJECTION_REASON_DO_NOT_LEAK",
            workspaceId: wsId,
          }),
          ownerHeaders,
        );
        yield* runtime.control.drain;

        // Now rollback the verified proposal
        yield* peal.RollbackAdChange(
          new RollbackAdChange({ adAccountId, proposalId: propRollback, workspaceId: wsId }),
          ownerHeaders,
        );
        yield* runtime.control.drain;

        const jobs = yield* store.claimDueJobs("webhookDelivery", { limit: 200 });
        const decodedByType = new Map<
          string,
          Array<{
            readonly id: string;
            readonly raw: string;
            readonly envelope: WebhookDeliveryBody;
          }>
        >();

        for (const job of jobs) {
          const { delivery, envelope } = decodeJobEnvelope(job.payloadJson);
          const list = decodedByType.get(envelope.type) ?? [];
          list.push({ envelope, id: job.id, raw: delivery.payloadJson });
          decodedByType.set(envelope.type, list);

          // Never leak sensitive/free-text fields in any emitted webhook payload
          expect(delivery.payloadJson).not.toContain(secretPostBody);
          expect(delivery.payloadJson).not.toContain("PRIVATE_REVIEW_COMMENT_DO_NOT_LEAK");
          expect(delivery.payloadJson).not.toContain("PRIVATE_REVIEWER_NAME_DO_NOT_LEAK");
          expect(delivery.payloadJson).not.toContain(secretRationale);
          expect(delivery.payloadJson).not.toContain("PRIVATE_REJECTION_REASON_DO_NOT_LEAK");
        }

        // Assert every single one of the 18 new event types fired with exact deterministic job IDs & counts
        const expectedJobIdsByType: Readonly<
          Record<(typeof ALL_18_NEW_EVENT_TYPES)[number], readonly string[]>
        > = {
          "ad_change.approved": [
            `wh:${wsId}:${endpointId}:${propRollback}:ad_change.approved:seq_3`,
            `wh:${wsId}:${endpointId}:${propFail}:ad_change.approved:seq_3`,
          ],
          "ad_change.failed": [`wh:${wsId}:${endpointId}:${propFail}:ad_change.failed:seq_4`],
          "ad_change.proposed": [
            `wh:${wsId}:${endpointId}:${propRollback}:ad_change.proposed:seq_1`,
            `wh:${wsId}:${endpointId}:${propFail}:ad_change.proposed:seq_1`,
            `wh:${wsId}:${endpointId}:${propReject}:ad_change.proposed:seq_1`,
          ],
          "ad_change.rejected": [`wh:${wsId}:${endpointId}:${propReject}:ad_change.rejected:seq_3`],
          "ad_change.rolled_back": [
            `wh:${wsId}:${endpointId}:${propRollback}:ad_change.rolled_back:seq_6`,
          ],
          "ad_change.updated": [
            `wh:${wsId}:${endpointId}:${propRollback}:ad_change.updated:seq_3`,
            `wh:${wsId}:${endpointId}:${propRollback}:ad_change.updated:seq_4`,
            `wh:${wsId}:${endpointId}:${propRollback}:ad_change.updated:seq_5`,
            `wh:${wsId}:${endpointId}:${propRollback}:ad_change.updated:seq_6`,
            `wh:${wsId}:${endpointId}:${propFail}:ad_change.updated:seq_3`,
            `wh:${wsId}:${endpointId}:${propFail}:ad_change.updated:seq_4`,
            `wh:${wsId}:${endpointId}:${propReject}:ad_change.updated:seq_3`,
          ],
          "ad_change.verified": [
            `wh:${wsId}:${endpointId}:${propRollback}:ad_change.verified:seq_4`,
          ],
          "connection.connected": [`wh:${wsId}:${endpointId}:${saId}:connection.connected:seq_1`],
          "connection.reauth_required": [
            `wh:${wsId}:${endpointId}:${saId}:connection.reauth_required:seq_2`,
            `wh:${wsId}:${endpointId}:${saId}:connection.reauth_required:seq_3`,
          ],
          "connection.revoked": [`wh:${wsId}:${endpointId}:${saId}:connection.revoked:seq_4`],
          "media.ready": [`wh:${wsId}:${endpointId}:${mediaId}:media.ready:ready`],
          "post.finished": [`wh:${wsId}:${endpointId}:${postId}:post.finished:seq_5`],
          "post.partial": [`wh:${wsId}:${endpointId}:${postId}:post.partial:seq_5`],
          "review.batch_created": [
            `wh:${wsId}:${endpointId}:${batchId}:review.batch_created:seq_1`,
          ],
          "review.decision_recorded": [
            `wh:${wsId}:${endpointId}:${batchId}:review.decision_recorded:seq_2`,
          ],
          "social_account.connected": [
            `wh:${wsId}:${endpointId}:${saId}:social_account.connected:seq_1`,
          ],
          "social_account.disconnected": [
            `wh:${wsId}:${endpointId}:${saId}:social_account.disconnected:seq_4`,
          ],
          "social_account.reconnect_required": [
            `wh:${wsId}:${endpointId}:${saId}:social_account.reconnect_required:seq_2`,
            `wh:${wsId}:${endpointId}:${saId}:social_account.reconnect_required:seq_3`,
          ],
        };

        for (const eventType of ALL_18_NEW_EVENT_TYPES) {
          const entries = decodedByType.get(eventType) ?? [];
          const expectedIds = expectedJobIdsByType[eventType];
          expect(entries.length, `expected exact job count for ${eventType}`).toBe(
            expectedIds.length,
          );
          expect(entries.map((entry) => entry.id).toSorted()).toEqual([...expectedIds].toSorted());
          for (const entry of entries) {
            expect(entry.envelope.event_id).toBe(`evt_${entry.id.split(":").slice(2).join("_")}`);
            expect(entry.envelope.data.workspaceId).toBe(wsId);
          }
        }

        // Check PostCancelled emitted NO post.finished or post.partial
        const finishedPostIds = (decodedByType.get("post.finished") ?? []).map((job) =>
          job.envelope.type === "post.finished" ? job.envelope.data.postId : "",
        );
        expect(finishedPostIds).toEqual([postId]);
        expect(finishedPostIds).not.toContain(cancelledPostId);

        // Check connection.* carried profileId + expiringSoon vs needsReconnect expiresAt semantics
        const reauthEntries = decodedByType.get("connection.reauth_required") ?? [];
        expect(reauthEntries.length).toBe(2);
        const expiresAtValues = reauthEntries.map((entry) =>
          entry.envelope.type === "connection.reauth_required"
            ? {
                expiresAt: entry.envelope.data.expiresAt,
                profileId: entry.envelope.data.profileId,
              }
            : null,
        );
        expect(expiresAtValues).toContainEqual({ expiresAt: tokenExpiry, profileId });
        expect(expiresAtValues).toContainEqual({ expiresAt: null, profileId });

        // Check ad_change.updated covered every post-proposal status change including executing & rolledBack
        const updatedStatuses = (decodedByType.get("ad_change.updated") ?? []).map((entry) =>
          entry.envelope.type === "ad_change.updated" ? entry.envelope.data.status : "",
        );
        expect(updatedStatuses).toContain("approved");
        expect(updatedStatuses).toContain("verified");
        expect(updatedStatuses).toContain("failed");
        expect(updatedStatuses).toContain("rejected");
        expect(updatedStatuses).toContain("executing");
        expect(updatedStatuses).toContain("rolledBack");

        // No `webhook.queued.*` audit rows written for the 18 new event types
        const audits = yield* store.listAuditEvents(wsId, 200);
        const newAuditActions = audits
          .map((audit) => audit.action)
          .filter(
            (action) =>
              action.startsWith("webhook.queued.") &&
              ![
                "webhook.queued.post.scheduled",
                "webhook.queued.post.published",
                "webhook.queued.post.failed",
                "webhook.queued.post.unconfirmed",
              ].includes(action),
          );
        expect(newAuditActions).toEqual([]);
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect(
    "deduplicates redelivered events by deterministic job ID while emitting distinct jobs across disconnect -> reconnect -> disconnect",
    () => {
      const { layer, runtime } = makeHarness();
      const wsId = WorkspaceId.make("ws_idemp_1");
      const ownerId = UserId.make("usr_idemp_1");
      const endpointId = "wh_ep_idemp_1";

      return Effect.gen(function* () {
        const peal = yield* PealApi.Client;
        const store = yield* OperationalStore;
        const { ownerHeaders } = yield* setupWorkspaceAndAuth(wsId, ownerId, "sess_idemp_1");

        yield* store.saveWebhookEndpoint({
          createdAtIso: "2026-12-22T00:00:00.000Z",
          events: ["social_account.disconnected", "connection.revoked", "media.ready"],
          id: endpointId,
          revoked: false,
          secretCiphertext: "whsec_aWRlbXA=",
          url: "https://hooks.example.test/idemp",
          workspaceId: wsId,
        });

        // 1. Same event delivered twice -> 1 job
        const now = DateTime.makeUnsafe("2026-12-22T12:00:00.000Z");
        const first = yield* enqueueWorkspaceWebhookEvent({
          event: {
            data: { contentType: "image/jpeg", mediaId: MediaAssetId.make("med_dedup_1") },
            type: "media.ready",
          },
          eventIdentity: "ready",
          occurredAt: now,
          subjectId: "med_dedup_1",
          workspaceId: wsId,
        });
        const second = yield* enqueueWorkspaceWebhookEvent({
          event: {
            data: { contentType: "image/jpeg", mediaId: MediaAssetId.make("med_dedup_1") },
            type: "media.ready",
          },
          eventIdentity: "ready",
          occurredAt: now,
          subjectId: "med_dedup_1",
          workspaceId: wsId,
        });
        expect(first.queued).toBe(true);
        expect(second.queued).toBe(false);

        // 2. Disconnect -> reconnect -> disconnect -> 2 distinct jobs
        const saId = SocialAccountId.make("sa_cycle_1");
        yield* peal.ConnectSocialAccount(
          new ConnectSocialAccount({
            displayName: "Cycle Acc",
            externalAccountId: "ext_cycle_1",
            handle: "@cycle1",
            loginKind: null,
            platform: "bluesky",
            socialAccountId: saId,
            tokenExpiresAt: null,
            vaultRef: "vault:cycle:1",
            workspaceId: wsId,
          }),
          ownerHeaders,
        );
        yield* peal.DisconnectSocialAccount(
          new DisconnectSocialAccount({ socialAccountId: saId, workspaceId: wsId }),
          ownerHeaders,
        );
        yield* peal.ConnectSocialAccount(
          new ConnectSocialAccount({
            displayName: "Cycle Acc",
            externalAccountId: "ext_cycle_1",
            handle: "@cycle1",
            loginKind: null,
            platform: "bluesky",
            socialAccountId: saId,
            tokenExpiresAt: null,
            vaultRef: "vault:cycle:2",
            workspaceId: wsId,
          }),
          ownerHeaders,
        );
        yield* peal.DisconnectSocialAccount(
          new DisconnectSocialAccount({ socialAccountId: saId, workspaceId: wsId }),
          ownerHeaders,
        );
        yield* runtime.control.drain;

        const jobs = yield* store.claimDueJobs("webhookDelivery", { limit: 50 });
        const mediaJobs = jobs.filter((job) => job.id.includes("media.ready"));
        const disconnectedJobs = jobs.filter((job) =>
          job.id.includes("social_account.disconnected"),
        );
        const revokedJobs = jobs.filter((job) => job.id.includes("connection.revoked"));

        expect(mediaJobs.length).toBe(1);
        expect(disconnectedJobs.length).toBe(2);
        expect(new Set(disconnectedJobs.map((job) => job.id)).size).toBe(2);
        expect(revokedJobs.length).toBe(2);
        expect(new Set(revokedJobs.map((job) => job.id)).size).toBe(2);
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect(
    "emits post.finished, post.partial, and post.failed once each on partialFailure, and a new post.finished with higher round on retry",
    () => {
      const { layer, runtime } = makeHarness();
      const wsId = WorkspaceId.make("ws_partial_retry");
      const ownerId = UserId.make("usr_partial_retry");
      const endpointId = "wh_ep_partial";

      return Effect.gen(function* () {
        const peal = yield* PealApi.Client;
        const store = yield* OperationalStore;
        const { ownerHeaders, systemHeaders } = yield* setupWorkspaceAndAuth(
          wsId,
          ownerId,
          "sess_partial_retry",
        );

        yield* store.saveWebhookEndpoint({
          createdAtIso: "2026-12-22T00:00:00.000Z",
          events: ["post.finished", "post.partial", "post.failed", "post.published"],
          id: endpointId,
          revoked: false,
          secretCiphertext: "whsec_cGFydGlhbA==",
          url: "https://hooks.example.test/partial",
          workspaceId: wsId,
        });

        const postId = PostId.make("post_partial_1");
        const tgtA = PostTargetId.make("tgt_a");
        const tgtB = PostTargetId.make("tgt_b");
        const saA = SocialAccountId.make("sa_a");
        const saB = SocialAccountId.make("sa_b");

        yield* peal.CreatePost(
          new CreatePost({
            idempotencyKey: "idem_partial_1",
            parts: [{ mediaIds: [], text: "Multi-target post" }],
            postId,
            targets: [
              { platform: "linkedin", socialAccountId: saA, targetId: tgtA },
              { platform: "x", socialAccountId: saB, targetId: tgtB },
            ],
            workspaceId: wsId,
          }),
          ownerHeaders,
        );
        yield* peal.SchedulePost(
          new SchedulePost({
            postId,
            scheduledAt: DateTime.makeUnsafe("2026-12-23T12:00:00.000Z"),
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
          ownerHeaders,
        );
        yield* peal.StartPostPublishing(
          new StartPostPublishing({ postId, workspaceId: wsId }),
          systemHeaders,
        );
        yield* peal.RecordTargetOutcome(
          new RecordTargetOutcome({
            failureReason: null,
            liveVerification: "verifiedPublic",
            permalink: "https://linkedin.com/posts/a",
            platformPostId: "li_a",
            postId,
            status: "published",
            targetId: tgtA,
            workspaceId: wsId,
          }),
          systemHeaders,
        );
        yield* peal.RecordTargetOutcome(
          new RecordTargetOutcome({
            failureReason: "X 503 temporary outage",
            liveVerification: "unknown",
            permalink: null,
            platformPostId: null,
            postId,
            status: "failed",
            targetId: tgtB,
            workspaceId: wsId,
          }),
          systemHeaders,
        );
        yield* runtime.control.drain;

        const round1Jobs = yield* store.claimDueJobs("webhookDelivery", { limit: 50 });
        const round1Decoded = round1Jobs.map((job) => ({
          id: job.id,
          ...decodeJobEnvelope(job.payloadJson),
        }));

        const r1Finished = round1Decoded.filter(
          (delivery) => delivery.envelope.type === "post.finished",
        );
        const r1Partial = round1Decoded.filter(
          (delivery) => delivery.envelope.type === "post.partial",
        );
        const r1Failed = round1Decoded.filter(
          (delivery) => delivery.envelope.type === "post.failed",
        );

        expect(r1Finished.length).toBe(1);
        expect(r1Partial.length).toBe(1);
        expect(r1Failed.length).toBe(1);

        const finished1 = r1Finished[0]?.envelope;
        const partial1 = r1Partial[0]?.envelope;
        expect(finished1?.type).toBe("post.finished");
        if (finished1?.type === "post.finished") {
          expect(finished1.data.round).toBe(1);
          expect(finished1.data.outcome).toBe("partialFailure");
          expect(finished1.data.targets.length).toBe(2);
        }
        expect(partial1?.type).toBe("post.partial");
        if (partial1?.type === "post.partial") {
          expect(partial1.data.round).toBe(1);
          expect(partial1.data.publishedCount).toBe(1);
          expect(partial1.data.failedCount).toBe(1);
          expect(partial1.data.targets.length).toBe(2);
        }

        // Retry round 2: failed target B succeeds -> new post.finished with round 2 + post.published, NO new post.partial
        yield* peal.StartPostPublishing(
          new StartPostPublishing({ postId, workspaceId: wsId }),
          systemHeaders,
        );
        yield* peal.RecordTargetOutcome(
          new RecordTargetOutcome({
            failureReason: null,
            liveVerification: "verifiedPublic",
            permalink: "https://x.com/peal/status/b",
            platformPostId: "x_b",
            postId,
            status: "published",
            targetId: tgtB,
            workspaceId: wsId,
          }),
          systemHeaders,
        );
        yield* runtime.control.drain;

        const round2Jobs = yield* store.claimDueJobs("webhookDelivery", { limit: 50 });
        const round2Decoded = round2Jobs.map((job) => ({
          id: job.id,
          ...decodeJobEnvelope(job.payloadJson),
        }));

        const r2Finished = round2Decoded.filter(
          (delivery) => delivery.envelope.type === "post.finished",
        );
        const r2Partial = round2Decoded.filter(
          (delivery) => delivery.envelope.type === "post.partial",
        );
        const r2Published = round2Decoded.filter(
          (delivery) => delivery.envelope.type === "post.published",
        );

        expect(r2Finished.length).toBe(1);
        expect(r2Partial.length).toBe(0);
        expect(r2Published.length).toBe(1);
        expect(r2Finished[0]?.id).not.toBe(r1Finished[0]?.id);

        const finished2 = r2Finished[0]?.envelope;
        if (finished2?.type === "post.finished") {
          expect(finished2.data.round).toBe(2);
          expect(finished2.data.outcome).toBe("published");
          expect(finished2.data.targets.every((target) => target.status === "published")).toBe(
            true,
          );
        }
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect(
    "enqueues no jobs or audit rows when no endpoint matches, and isolates workspaces",
    () => {
      const { layer, runtime } = makeHarness();
      const wsA = WorkspaceId.make("ws_iso_a");
      const wsB = WorkspaceId.make("ws_iso_b");

      return Effect.gen(function* () {
        const peal = yield* PealApi.Client;
        const store = yield* OperationalStore;
        const { ownerHeaders: ownerA } = yield* setupWorkspaceAndAuth(
          wsA,
          UserId.make("usr_iso_a"),
          "sess_iso_a",
        );
        yield* setupWorkspaceAndAuth(wsB, UserId.make("usr_iso_b"), "sess_iso_b");

        // Workspace B subscribes to media.ready; Workspace A subscribes only to review.batch_created
        yield* store.saveWebhookEndpoint({
          createdAtIso: "2026-12-22T00:00:00.000Z",
          events: ["review.batch_created"],
          id: "wh_ep_ws_a",
          revoked: false,
          secretCiphertext: "whsec_aXNvX2E=",
          url: "https://hooks.example.test/a",
          workspaceId: wsA,
        });
        yield* store.saveWebhookEndpoint({
          createdAtIso: "2026-12-22T00:00:00.000Z",
          events: ["media.ready"],
          id: "wh_ep_ws_b",
          revoked: false,
          secretCiphertext: "whsec_aXNvX2I=",
          url: "https://hooks.example.test/b",
          workspaceId: wsB,
        });

        const mediaId = MediaAssetId.make("med_iso_a");
        yield* peal.ReserveMediaUpload(
          new ReserveMediaUpload({
            byteSize: 512,
            contentType: "image/jpeg",
            fileName: "a.jpg",
            mediaId,
            storageKey: `workspaces/${wsA}/media/${mediaId}/a.jpg`,
            workspaceId: wsA,
          }),
          ownerA,
        );
        yield* peal.MarkMediaReady(
          new MarkMediaReady({
            byteSize: 512,
            durationMs: null,
            height: 400,
            mediaId,
            sha256: "sha_iso_a",
            width: 400,
            workspaceId: wsA,
          }),
          ownerA,
        );
        yield* runtime.control.drain;

        const jobs = yield* store.claimDueJobs("webhookDelivery", { limit: 50 });
        expect(jobs).toEqual([]);

        const auditsA = yield* store.listAuditEvents(wsA, 50);
        expect(auditsA.filter((audit) => audit.action.startsWith("webhook.queued."))).toEqual([]);
      }).pipe(Effect.provide(layer));
    },
  );

  it.live(
    "isolates webhook store outages so reconnect emails still send and ad changes still execute",
    () => {
      const { layer, runtime } = makeHarness({
        opStoreOverride: () => ({
          listActiveWebhookEndpoints: () =>
            Effect.fail(new OperationalStoreError({ reason: "simulated webhook store outage" })),
        }),
      });
      const wsId = WorkspaceId.make("ws_outage_1");
      const ownerId = UserId.make("usr_outage_1");

      return Effect.gen(function* () {
        const peal = yield* PealApi.Client;
        const store = yield* OperationalStore;
        const mailer = yield* Mailer;
        const { ownerHeaders, systemHeaders } = yield* setupWorkspaceAndAuth(
          wsId,
          ownerId,
          "sess_outage_1",
        );

        // Seed workspace owner membership so ReconnectAlerts finds the owner email
        yield* store.upsertMembership({
          email: "owner@peal.test",
          mfaEnabled: true,
          name: "Owner",
          role: "owner",
          userId: ownerId,
          workspaceId: wsId,
        });

        // 1. Account MarkNeedsReconnect: webhook store fails, reconnect email still delivered!
        const saId = SocialAccountId.make("sa_outage_1");
        yield* peal.ConnectSocialAccount(
          new ConnectSocialAccount({
            displayName: "Outage Acc",
            externalAccountId: "ext_outage_1",
            handle: "@outage",
            loginKind: null,
            platform: "linkedin",
            socialAccountId: saId,
            tokenExpiresAt: null,
            vaultRef: "vault:outage:1",
            workspaceId: wsId,
          }),
          ownerHeaders,
        );
        yield* peal.MarkNeedsReconnect(
          new MarkNeedsReconnect({
            reason: "Revoked at provider",
            socialAccountId: saId,
            workspaceId: wsId,
          }),
          systemHeaders,
        );

        // 2. AdChangeProposal approve: webhook store fails, AdChangeExecution still verifies!
        const adAccountId = AdAccountId.make("ad_outage_1");
        const proposalId = AdChangeProposalId.make("prop_outage_1");
        yield* peal.ConnectAdAccount(
          new ConnectAdAccount({
            adAccountId,
            currency: "USD",
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Outage Meta Ads",
            externalAccountId: "act_outage",
            network: "meta",
            vaultRef: "vault:meta:outage",
            workspaceId: wsId,
          }),
          ownerHeaders,
        );
        yield* syncIdleAdAccount(wsId, adAccountId);
        yield* peal.ConfigureAdAccountWrites(
          new ConfigureAdAccountWrites({
            adAccountId,
            dailyBudgetCapCents: 10_000,
            enableWrites: true,
            monthlySpendCeilingCents: 200_000,
            workspaceId: wsId,
          }),
          ownerHeaders,
        );
        yield* peal.ProposeAdChange(
          new ProposeAdChange({
            adAccountId,
            campaignId: null,
            currentValue: "$50/day",
            estimatedDailySpendDeltaCents: 1000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            linkedPostId: null,
            network: "meta",
            proposalId,
            proposedDailyBudgetCents: 6000,
            proposedValue: "$60/day",
            rationale: "Scale",
            targetRef: "campaign:c_outage",
            workspaceId: wsId,
          }),
          ownerHeaders,
        );
        yield* runtime.control.drain;
        yield* peal.ApproveAdChange(
          new ApproveAdChange({
            adAccountId,
            expectedDailyBudgetCents: 6000,
            proposalId,
            workspaceId: wsId,
          }),
          ownerHeaders,
        );
        yield* runtime.control.drain;

        const sentEmails = yield* mailer.getSentEmails;
        expect(sentEmails.some((sent) => sent.to === "owner@peal.test")).toBe(true);

        const adsView = yield* peal.WorkspaceAds.get(wsId, ownerHeaders);
        expect(adsView?.proposals[proposalId]?.status).toBe("verified");
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect(
    "decodes legacy AdChangeRejected without optional adAccountId/network and skips webhook cleanly without crashing",
    () =>
      Effect.gen(function* () {
        // Legacy wire JSON before PR D omitted `adAccountId` and `network`
        const legacyRejected = Schema.decodeSync(AdChangeRejected)({
          _tag: "AdChangeRejected",
          proposalId: "prop_legacy_rej",
          reason: "Legacy reason",
          rejectedBy: "usr_legacy_owner",
          workspaceId: "ws_legacy_rej",
        });
        expect(legacyRejected.adAccountId).toBeUndefined();
        expect(legacyRejected.network).toBeUndefined();

        const wsId = WorkspaceId.make("ws_legacy_rej");
        const ownerId = UserId.make("usr_legacy_owner");
        const propId = AdChangeProposalId.make("prop_legacy_rej");
        const propRef = AdChangeProposal.ref(propId);

        const dispatcher = makePublishDispatcherMemory();
        const policyLayer = AdChangeWebhooksLive.pipe(
          Layer.provide(dispatcher.layer),
          Layer.provide(Logger.layer([])),
        );
        const handler = yield* Effect.serviceOption(AdChangeWebhooks).pipe(
          Effect.provide(policyLayer),
        );
        expect(Option.isSome(handler)).toBe(true);
        if (Option.isSome(handler)) {
          yield* handler
            .value({
              envelope: {
                at: DateTime.makeUnsafe("2026-12-22T12:00:00.000Z"),
                commandId: "cmd_legacy_rej",
                correlationId: "corr_legacy_rej",
                id: propId,
                seq: 2,
                stream: `AdChangeProposal/${propId}`,
              },
              event: legacyRejected,
              key: propRef,
              route: undefined,
              source: propRef,
              state: undefined,
            })
            .pipe(Effect.provide(Logger.layer([])));
        }

        const dispatches = yield* dispatcher.getDispatches();
        expect(dispatches).toEqual([]);

        // Verify aggregate + view load legacy AdChangeRejected cleanly without crashing
        const legacyStory = Story.make(Ads, {
          layer: AdsHandlers.pipe(
            Layer.provide(
              PublishDispatcher.toLayer(
                Effect.succeed({
                  cancelScheduledPublish: () => Effect.succeed({ cancelled: true }),
                  emitWebhook: () => Effect.succeed({ queued: true }),
                  emitWorkspaceEvent: () => Effect.succeed({ queued: true }),
                  enqueueLiveVerification: () => Effect.succeed({ queued: true }),
                  enqueueScheduledPublish: () => Effect.succeed({ queued: true }),
                }),
              ),
            ),
            Layer.provide(Logger.layer([])),
          ),
          stub: [AdExecutor],
        });

        yield* legacyStory(
          Story.given(
            propRef,
            new AdChangeProposed({
              adAccountId: AdAccountId.make("ad_legacy_1"),
              campaignId: null,
              currentValue: "$50",
              estimatedDailySpendDeltaCents: 1000,
              field: "dailyBudgetCents",
              kind: "updateBudget",
              linkedPostId: null,
              network: "meta",
              proposalId: propId,
              proposedByKind: "agent",
              proposedDailyBudgetCents: 6000,
              proposedValue: "$60",
              rationale: "test",
              targetRef: "campaign:1",
              workspaceId: wsId,
            }),
            legacyRejected,
          ),
          Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
          Story.state(propRef, (state) => {
            expect(state._tag).toBe("Existing");
            if (state._tag === "Existing") {
              expect(state.status).toBe("rejected");
            }
          }),
          Story.view(WorkspaceAds, wsId, (view) => {
            expect(view.proposals[propId]?.status).toBe("rejected");
          }),
        );
      }).pipe(Effect.provide(makeTestRuntimeContext("legacy-rejected"))),
  );

  it.effect(
    "redacts token-like credentials and caps length on ad_change.failed webhook reason",
    () => {
      const secretToken = "peal_sk_synthetic_secret_token_99999";
      const bearerSecret = "Bearer synthetic_oauth_bearer_token_12345";
      const email = "ops-secret@example.test";
      const longSuffix = "x".repeat(600);

      const { layer, runtime } = makeHarness({
        adExecutorLayer: AdExecutor.toLayer(
          Effect.succeed({
            applyAndVerify: () =>
              Effect.fail(
                new AdExecutionError({
                  nothingWritten: true,
                  reason: `Upstream 401 ${bearerSecret} key=${secretToken} ?access_token=topsecret123 contact ${email} ${longSuffix}`,
                }),
              ),
            readCampaignBudget: () =>
              Effect.succeed({
                active: false,
                budgetRef: "synthetic-budget",
                dailyBudgetCents: 5000,
              }),
            rollbackChange: () => Effect.succeed({ reverted: true }),
          }),
        ),
      });
      const wsId = WorkspaceId.make("ws_redact_1");
      const ownerId = UserId.make("usr_redact_1");

      return Effect.gen(function* () {
        const peal = yield* PealApi.Client;
        const store = yield* OperationalStore;
        const { ownerHeaders } = yield* setupWorkspaceAndAuth(wsId, ownerId, "sess_redact_1");

        yield* store.saveWebhookEndpoint({
          createdAtIso: "2026-12-22T00:00:00.000Z",
          events: ["ad_change.failed"],
          id: "wh_ep_redact",
          revoked: false,
          secretCiphertext: "whsec_cmVkYWN0",
          url: "https://hooks.example.test/redact",
          workspaceId: wsId,
        });

        const adAccountId = AdAccountId.make("ad_redact_1");
        const proposalId = AdChangeProposalId.make("prop_redact_1");
        yield* peal.ConnectAdAccount(
          new ConnectAdAccount({
            adAccountId,
            currency: "USD",
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Redact Meta Ads",
            externalAccountId: "act_redact",
            network: "meta",
            vaultRef: "vault:meta:redact",
            workspaceId: wsId,
          }),
          ownerHeaders,
        );
        yield* syncIdleAdAccount(wsId, adAccountId);
        yield* peal.ConfigureAdAccountWrites(
          new ConfigureAdAccountWrites({
            adAccountId,
            dailyBudgetCapCents: 10_000,
            enableWrites: true,
            monthlySpendCeilingCents: 200_000,
            workspaceId: wsId,
          }),
          ownerHeaders,
        );
        yield* peal.ProposeAdChange(
          new ProposeAdChange({
            adAccountId,
            campaignId: null,
            currentValue: "$50",
            estimatedDailySpendDeltaCents: 1000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            linkedPostId: null,
            network: "meta",
            proposalId,
            proposedDailyBudgetCents: 6000,
            proposedValue: "$60",
            rationale: "Scale",
            targetRef: "campaign:c_redact",
            workspaceId: wsId,
          }),
          ownerHeaders,
        );
        yield* runtime.control.drain;
        yield* peal.ApproveAdChange(
          new ApproveAdChange({
            adAccountId,
            expectedDailyBudgetCents: 6000,
            proposalId,
            workspaceId: wsId,
          }),
          ownerHeaders,
        );
        yield* runtime.control.drain;

        const jobs = yield* store.claimDueJobs("webhookDelivery", { limit: 20 });
        expect(jobs.length).toBe(1);
        const firstJob = jobs[0];
        expect(firstJob).toBeDefined();
        if (firstJob === undefined) {
          return;
        }
        const { delivery, envelope } = decodeJobEnvelope(firstJob.payloadJson);
        expect(envelope.type).toBe("ad_change.failed");
        expect(delivery.payloadJson).not.toContain(secretToken);
        expect(delivery.payloadJson).not.toContain("synthetic_oauth_bearer_token_12345");
        expect(delivery.payloadJson).not.toContain("topsecret123");
        expect(delivery.payloadJson).not.toContain(email);
        if (envelope.type === "ad_change.failed") {
          expect(envelope.data.reason).toBeDefined();
          expect((envelope.data.reason ?? "").length).toBeLessThanOrEqual(500);
        }

        // Also verify ad_change.failed without reason encodes cleanly and post.finished redacts target failureReason
        yield* store.saveWebhookEndpoint({
          createdAtIso: "2026-12-22T00:00:00.000Z",
          events: ["ad_change.failed", "post.finished"],
          id: "wh_ep_redact_2",
          revoked: false,
          secretCiphertext: "whsec_cmVkYWN0Mg==",
          url: "https://hooks.example.test/redact2",
          workspaceId: wsId,
        });
        const occurredAt = DateTime.makeUnsafe("2026-12-22T12:00:00.000Z");
        yield* enqueueWorkspaceWebhookEvent({
          event: {
            data: {
              adAccountId,
              network: "meta",
              proposalId: AdChangeProposalId.make("prop_no_reason"),
              updatedAt: occurredAt,
            },
            type: "ad_change.failed",
          },
          eventIdentity: "seq_no_reason",
          occurredAt,
          subjectId: "prop_no_reason",
          workspaceId: wsId,
        });
        yield* enqueueWorkspaceWebhookEvent({
          event: {
            data: {
              finishedAt: occurredAt,
              outcome: "failed",
              postId: PostId.make("post_redact_1"),
              round: 1,
              targets: [
                {
                  failureReason: `Platform 401 ${bearerSecret} ?access_token=postsecret999`,
                  liveVerification: "unknown",
                  permalink: null,
                  platform: "x",
                  socialAccountId: SocialAccountId.make("sa_redact_1"),
                  status: "failed",
                  targetId: PostTargetId.make("tgt_redact_1"),
                },
              ],
            },
            type: "post.finished",
          },
          eventIdentity: "seq_redact_post",
          occurredAt,
          subjectId: "post_redact_1",
          workspaceId: wsId,
        });

        const extraJobs = yield* store.claimDueJobs("webhookDelivery", { limit: 20 });
        const noReasonJob = extraJobs.find((job) => job.id.includes("prop_no_reason"));
        expect(noReasonJob).toBeDefined();
        if (noReasonJob !== undefined) {
          const decoded = decodeJobEnvelope(noReasonJob.payloadJson).envelope;
          expect(decoded.type).toBe("ad_change.failed");
          if (decoded.type === "ad_change.failed") {
            expect(decoded.data.reason).toBeUndefined();
          }
        }
        const postFinishedJob = extraJobs.find((job) => job.id.includes("post_redact_1"));
        expect(postFinishedJob).toBeDefined();
        if (postFinishedJob !== undefined) {
          const decoded = decodeJobEnvelope(postFinishedJob.payloadJson);
          expect(decoded.delivery.payloadJson).not.toContain("synthetic_oauth_bearer_token_12345");
          expect(decoded.delivery.payloadJson).not.toContain("postsecret999");
        }
      }).pipe(Effect.provide(layer));
    },
  );

  it("emits media.ready from REST upload complete & from-url (skipping on save failure) and includes event_id + timestamp on sendTestWebhook", async () => {
    const wsId = WorkspaceId.make("ws_rest_wh");
    const ownerId = UserId.make("usr_rest_wh");
    let shouldFailSave = false;
    let capturedStore: OperationalStore["Service"] | undefined;

    const payments = makePaymentProviderMemory();
    const dispatcher = makePublishDispatcherMemory();
    const executor = makeAdExecutorMemory();
    const runtime = makePealRuntimeInMemory();

    const baseInfra = Layer.mergeAll(
      AuthServiceMemory,
      MailerMemory,
      OperationalStoreMemory,
      PostHogServiceMemory,
      MediaStorageMemory,
      PublicHttpFake(() => ({ body: PNG_BYTES, status: 200 })),
      ServerConfigTest({ apiUrl: "https://api.peal.example", appUrl: "https://app.peal.example" }),
      Logger.layer([]),
    );

    const storeLayer = Layer.effect(
      OperationalStore,
      Effect.gen(function* () {
        const base = yield* OperationalStore;

        const wrapped: OperationalStore["Service"] = {
          ...base,
          saveMediaAsset: (record) =>
            shouldFailSave
              ? Effect.fail(new OperationalStoreError({ reason: "simulated save error" }))
              : base.saveMediaAsset(record),
        };
        capturedStore = wrapped;
        return wrapped;
      }),
    ).pipe(Layer.provide(baseInfra));

    const infra = Layer.mergeAll(baseInfra, storeLayer);
    const externals = Layer.mergeAll(
      SessionLive,
      ErasureNotifierLive,
      ReconnectAlertsLive,
      payments.layer,
      dispatcher.layer,
      executor.layer,
    ).pipe(Layer.provide(infra));

    const runtimeWithAuth = Layer.mergeAll(
      infra,
      externals,
      runtime.layer.pipe(Layer.provide(externals)),
    );

    const seed = Layer.effectDiscard(
      Effect.gen(function* () {
        const auth = yield* AuthService;
        const opStore = yield* OperationalStore;
        yield* auth.registerApiKey({
          apiKeyId: ApiKeyId.make("key_rest_wh"),
          revoked: false,
          role: "owner",
          scopes: ["workspace:read", "workspace:write"],
          secret: "sk_rest_wh",
          userId: ownerId,
          workspaceId: wsId,
        });
        yield* opStore.saveWebhookEndpoint({
          createdAtIso: "2026-12-22T00:00:00.000Z",
          events: ["media.ready", "post.published"],
          id: "wh_ep_rest",
          revoked: false,
          secretCiphertext: "whsec_cmVzdA==",
          url: "https://hooks.example.test/rest",
          workspaceId: wsId,
        });
      }),
    ).pipe(Layer.provide(runtimeWithAuth));

    const serverLayer = Layer.mergeAll(PealServerRoutes, seed).pipe(Layer.provide(runtimeWithAuth));
    const { dispose, handler } = HttpRouter.toWebHandler(serverLayer);

    try {
      const authHeaders = {
        authorization: "Bearer sk_rest_wh",
        "content-type": "application/json",
      };

      // 1. REST upload initiate + complete -> emits media.ready with identity "ready"
      const initRes = await handler(
        new Request("https://api.peal.example/v1/media/uploads", {
          body: JSON.stringify({
            byteSize: 1024,
            fileName: "rest-hero.jpg",
            mimeType: "image/jpeg",
          }),
          headers: authHeaders,
          method: "POST",
        }),
      );
      expect(initRes.status).toBe(200);
      const initJson = Schema.decodeUnknownSync(MediaIdResponseSchema)(await initRes.json());
      const uploadedMediaId = initJson.data.mediaId;

      const completeRes = await handler(
        new Request(`https://api.peal.example/v1/media/uploads/${uploadedMediaId}/complete`, {
          body: JSON.stringify({}),
          headers: authHeaders,
          method: "POST",
        }),
      );
      expect(completeRes.status).toBe(200);

      // 2. REST from-url (save succeeds) -> emits media.ready with identity "ready"
      const fromUrlRes = await handler(
        new Request("https://api.peal.example/v1/media/from-url", {
          body: JSON.stringify({
            fileName: "remote.png",
            mimeType: "image/png",
            sourceUrl: "https://cdn.example.com/remote.png",
          }),
          headers: authHeaders,
          method: "POST",
        }),
      );
      expect(fromUrlRes.status).toBe(200);
      const fromUrlJson = Schema.decodeUnknownSync(MediaIdResponseSchema)(await fromUrlRes.json());
      const fromUrlMediaId = fromUrlJson.data.mediaId;

      // 3. REST from-url (save fails) -> retryable 503, NO media.ready emitted!
      shouldFailSave = true;
      const failedSaveRes = await handler(
        new Request("https://api.peal.example/v1/media/from-url", {
          body: JSON.stringify({
            fileName: "unsaved.png",
            mimeType: "image/png",
            sourceUrl: "https://cdn.example.com/unsaved.png",
          }),
          headers: authHeaders,
          method: "POST",
        }),
      );
      expect(failedSaveRes.status).toBe(503);
      shouldFailSave = false;

      // 4. sendTestWebhook -> includes event_id + timestamp (Unix int) alongside eventId + occurredAt
      const testWhRes = await handler(
        new Request("https://api.peal.example/v1/webhooks/endpoints/wh_ep_rest/test", {
          body: JSON.stringify({ eventType: "post.published" }),
          headers: authHeaders,
          method: "POST",
        }),
      );
      expect(testWhRes.status).toBe(200);
      const testWhJson = Schema.decodeUnknownSync(DeliveryIdResponseSchema)(await testWhRes.json());

      expect(capturedStore).toBeDefined();
      if (capturedStore === undefined) {
        return;
      }
      const jobs = await Effect.runPromise(
        capturedStore
          .claimDueJobs("webhookDelivery", { limit: 50 })
          .pipe(Effect.provide(Clock.currentTimeMillis.pipe(Effect.asVoid, Layer.effectDiscard))),
      );

      const uploadedJob = jobs.find(
        (job) => job.id === `wh:${wsId}:wh_ep_rest:${uploadedMediaId}:media.ready:ready`,
      );
      expect(uploadedJob).toBeDefined();
      if (uploadedJob !== undefined) {
        expect(decodeJobEnvelope(uploadedJob.payloadJson).envelope.type).toBe("media.ready");
      }

      const fromUrlJob = jobs.find(
        (job) => job.id === `wh:${wsId}:wh_ep_rest:${fromUrlMediaId}:media.ready:ready`,
      );
      expect(fromUrlJob).toBeDefined();
      if (fromUrlJob !== undefined) {
        expect(decodeJobEnvelope(fromUrlJob.payloadJson).envelope.type).toBe("media.ready");
      }

      expect(jobs.filter((job) => job.id.endsWith(":media.ready:ready"))).toHaveLength(2);

      const testJob = jobs.find((job) => job.id === testWhJson.data.deliveryId);
      expect(testJob).toBeDefined();
      if (testJob === undefined) {
        return;
      }
      const testDelivery = Schema.decodeSync(WebhookDeliveryPayloadSchema)(testJob.payloadJson);
      const parsedTestBody = Schema.decodeSync(
        Schema.fromJsonString(
          Schema.Struct({
            data: Schema.Struct({
              endpointId: Schema.String,
              synthetic: Schema.Literal(true),
              workspaceId: Schema.String,
            }),
            event_id: Schema.NonEmptyString,
            eventId: Schema.NonEmptyString,
            occurredAt: Schema.NonEmptyString,
            timestamp: Schema.Int,
            type: Schema.NonEmptyString,
          }),
        ),
      )(testDelivery.payloadJson);
      expect(parsedTestBody.event_id).toBe(testWhJson.data.deliveryId);
      expect(parsedTestBody.eventId).toBe(testWhJson.data.deliveryId);
      expect(parsedTestBody.type).toBe("post.published");
      expect(Number.isSafeInteger(parsedTestBody.timestamp)).toBe(true);
    } finally {
      await dispose();
    }
  });

  it("logs a warning and still returns 200 when REST media.ready webhook enqueue fails on upload complete or from-url", async () => {
    const wsId = WorkspaceId.make("ws_rest_wh_warn");
    const ownerId = UserId.make("usr_rest_wh_warn");
    const warningMessages: Array<string> = [];
    let capturedStore: OperationalStore["Service"] | undefined;

    const captureLogger = Logger.make<unknown, void>(({ logLevel, message }) => {
      if (logLevel === "Warn") {
        const text = Array.isArray(message)
          ? message.map((part) => String(part)).join(" ")
          : String(message);
        warningMessages.push(text);
      }
    });

    const payments = makePaymentProviderMemory();
    const dispatcher = makePublishDispatcherMemory();
    const executor = makeAdExecutorMemory();
    const runtime = makePealRuntimeInMemory();

    const baseInfra = Layer.mergeAll(
      AuthServiceMemory,
      MailerMemory,
      OperationalStoreMemory,
      PostHogServiceMemory,
      MediaStorageMemory,
      PublicHttpFake(() => ({ body: PNG_BYTES, status: 200 })),
      ServerConfigTest({ apiUrl: "https://api.peal.example", appUrl: "https://app.peal.example" }),
      Logger.layer([captureLogger], { mergeWithExisting: false }),
    );

    const storeLayer = Layer.effect(
      OperationalStore,
      Effect.gen(function* () {
        const base = yield* OperationalStore;

        const wrapped: OperationalStore["Service"] = {
          ...base,
          enqueueJob: (job) =>
            job.kind === "webhookDelivery"
              ? Effect.fail(new OperationalStoreError({ reason: "simulated webhook queue outage" }))
              : base.enqueueJob(job),
        };
        capturedStore = wrapped;
        return wrapped;
      }),
    ).pipe(Layer.provide(baseInfra));

    const infra = Layer.mergeAll(baseInfra, storeLayer);
    const externals = Layer.mergeAll(
      SessionLive,
      ErasureNotifierLive,
      ReconnectAlertsLive,
      payments.layer,
      dispatcher.layer,
      executor.layer,
    ).pipe(Layer.provide(infra));

    const runtimeWithAuth = Layer.mergeAll(
      infra,
      externals,
      runtime.layer.pipe(Layer.provide(externals)),
    );

    const seed = Layer.effectDiscard(
      Effect.gen(function* () {
        const auth = yield* AuthService;
        const opStore = yield* OperationalStore;
        yield* auth.registerApiKey({
          apiKeyId: ApiKeyId.make("key_rest_wh_warn"),
          revoked: false,
          role: "owner",
          scopes: ["workspace:read", "workspace:write"],
          secret: "sk_rest_wh_warn",
          userId: ownerId,
          workspaceId: wsId,
        });
        yield* opStore.saveWebhookEndpoint({
          createdAtIso: "2026-12-22T00:00:00.000Z",
          events: ["media.ready"],
          id: "wh_ep_rest_warn",
          revoked: false,
          secretCiphertext: "whsec_d2Fybg==",
          url: "https://hooks.example.test/rest-warn",
          workspaceId: wsId,
        });
      }),
    ).pipe(Layer.provide(runtimeWithAuth));

    const serverLayer = Layer.mergeAll(PealServerRoutes, seed).pipe(Layer.provide(runtimeWithAuth));
    const { dispose, handler } = HttpRouter.toWebHandler(serverLayer);

    try {
      const authHeaders = {
        authorization: "Bearer sk_rest_wh_warn",
        "content-type": "application/json",
      };

      // 1. Upload initiate + complete -> HTTP 200 despite webhook enqueue failure, warning logged
      const initRes = await handler(
        new Request("https://api.peal.example/v1/media/uploads", {
          body: JSON.stringify({
            byteSize: 512,
            fileName: "warn-upload.jpg",
            mimeType: "image/jpeg",
          }),
          headers: authHeaders,
          method: "POST",
        }),
      );
      expect(initRes.status).toBe(200);
      const initJson = Schema.decodeUnknownSync(MediaIdResponseSchema)(await initRes.json());

      const completeRes = await handler(
        new Request(`https://api.peal.example/v1/media/uploads/${initJson.data.mediaId}/complete`, {
          body: JSON.stringify({}),
          headers: authHeaders,
          method: "POST",
        }),
      );
      expect(completeRes.status).toBe(200);

      // 2. from-url -> HTTP 200 despite webhook enqueue failure, warning logged
      const fromUrlRes = await handler(
        new Request("https://api.peal.example/v1/media/from-url", {
          body: JSON.stringify({
            fileName: "warn-remote.png",
            mimeType: "image/png",
            sourceUrl: "https://cdn.example.com/warn-remote.png",
          }),
          headers: authHeaders,
          method: "POST",
        }),
      );
      expect(fromUrlRes.status).toBe(200);

      const mediaReadyWarnings = warningMessages.filter((msg) =>
        msg.includes("Failed to enqueue media.ready webhook"),
      );
      expect(mediaReadyWarnings.length).toBe(2);

      expect(capturedStore).toBeDefined();
      if (capturedStore === undefined) {
        return;
      }
      const jobs = await Effect.runPromise(
        capturedStore
          .claimDueJobs("webhookDelivery", { limit: 50 })
          .pipe(Effect.provide(Clock.currentTimeMillis.pipe(Effect.asVoid, Layer.effectDiscard))),
      );
      expect(jobs.length).toBe(0);
    } finally {
      await dispose();
    }
  });
});

describe("a database that is away when an event is delivered", () => {
  const storeWithout = (
    method: "listActiveWebhookEndpoints" | "listOwnerEmails" | "takeMailAllowance",
  ) =>
    Layer.effect(
      OperationalStore,
      Effect.map(OperationalStore, (store) => ({
        ...store,
        [method]: () => Effect.fail(new OperationalStoreError({ reason: "database is away" })),
      })),
    ).pipe(Layer.provide(OperationalStoreMemory));
  const workspaceId = WorkspaceId.make("ws_away");

  it.effect("fails a post webhook, so that the event is delivered again", () =>
    Effect.gen(function* () {
      const dispatcher = yield* PublishDispatcher;
      const error = yield* Effect.flip(
        dispatcher.emitWebhook({
          eventIdentity: "seq_1",
          eventType: "post.published",
          postId: PostId.make("post_away"),
          workspaceId,
        }),
      );

      expect(error.reason).toBe("database is away");
    }).pipe(
      Effect.provide([
        PublishDispatcherLive.pipe(Layer.provide(storeWithout("listActiveWebhookEndpoints"))),
        makeTestRuntimeContext("webhook-away"),
      ]),
    ),
  );

  const notifyReconnect = Effect.flatMap(ReconnectAlerts, (alerts) =>
    Effect.exit(
      alerts.notifyReconnectRequired({
        expiresAt: null,
        platform: "bluesky",
        reason: "The token was revoked",
        socialAccountId: SocialAccountId.make("soc_away"),
        workspaceId,
      }),
    ),
  );

  it.effect("does not count a reconnect alert whose allowance can't be read as delivered", () =>
    Effect.gen(function* () {
      const store = yield* OperationalStore;
      yield* store.upsertMembership({
        email: "owner@peal.example",
        mfaEnabled: true,
        name: "Owner",
        role: "owner",
        userId: "usr_away",
        workspaceId,
      });

      const exit = yield* notifyReconnect;

      expect(Exit.hasDies(exit)).toBe(true);
    }).pipe(
      Effect.provide([
        ReconnectAlertsLive.pipe(
          Layer.provideMerge(storeWithout("takeMailAllowance")),
          Layer.provide([MailerMemory, ServerConfigTest()]),
        ),
        makeTestRuntimeContext("allowance-away"),
      ]),
    ),
  );

  it.effect("does not count a reconnect alert nobody could be found for as delivered", () =>
    Effect.gen(function* () {
      const exit = yield* notifyReconnect;

      expect(Exit.hasDies(exit)).toBe(true);
    }).pipe(
      Effect.provide([
        ReconnectAlertsLive.pipe(
          Layer.provide([storeWithout("listOwnerEmails"), MailerMemory, ServerConfigTest()]),
        ),
        makeTestRuntimeContext("alert-away"),
      ]),
    ),
  );
});
