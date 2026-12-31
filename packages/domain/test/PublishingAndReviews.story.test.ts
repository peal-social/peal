import * as Domain from "@alchemy.run/domain";
import { Story } from "@alchemy.run/domain/Story";
import { describe, expect, it } from "@effect/vitest";
import {
  ApiKeyId,
  MediaAssetId,
  PostId,
  PostTargetId,
  ReviewBatchId,
  SocialAccountId,
  UserId,
  WebhookEndpointId,
  WorkspaceId,
} from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import { LocalTime } from "@peal/shared/WallClock";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { MediaAsset } from "../src/publishing/MediaAsset.aggregate.ts";
import {
  MarkMediaFailed,
  MarkMediaReady,
  MediaMarkedReady,
  MediaUploadReserved,
  ReserveMediaUpload,
} from "../src/publishing/MediaAsset.command.ts";
import { LibraryFile, MediaLibrary } from "../src/publishing/MediaLibrary.middleware.ts";
import { mergeTargetsOnPostUpdate, Post, PostState } from "../src/publishing/Post.aggregate.ts";
import {
  CancelPost,
  CreatePost,
  maxPostTitleLength,
  PostCancelled,
  PostCannotSchedule,
  PostCreated,
  PostPart,
  PostPublishingStarted,
  PostReviewed,
  PostScheduled,
  PostSubmittedForReview,
  PostTargetSpec,
  PostTitle,
  PostUpdated,
  RecordTargetLiveVerification,
  RecordTargetOutcome,
  RetryTarget,
  ReviewPost,
  SchedulePost,
  StartPostPublishing,
  SubmitPostForReview,
  TargetLiveVerified,
  TargetNotRetryable,
  TargetOutcomeRecorded,
  TargetRetried,
  UpdatePost,
} from "../src/publishing/Post.command.ts";
import {
  PostSummaryTarget,
  PublishDispatcher,
  Publishing,
  PublishingHandlers,
  WorkspacePosts,
} from "../src/publishing/Publishing.model.ts";
import {
  ChangeQueueSlots,
  ConfigureQueueSlots,
  isRedactedWebhookSecret,
  LEGACY_REDACTED_WEBHOOK_SECRET,
  Queue,
  QueueSlotsConfigured,
  RegisterWebhookEndpoint,
  RevokeWebhookEndpoint,
  ScrubWebhookEndpointSecret,
  WebhookAlreadyExists,
  WebhookEndpoint,
  WebhookEndpointRegistered,
  WebhookEndpointRevoked,
} from "../src/publishing/QueueAndWebhooks.aggregate.ts";
import { StoredMedia } from "../src/publishing/StoredMedia.middleware.ts";
import { WorkspaceQueueSlots } from "../src/publishing/WorkspaceQueueSlots.view.ts";
import {
  WorkspaceWebhooks,
  WorkspaceWebhooksViewState,
} from "../src/publishing/WorkspaceWebhooks.view.ts";
import {
  CreateReviewBatch,
  InvalidReviewToken,
  RecordReviewDecision,
  ReviewBatch,
  ReviewBatchAlreadyExists,
  ReviewBatchClosed,
  ReviewBatchRevoked,
  ReviewBatchCreated,
  ReviewDecisionRecorded,
  Reviews,
  ReviewsHandlers,
  RevokeReviewBatch,
  WorkspaceReviews,
} from "../src/reviews/Reviews.model.ts";
import { apiKeyMember, humanMember, mcpMember, system, visitor } from "../src/shared/Actor.ts";
import { CurrentActor } from "../src/shared/CurrentActor.context.ts";
import { Forbidden, HumanSessionRequired } from "../src/shared/Rejections.ts";
import { Session } from "../src/shared/Session.middleware.ts";
import { IssuedShareLink } from "../src/shared/ShareLink.ts";

const publishingStory = Story.make(Publishing, {
  layer: PublishingHandlers,
  stub: [PublishDispatcher],
});

const NoopPublishDispatcher = PublishDispatcher.toLayer(
  Effect.succeed({
    cancelScheduledPublish: () => Effect.succeed({ cancelled: true }),
    emitWebhook: () => Effect.succeed({ queued: true }),
    emitWorkspaceEvent: () => Effect.succeed({ queued: true }),
    enqueueLiveVerification: () => Effect.succeed({ queued: true }),
    enqueueScheduledPublish: () => Effect.succeed({ queued: true }),
  }),
);

let reviewWebhookTagSeq = 0;

const expectReviewWebhooks = (subjectId: string, count = 1) =>
  Array.from({ length: count }, () => {
    reviewWebhookTagSeq += 1;
    const tag = `rev_wh_${String(reviewWebhookTagSeq)}`;
    return [
      Story.call(tag, PublishDispatcher.emitWorkspaceEvent, { subjectId, workspaceId: wsId }),
      Story.returned(tag, PublishDispatcher.emitWorkspaceEvent, { queued: true }),
    ];
  }).flat();

const expectStubbedWorkspaceWebhook = (subjectId: string) =>
  [
    Story.call(PublishDispatcher.emitWorkspaceEvent, { subjectId, workspaceId: wsId }),
    Story.succeed(PublishDispatcher.emitWorkspaceEvent, { queued: true }),
  ] as const;

const reviewsStory = Story.make(Reviews, {
  layer: ReviewsHandlers.pipe(Layer.provide(NoopPublishDispatcher)),
});

const wsId = WorkspaceId.make("ws_pub");
const ownerId = UserId.make("usr_owner");

describe("Publishing & Reviews models", () => {
  it.effect(
    "lets a workspace:write MCP agent draft & submit for review, blocks direct publish, and verifies live visibility",
    () => {
      const mediaId = MediaAssetId.make("med_1");
      const postId = PostId.make("post_1");
      const targetId = PostTargetId.make("tgt_tt_1");
      const saId = SocialAccountId.make("sa_tt_1");
      const mediaRef = MediaAsset.ref(mediaId);
      const postRef = Post.ref(postId);
      const scheduledAt = DateTime.makeUnsafe("2026-12-16T14:00:00Z");

      return publishingStory(
        // MCP agent has `workspace:write` ONLY (no `workspace:publish`)
        Story.provide(
          CurrentActor,
          mcpMember(wsId, ownerId, "editor", "claude", ["workspace:read", "workspace:write"]),
        ),
        // A key names the file of one media in one workspace, so no other one is accepted.
        Story.when(
          new ReserveMediaUpload({
            byteSize: 4_200_000,
            contentType: "video/mp4",
            fileName: "launch-clip.mp4",
            mediaId,
            storageKey: "workspaces/ws_other/media/med_1/launch-clip.mp4",
            workspaceId: wsId,
          }),
        ),
        Story.rejected(
          new Forbidden({
            reason:
              "storageKey must be the objectKey Peal gave out together with this mediaId, which begins with workspaces/ws_pub/media/med_1/.",
          }),
        ),
        Story.when(
          new ReserveMediaUpload({
            byteSize: 4_200_000,
            contentType: "video/mp4",
            fileName: "launch-clip.mp4",
            mediaId,
            storageKey: "workspaces/ws_pub/media/med_2/launch-clip.mp4",
            workspaceId: wsId,
          }),
        ),
        Story.rejected(
          new Forbidden({
            reason:
              "storageKey must be the objectKey Peal gave out together with this mediaId, which begins with workspaces/ws_pub/media/med_1/.",
          }),
        ),
        Story.when(
          new ReserveMediaUpload({
            byteSize: 4_200_000,
            contentType: "video/mp4",
            fileName: "launch-clip.mp4",
            mediaId,
            storageKey: "workspaces/ws_pub/media/med_1/launch-clip.mp4",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          mediaRef,
          new MediaUploadReserved({
            byteSize: 4_200_000,
            contentType: "video/mp4",
            fileName: "launch-clip.mp4",
            mediaId,
            storageKey: "workspaces/ws_pub/media/med_1/launch-clip.mp4",
            workspaceId: wsId,
          }),
        ),
        Story.replied({ mediaId }),
        Story.when(
          new MarkMediaReady({
            byteSize: 4_200_000,
            durationMs: 28_000,
            height: 1920,
            mediaId,
            sha256: "sha256_zero_reencode",
            width: 1080,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          mediaRef,
          new MediaMarkedReady({
            byteSize: 4_200_000,
            contentType: "video/mp4",
            durationMs: 28_000,
            height: 1920,
            mediaId,
            sha256: "sha256_zero_reencode",
            width: 1080,
            workspaceId: wsId,
          }),
        ),
        ...expectStubbedWorkspaceWebhook(mediaId),
        Story.when(
          new CreatePost({
            idempotencyKey: "idem_1",
            parts: [{ mediaIds: [mediaId], text: "Peal launch clip" }],
            postId,
            targets: [
              {
                options: {
                  deliveryMode: "draftInbox",
                  platform: "tiktok",
                  privacyLevel: "PUBLIC_TO_EVERYONE",
                },
                platform: "tiktok",
                socialAccountId: saId,
                targetId,
              },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.then(
          postRef,
          new PostCreated({
            idempotencyKey: "idem_1",
            parts: [{ mediaIds: [mediaId], text: "Peal launch clip" }],
            postId,
            targets: [
              {
                options: {
                  deliveryMode: "draftInbox",
                  platform: "tiktok",
                  privacyLevel: "PUBLIC_TO_EVERYONE",
                },
                platform: "tiktok",
                socialAccountId: saId,
                targetId,
              },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.replied({ postId }),
        Story.when(new SubmitPostForReview({ postId, workspaceId: wsId })),
        Story.then(postRef, new PostSubmittedForReview({ postId, workspaceId: wsId })),
        // Agent WITHOUT `workspace:publish` CANNOT schedule directly
        Story.when(
          new SchedulePost({
            postId,
            scheduledAt,
            timeZone: TimeZone.make("America/New_York"),
            workspaceId: wsId,
          }),
        ),
        Story.rejected(new Forbidden({ reason: "Token lacks required API/MCP scope." })),
        // Human owner schedules & system executes publish + 5-min live visibility verification
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new SchedulePost({
            postId,
            revision: 0,
            scheduledAt,
            timeZone: TimeZone.make("America/New_York"),
            workspaceId: wsId,
          }),
        ),
        Story.then(
          postRef,
          new PostScheduled({
            approvedByHuman: true,
            postId,
            scheduledAt,
            timeZone: TimeZone.make("America/New_York"),
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.enqueueScheduledPublish, {
          postId,
          scheduledAt,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.enqueueScheduledPublish, { queued: true }),
        Story.call(PublishDispatcher.emitWebhook, {
          eventType: "post.scheduled",
          postId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.emitWebhook, { queued: true }),
        Story.provide(CurrentActor, system("publish-worker")),
        Story.when(new StartPostPublishing({ postId, workspaceId: wsId })),
        Story.then(postRef, new PostPublishingStarted({ postId, round: 1, workspaceId: wsId })),
        Story.when(
          new RecordTargetOutcome({
            failureReason: null,
            liveVerification: "pending",
            permalink: "https://tiktok.com/@peal/video/123",
            platformPostId: "tt_123",
            postId,
            status: "published",
            targetId,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          postRef,
          new TargetOutcomeRecorded({
            failureReason: null,
            liveVerification: "pending",
            nextPostStatus: "published",
            permalink: "https://tiktok.com/@peal/video/123",
            platform: "tiktok",
            platformPostId: "tt_123",
            postId,
            round: 1,
            settledTargets: [
              {
                failureReason: null,
                liveVerification: "pending",
                permalink: "https://tiktok.com/@peal/video/123",
                platform: "tiktok",
                socialAccountId: saId,
                status: "published",
                targetId,
              },
            ],
            socialAccountId: saId,
            status: "published",
            targetId,
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.emitWebhook, {
          eventType: "post.published",
          postId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.emitWebhook, { queued: true }),
        ...expectStubbedWorkspaceWebhook(postId),
        Story.call(PublishDispatcher.enqueueLiveVerification, {
          externalPostId: "tt_123",
          platform: "tiktok",
          postId,
          socialAccountId: saId,
          targetId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.enqueueLiveVerification, { queued: true }),
        Story.when(
          new RecordTargetLiveVerification({
            liveVerification: "verifiedPublic",
            postId,
            targetId,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          postRef,
          new TargetLiveVerified({
            liveVerification: "verifiedPublic",
            postId,
            targetId,
            workspaceId: wsId,
          }),
        ),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.view(
          WorkspacePosts,
          wsId,
          (view) =>
            view.posts[postId]?.status === "published" &&
            view.posts[postId]?.targets?.[0]?.permalink === "https://tiktok.com/@peal/video/123",
        ),
      );
    },
  );

  it.effect("runs zero-login weekly batch review links with immutable reviewer audit trail", () => {
    const batchId = ReviewBatchId.make("rev_week_50");
    const batchRef = ReviewBatch.ref(batchId);
    const p1 = PostId.make("post_a");
    const p2 = PostId.make("post_b");
    const expiresAt = DateTime.makeUnsafe("2026-12-22T00:00:00Z");
    const decidedAt = DateTime.makeUnsafe("2026-12-16T09:00:00Z");

    return reviewsStory(
      Story.clock("2026-12-16T09:00:00Z"),
      ...[p1, p2].map((id) =>
        Story.given(
          Post.ref(id),
          new PostCreated({
            idempotencyKey: `idem_${id}`,
            parts: [{ mediaIds: [], text: `Copy of ${id}` }],
            postId: id,
            targets: [
              {
                platform: "linkedin",
                socialAccountId: SocialAccountId.make("sa_li_rev"),
                targetId: PostTargetId.make(`tgt_${id}`),
              },
            ],
            workspaceId: wsId,
          }),
        ),
      ),
      Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
      Story.provide(IssuedShareLink, { digest: "rev_digest_ok" }),
      Story.when(
        new CreateReviewBatch({
          expiresAt,
          postIds: [p1, p2],
          reviewBatchId: batchId,
          title: "Week of Dec 16 — Client Calendar",
          workspaceId: wsId,
        }),
      ),
      Story.then(
        batchRef,
        new ReviewBatchCreated({
          expiresAt,
          postIds: [p1, p2],
          reviewBatchId: batchId,
          title: "Week of Dec 16 — Client Calendar",
          tokenDigest: Redacted.make("rev_digest_ok"),
          workspaceId: wsId,
        }),
      ),
      Story.replied({ reviewBatchId: batchId }),
      ...expectReviewWebhooks(batchId),
      // Duplicate CreateReviewBatch on existing batch rejects with ReviewBatchAlreadyExists
      Story.when(
        new CreateReviewBatch({
          expiresAt,
          postIds: [p1],
          reviewBatchId: batchId,
          title: "Duplicate batch",
          workspaceId: wsId,
        }),
      ),
      Story.rejected(new ReviewBatchAlreadyExists()),
      Story.provide(CurrentActor, visitor("bad_digest")),
      Story.when(
        new RecordReviewDecision({
          comment: null,
          decision: "approved",
          postId: p1,
          reviewBatchId: batchId,
          reviewerName: "Jordan Client",
          revision: 0,
          tokenDigest: "bad_digest",
        }),
      ),
      Story.rejected(new InvalidReviewToken()),
      // Valid visitor header but mismatched command tokenDigest must still reject
      Story.provide(CurrentActor, visitor("rev_digest_ok")),
      Story.when(
        new RecordReviewDecision({
          comment: null,
          decision: "approved",
          postId: p1,
          reviewBatchId: batchId,
          reviewerName: "Jordan Client",
          revision: 0,
          tokenDigest: "wrong_cmd_digest",
        }),
      ),
      Story.rejected(new InvalidReviewToken()),
      Story.provide(CurrentActor, visitor("rev_digest_ok")),
      Story.when(
        new RecordReviewDecision({
          comment: "Looks great!",
          decision: "approved",
          postId: p1,
          reviewBatchId: batchId,
          reviewerName: "Jordan Client",
          revision: 0,
          tokenDigest: "rev_digest_ok",
        }),
      ),
      Story.then(
        batchRef,
        new ReviewDecisionRecorded({
          comment: "Looks great!",
          completedBatch: false,
          decidedAt,
          decision: "approved",
          isFirstDecisionForPost: true,
          postId: p1,
          reviewBatchId: batchId,
          reviewerName: "Jordan Client",
          revision: 0,
          workspaceId: wsId,
        }),
      ),
      ...expectReviewWebhooks(batchId),
      // Re-deciding the same post must not double-count `decidedCount`
      Story.when(
        new RecordReviewDecision({
          comment: "Confirmed looks great!",
          decision: "approved",
          postId: p1,
          reviewBatchId: batchId,
          reviewerName: "Jordan Client",
          revision: 0,
          tokenDigest: "rev_digest_ok",
        }),
      ),
      Story.then(
        batchRef,
        new ReviewDecisionRecorded({
          comment: "Confirmed looks great!",
          completedBatch: false,
          decidedAt,
          decision: "approved",
          isFirstDecisionForPost: false,
          postId: p1,
          reviewBatchId: batchId,
          reviewerName: "Jordan Client",
          revision: 0,
          workspaceId: wsId,
        }),
      ),
      ...expectReviewWebhooks(batchId),
      Story.when(
        new RecordReviewDecision({
          comment: "Swap headline photo",
          decision: "changesRequested",
          postId: p2,
          reviewBatchId: batchId,
          reviewerName: "Jordan Client",
          revision: 0,
          tokenDigest: "rev_digest_ok",
        }),
      ),
      Story.then(
        batchRef,
        new ReviewDecisionRecorded({
          comment: "Swap headline photo",
          completedBatch: true,
          decidedAt,
          decision: "changesRequested",
          isFirstDecisionForPost: true,
          postId: p2,
          reviewBatchId: batchId,
          reviewerName: "Jordan Client",
          revision: 0,
          workspaceId: wsId,
        }),
      ),
      ...expectReviewWebhooks(batchId),
      Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
      Story.view(WorkspaceReviews, wsId, (view) => {
        const summary = view.batches[batchId];

        expect(summary?.status).toBe("completed");
        expect(summary?.decidedCount).toBe(2);
      }),
      // A completed batch refuses another decision on the same revision with ReviewBatchClosed
      Story.provide(CurrentActor, visitor("rev_digest_ok")),
      Story.when(
        new RecordReviewDecision({
          comment: "Late edit after completion",
          decision: "approved",
          postId: p1,
          reviewBatchId: batchId,
          reviewerName: "Jordan Client",
          revision: 0,
          tokenDigest: "rev_digest_ok",
        }),
      ),
      Story.rejected(new ReviewBatchClosed()),
      // A completed batch still answers for changed posts, so its link can be revoked
      Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
      Story.when(new RevokeReviewBatch({ reviewBatchId: batchId, workspaceId: wsId })),
      Story.then(batchRef, new ReviewBatchRevoked({ reviewBatchId: batchId, workspaceId: wsId })),
      Story.view(WorkspaceReviews, wsId, (view) => {
        expect(view.batches[batchId]?.status).toBe("revoked");
      }),
    );
  });

  it.effect(
    "requires explicit human approval for MCP/API YouTube scheduling and prevents webhook resurrection",
    () => {
      const ytPostId = PostId.make("post_yt_1");
      const ytTargetId = PostTargetId.make("tgt_yt_1");
      const ytAccountId = SocialAccountId.make("sa_yt_1");
      const ytPostRef = Post.ref(ytPostId);
      const hookId = WebhookEndpointId.make("wh_1");
      const hookRef = WebhookEndpoint.ref(hookId);
      const scheduledAt = DateTime.makeUnsafe("2026-12-16T18:00:00Z");

      return publishingStory(
        Story.provide(
          CurrentActor,
          mcpMember(wsId, ownerId, "owner", "claude", [
            "workspace:read",
            "workspace:write",
            "workspace:publish",
          ]),
        ),
        Story.when(
          new CreatePost({
            idempotencyKey: "idem_yt_1",
            parts: [{ mediaIds: [], text: "YouTube Shorts release #Shorts" }],
            postId: ytPostId,
            targets: [
              {
                platform: "youtube",
                socialAccountId: ytAccountId,
                targetId: ytTargetId,
              },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.then(
          ytPostRef,
          new PostCreated({
            idempotencyKey: "idem_yt_1",
            parts: [{ mediaIds: [], text: "YouTube Shorts release #Shorts" }],
            postId: ytPostId,
            targets: [
              {
                platform: "youtube",
                socialAccountId: ytAccountId,
                targetId: ytTargetId,
              },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.replied({ postId: ytPostId }),
        // Even with workspace:publish, an MCP/API token CANNOT schedule YouTube before human approval
        Story.when(
          new SchedulePost({
            postId: ytPostId,
            scheduledAt,
            timeZone: TimeZone.make("America/New_York"),
            workspaceId: wsId,
          }),
        ),
        Story.rejected(
          new HumanSessionRequired({
            action: "schedule a YouTube post without explicit human approval",
          }),
        ),
        // MCP agent cannot self-approve via ReviewPost either
        Story.when(
          new ReviewPost({
            comment: null,
            decision: "approved",
            postId: ytPostId,
            reviewerName: "Agent",
            revision: 0,
            workspaceId: wsId,
          }),
        ),
        Story.rejected(new HumanSessionRequired({ action: "review or approve a post" })),
        // Human reviewer explicitly approves, unlocking scheduled publishing
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new ReviewPost({
            comment: "Approved for YouTube",
            decision: "approved",
            postId: ytPostId,
            reviewerName: "Maya Chen",
            revision: 0,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          ytPostRef,
          new PostReviewed({
            comment: "Approved for YouTube",
            decision: "approved",
            postId: ytPostId,
            reviewerName: "Maya Chen",
            revision: 0,
            workspaceId: wsId,
          }),
        ),
        Story.provide(
          CurrentActor,
          mcpMember(wsId, ownerId, "owner", "claude", ["workspace:publish"]),
        ),
        Story.when(
          new SchedulePost({
            postId: ytPostId,
            scheduledAt,
            timeZone: TimeZone.make("America/New_York"),
            workspaceId: wsId,
          }),
        ),
        Story.then(
          ytPostRef,
          new PostScheduled({
            approvedByHuman: true,
            postId: ytPostId,
            scheduledAt,
            timeZone: TimeZone.make("America/New_York"),
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.enqueueScheduledPublish, {
          postId: ytPostId,
          scheduledAt,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.enqueueScheduledPublish, { queued: true }),
        Story.call(PublishDispatcher.emitWebhook, {
          eventType: "post.scheduled",
          postId: ytPostId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.emitWebhook, { queued: true }),
        // P0 #8: Editing a scheduled post reverts it to draft, cancels the scheduled publish,
        // and prevents bypassing YouTube human-approval via target swapping + System dispatch.
        Story.provide(
          CurrentActor,
          mcpMember(wsId, ownerId, "owner", "claude", [
            "workspace:read",
            "workspace:write",
            "workspace:publish",
          ]),
        ),
        Story.when(
          new UpdatePost({
            parts: [{ mediaIds: [], text: "Swapped YouTube content" }],
            postId: ytPostId,
            targets: [
              {
                platform: "youtube",
                socialAccountId: ytAccountId,
                targetId: ytTargetId,
              },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.then(
          ytPostRef,
          new PostUpdated({
            parts: [{ mediaIds: [], text: "Swapped YouTube content" }],
            postId: ytPostId,
            revision: 1,
            targets: [
              {
                platform: "youtube",
                socialAccountId: ytAccountId,
                targetId: ytTargetId,
              },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.cancelScheduledPublish, {
          postId: ytPostId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.cancelScheduledPublish, { cancelled: true }),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.view(
          WorkspacePosts,
          wsId,
          (view) =>
            view.posts[ytPostId]?.status === "draft" && view.posts[ytPostId]?.scheduledAt === null,
        ),
        // MCP agent still cannot re-schedule without fresh human approval
        Story.provide(
          CurrentActor,
          mcpMember(wsId, ownerId, "owner", "claude", ["workspace:publish"]),
        ),
        Story.when(
          new SchedulePost({
            postId: ytPostId,
            scheduledAt,
            timeZone: TimeZone.make("America/New_York"),
            workspaceId: wsId,
          }),
        ),
        Story.rejected(
          new HumanSessionRequired({
            action: "schedule a YouTube post without explicit human approval",
          }),
        ),
        // WebhookEndpoint cannot be overwritten or resurrected after revocation
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new RegisterWebhookEndpoint({
            endpointId: hookId,
            events: ["post.published"],
            secret: Redacted.make("whsec_c2VjcmV0"),
            url: "https://hooks.example.com/peal",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          hookRef,
          new WebhookEndpointRegistered({
            endpointId: hookId,
            events: ["post.published"],
            secret: Redacted.make("whsec_c2VjcmV0"),
            url: "https://hooks.example.com/peal",
            workspaceId: wsId,
          }),
        ),
        Story.replied({ endpointId: hookId }),
        Story.when(new RevokeWebhookEndpoint({ endpointId: hookId, workspaceId: wsId })),
        Story.then(hookRef, new WebhookEndpointRevoked({ endpointId: hookId, workspaceId: wsId })),
        Story.when(
          new RegisterWebhookEndpoint({
            endpointId: hookId,
            events: ["post.published"],
            secret: Redacted.make("whsec_c2VjcmV0"),
            url: "https://hooks.example.com/peal",
            workspaceId: wsId,
          }),
        ),
        Story.rejected(new WebhookAlreadyExists()),
      );
    },
  );

  it.effect(
    "clears YouTube human approval and blocks MCP/API scheduling when firstComment is edited after approval",
    () => {
      const ytPostId = PostId.make("post_yt_fc_reapproval");
      const ytTargetId = PostTargetId.make("tgt_yt_fc_reapproval");
      const ytAccountId = SocialAccountId.make("sa_yt_fc_reapproval");
      const ytPostRef = Post.ref(ytPostId);
      const scheduledAt = DateTime.makeUnsafe("2026-12-16T19:00:00Z");

      return publishingStory(
        Story.provide(
          CurrentActor,
          mcpMember(wsId, ownerId, "owner", "claude", [
            "workspace:read",
            "workspace:write",
            "workspace:publish",
          ]),
        ),
        Story.when(
          new CreatePost({
            idempotencyKey: "idem_yt_fc_reapproval",
            parts: [{ mediaIds: [], text: "YouTube release walkthrough #Shorts" }],
            postId: ytPostId,
            targets: [
              {
                firstComment: "Original approved first comment",
                platform: "youtube",
                socialAccountId: ytAccountId,
                targetId: ytTargetId,
              },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.then(
          ytPostRef,
          new PostCreated({
            idempotencyKey: "idem_yt_fc_reapproval",
            parts: [{ mediaIds: [], text: "YouTube release walkthrough #Shorts" }],
            postId: ytPostId,
            targets: [
              {
                firstComment: "Original approved first comment",
                platform: "youtube",
                socialAccountId: ytAccountId,
                targetId: ytTargetId,
              },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.replied({ postId: ytPostId }),
        // Human reviewer explicitly approves the video + original first comment
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new ReviewPost({
            comment: "Approved video and comment",
            decision: "approved",
            postId: ytPostId,
            reviewerName: "Maya Chen",
            revision: 0,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          ytPostRef,
          new PostReviewed({
            comment: "Approved video and comment",
            decision: "approved",
            postId: ytPostId,
            reviewerName: "Maya Chen",
            revision: 0,
            workspaceId: wsId,
          }),
        ),
        // MCP agent edits ONLY firstComment after human approval
        Story.provide(
          CurrentActor,
          mcpMember(wsId, ownerId, "owner", "claude", [
            "workspace:read",
            "workspace:write",
            "workspace:publish",
          ]),
        ),
        Story.when(
          new UpdatePost({
            parts: [{ mediaIds: [], text: "YouTube release walkthrough #Shorts" }],
            postId: ytPostId,
            targets: [
              {
                firstComment: "Unapproved edited first comment",
                platform: "youtube",
                socialAccountId: ytAccountId,
                targetId: ytTargetId,
              },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.then(
          ytPostRef,
          new PostUpdated({
            parts: [{ mediaIds: [], text: "YouTube release walkthrough #Shorts" }],
            postId: ytPostId,
            revision: 1,
            targets: [
              {
                firstComment: "Unapproved edited first comment",
                platform: "youtube",
                socialAccountId: ytAccountId,
                targetId: ytTargetId,
              },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.cancelScheduledPublish, {
          postId: ytPostId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.cancelScheduledPublish, { cancelled: true }),
        // Scheduling is now blocked until a human approves the edited first comment again
        Story.when(
          new SchedulePost({
            postId: ytPostId,
            scheduledAt,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.rejected(
          new HumanSessionRequired({
            action: "schedule a YouTube post without explicit human approval",
          }),
        ),
        // Re-approval by a human unlocks scheduling again
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new ReviewPost({
            comment: "Re-approved after first comment edit",
            decision: "approved",
            postId: ytPostId,
            reviewerName: "Maya Chen",
            revision: 1,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          ytPostRef,
          new PostReviewed({
            comment: "Re-approved after first comment edit",
            decision: "approved",
            postId: ytPostId,
            reviewerName: "Maya Chen",
            revision: 1,
            workspaceId: wsId,
          }),
        ),
        Story.provide(
          CurrentActor,
          mcpMember(wsId, ownerId, "owner", "claude", ["workspace:publish"]),
        ),
        Story.when(
          new SchedulePost({
            postId: ytPostId,
            scheduledAt,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.then(
          ytPostRef,
          new PostScheduled({
            approvedByHuman: true,
            postId: ytPostId,
            scheduledAt,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.enqueueScheduledPublish, {
          postId: ytPostId,
          scheduledAt,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.enqueueScheduledPublish, { queued: true }),
        Story.call(PublishDispatcher.emitWebhook, {
          eventType: "post.scheduled",
          postId: ytPostId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.emitWebhook, { queued: true }),
      );
    },
  );

  it.effect(
    "resets failed targets to pending on retry and clears approved status on post edit (BUG-058)",
    () => {
      const retryPostId = PostId.make("post_retry_multi");
      const retryPostRef = Post.ref(retryPostId);
      const tgtLi = PostTargetId.make("tgt_retry_li");
      const tgtX = PostTargetId.make("tgt_retry_x");
      const liAcc = SocialAccountId.make("acc_retry_li");
      const xAcc = SocialAccountId.make("acc_retry_x");

      return publishingStory(
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new CreatePost({
            idempotencyKey: "idem_retry_multi",
            parts: [{ mediaIds: [], text: "Initial announcement" }],
            postId: retryPostId,
            targets: [
              { platform: "linkedin", socialAccountId: liAcc, targetId: tgtLi },
              { platform: "x", socialAccountId: xAcc, targetId: tgtX },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.then(
          retryPostRef,
          new PostCreated({
            idempotencyKey: "idem_retry_multi",
            parts: [{ mediaIds: [], text: "Initial announcement" }],
            postId: retryPostId,
            targets: [
              { platform: "linkedin", socialAccountId: liAcc, targetId: tgtLi },
              { platform: "x", socialAccountId: xAcc, targetId: tgtX },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.replied({ postId: retryPostId }),
        Story.when(
          new ReviewPost({
            comment: "Looks good",
            decision: "approved",
            postId: retryPostId,
            reviewerName: "Maya Chen",
            revision: 0,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          retryPostRef,
          new PostReviewed({
            comment: "Looks good",
            decision: "approved",
            postId: retryPostId,
            reviewerName: "Maya Chen",
            revision: 0,
            workspaceId: wsId,
          }),
        ),
        // Editing an approved post resets status back to draft alongside clearing approvedByHuman
        Story.when(
          new UpdatePost({
            parts: [{ mediaIds: [], text: "Updated announcement" }],
            postId: retryPostId,
            targets: [
              { platform: "linkedin", socialAccountId: liAcc, targetId: tgtLi },
              { platform: "x", socialAccountId: xAcc, targetId: tgtX },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.then(
          retryPostRef,
          new PostUpdated({
            parts: [{ mediaIds: [], text: "Updated announcement" }],
            postId: retryPostId,
            revision: 1,
            targets: [
              { platform: "linkedin", socialAccountId: liAcc, targetId: tgtLi },
              { platform: "x", socialAccountId: xAcc, targetId: tgtX },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.cancelScheduledPublish, {
          postId: retryPostId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.cancelScheduledPublish, { cancelled: true }),
        Story.view(WorkspacePosts, wsId, (view) => view.posts[retryPostId]?.status === "draft"),
        // Re-approve and fail both targets in round 1
        Story.when(
          new ReviewPost({
            comment: "Re-approved",
            decision: "approved",
            postId: retryPostId,
            reviewerName: "Maya Chen",
            revision: 1,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          retryPostRef,
          new PostReviewed({
            comment: "Re-approved",
            decision: "approved",
            postId: retryPostId,
            reviewerName: "Maya Chen",
            revision: 1,
            workspaceId: wsId,
          }),
        ),
        Story.provide(CurrentActor, system("publish-worker")),
        Story.when(new StartPostPublishing({ postId: retryPostId, workspaceId: wsId })),
        Story.then(
          retryPostRef,
          new PostPublishingStarted({ postId: retryPostId, round: 1, workspaceId: wsId }),
        ),
        Story.when(
          new RecordTargetOutcome({
            failureReason: "LinkedIn 503",
            liveVerification: "unknown",
            permalink: null,
            platformPostId: null,
            postId: retryPostId,
            status: "failed",
            targetId: tgtLi,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          retryPostRef,
          new TargetOutcomeRecorded({
            failureReason: "LinkedIn 503",
            liveVerification: "unknown",
            nextPostStatus: "publishing",
            permalink: null,
            platform: "linkedin",
            platformPostId: null,
            postId: retryPostId,
            round: 1,
            socialAccountId: liAcc,
            status: "failed",
            targetId: tgtLi,
            workspaceId: wsId,
          }),
        ),
        Story.when(
          new RecordTargetOutcome({
            failureReason: "X 503",
            liveVerification: "unknown",
            permalink: null,
            platformPostId: null,
            postId: retryPostId,
            status: "failed",
            targetId: tgtX,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          retryPostRef,
          new TargetOutcomeRecorded({
            failureReason: "X 503",
            liveVerification: "unknown",
            nextPostStatus: "failed",
            permalink: null,
            platform: "x",
            platformPostId: null,
            postId: retryPostId,
            round: 1,
            settledTargets: [
              {
                failureReason: "LinkedIn 503",
                liveVerification: "unknown",
                permalink: null,
                platform: "linkedin",
                socialAccountId: liAcc,
                status: "failed",
                targetId: tgtLi,
              },
              {
                failureReason: "X 503",
                liveVerification: "unknown",
                permalink: null,
                platform: "x",
                socialAccountId: xAcc,
                status: "failed",
                targetId: tgtX,
              },
            ],
            socialAccountId: xAcc,
            status: "failed",
            targetId: tgtX,
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.emitWebhook, {
          eventType: "post.failed",
          postId: retryPostId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.emitWebhook, { queued: true }),
        ...expectStubbedWorkspaceWebhook(retryPostId),
        // Retry round 2: resetting failed targets to pending keeps post "publishing" after first target succeeds
        Story.when(new StartPostPublishing({ postId: retryPostId, workspaceId: wsId })),
        Story.then(
          retryPostRef,
          new PostPublishingStarted({ postId: retryPostId, round: 2, workspaceId: wsId }),
        ),
        Story.when(
          new RecordTargetOutcome({
            failureReason: null,
            liveVerification: "verifiedPublic",
            permalink: "https://linkedin.com/posts/ok",
            platformPostId: "li_ok",
            postId: retryPostId,
            status: "published",
            targetId: tgtLi,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          retryPostRef,
          new TargetOutcomeRecorded({
            failureReason: null,
            liveVerification: "verifiedPublic",
            nextPostStatus: "publishing",
            permalink: "https://linkedin.com/posts/ok",
            platform: "linkedin",
            platformPostId: "li_ok",
            postId: retryPostId,
            round: 2,
            socialAccountId: liAcc,
            status: "published",
            targetId: tgtLi,
            workspaceId: wsId,
          }),
        ),
        Story.when(
          new RecordTargetOutcome({
            failureReason: null,
            liveVerification: "verifiedPublic",
            permalink: "https://x.com/peal/status/ok",
            platformPostId: "x_ok",
            postId: retryPostId,
            status: "published",
            targetId: tgtX,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          retryPostRef,
          new TargetOutcomeRecorded({
            failureReason: null,
            liveVerification: "verifiedPublic",
            nextPostStatus: "published",
            permalink: "https://x.com/peal/status/ok",
            platform: "x",
            platformPostId: "x_ok",
            postId: retryPostId,
            round: 2,
            settledTargets: [
              {
                failureReason: null,
                liveVerification: "verifiedPublic",
                permalink: "https://linkedin.com/posts/ok",
                platform: "linkedin",
                socialAccountId: liAcc,
                status: "published",
                targetId: tgtLi,
              },
              {
                failureReason: null,
                liveVerification: "verifiedPublic",
                permalink: "https://x.com/peal/status/ok",
                platform: "x",
                socialAccountId: xAcc,
                status: "published",
                targetId: tgtX,
              },
            ],
            socialAccountId: xAcc,
            status: "published",
            targetId: tgtX,
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.emitWebhook, {
          eventType: "post.published",
          postId: retryPostId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.emitWebhook, { queued: true }),
        ...expectStubbedWorkspaceWebhook(retryPostId),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.view(WorkspacePosts, wsId, (view) => {
          expect(view.posts[retryPostId]?.status).toBe("published");
        }),
      );
    },
  );

  it.effect(
    "guards terminal posts, terminal targets, cancelled scheduling, System YouTube scheduling, and Ready media from failure",
    () => {
      const mediaId = MediaAssetId.make("med_ready_guard");
      const mediaRef = MediaAsset.ref(mediaId);
      const cancelledPostId = PostId.make("post_cancel_guard");
      const cancelledPostRef = Post.ref(cancelledPostId);
      const multiPostId = PostId.make("post_terminal_target_guard");
      const multiPostRef = Post.ref(multiPostId);
      const ytSystemPostId = PostId.make("post_yt_sys_guard");
      const ytSystemPostRef = Post.ref(ytSystemPostId);
      const tgtA = PostTargetId.make("tgt_guard_a");
      const tgtB = PostTargetId.make("tgt_guard_b");
      const tgtYt = PostTargetId.make("tgt_guard_yt");
      const saLi = SocialAccountId.make("sa_guard_li");
      const saX = SocialAccountId.make("sa_guard_x");
      const saYt = SocialAccountId.make("sa_guard_yt");
      const scheduledAt = DateTime.makeUnsafe("2026-12-18T12:00:00Z");

      return publishingStory(
        // 1. Ready MediaAsset ignores MarkMediaFailed
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new ReserveMediaUpload({
            byteSize: 1024,
            contentType: "image/png",
            fileName: "banner.png",
            mediaId,
            storageKey: `workspaces/${wsId}/media/${mediaId}/banner.png`,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          mediaRef,
          new MediaUploadReserved({
            byteSize: 1024,
            contentType: "image/png",
            fileName: "banner.png",
            mediaId,
            storageKey: `workspaces/${wsId}/media/${mediaId}/banner.png`,
            workspaceId: wsId,
          }),
        ),
        Story.replied({ mediaId }),
        Story.when(
          new MarkMediaReady({
            byteSize: 1024,
            durationMs: null,
            height: 600,
            mediaId,
            sha256: "sha256_banner",
            width: 1200,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          mediaRef,
          new MediaMarkedReady({
            byteSize: 1024,
            contentType: "image/png",
            durationMs: null,
            height: 600,
            mediaId,
            sha256: "sha256_banner",
            width: 1200,
            workspaceId: wsId,
          }),
        ),
        ...expectStubbedWorkspaceWebhook(mediaId),
        // Stale failure on already-Ready media emits no event
        Story.when(
          new MarkMediaFailed({
            mediaId,
            reason: "Stale upload timeout",
            workspaceId: wsId,
          }),
        ),
        Story.then(mediaRef),
        // 2. Cancelled post rejects SchedulePost and ignores stale RecordTargetOutcome
        Story.when(
          new CreatePost({
            idempotencyKey: "idem_cancel_guard",
            parts: [{ mediaIds: [], text: "To be cancelled" }],
            postId: cancelledPostId,
            targets: [{ platform: "linkedin", socialAccountId: saLi, targetId: tgtA }],
            workspaceId: wsId,
          }),
        ),
        Story.then(
          cancelledPostRef,
          new PostCreated({
            idempotencyKey: "idem_cancel_guard",
            parts: [{ mediaIds: [], text: "To be cancelled" }],
            postId: cancelledPostId,
            targets: [{ platform: "linkedin", socialAccountId: saLi, targetId: tgtA }],
            workspaceId: wsId,
          }),
        ),
        Story.replied({ postId: cancelledPostId }),
        Story.when(new CancelPost({ postId: cancelledPostId, workspaceId: wsId })),
        Story.then(
          cancelledPostRef,
          new PostCancelled({ postId: cancelledPostId, workspaceId: wsId }),
        ),
        Story.call(PublishDispatcher.cancelScheduledPublish, {
          postId: cancelledPostId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.cancelScheduledPublish, { cancelled: true }),
        Story.when(
          new SchedulePost({
            postId: cancelledPostId,
            scheduledAt,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.rejected(new PostCannotSchedule()),
        Story.provide(CurrentActor, system("publish-worker")),
        Story.when(
          new RecordTargetOutcome({
            failureReason: "Late worker result",
            liveVerification: "unknown",
            permalink: null,
            platformPostId: null,
            postId: cancelledPostId,
            status: "failed",
            targetId: tgtA,
            workspaceId: wsId,
          }),
        ),
        Story.then(cancelledPostRef),
        // 3. System actor cannot SchedulePost for YouTube without explicit human approval
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new CreatePost({
            idempotencyKey: "idem_yt_sys_guard",
            parts: [{ mediaIds: [], text: "YouTube video" }],
            postId: ytSystemPostId,
            targets: [{ platform: "youtube", socialAccountId: saYt, targetId: tgtYt }],
            workspaceId: wsId,
          }),
        ),
        Story.then(
          ytSystemPostRef,
          new PostCreated({
            idempotencyKey: "idem_yt_sys_guard",
            parts: [{ mediaIds: [], text: "YouTube video" }],
            postId: ytSystemPostId,
            targets: [{ platform: "youtube", socialAccountId: saYt, targetId: tgtYt }],
            workspaceId: wsId,
          }),
        ),
        Story.replied({ postId: ytSystemPostId }),
        Story.provide(CurrentActor, system("queue-scheduler")),
        Story.when(
          new SchedulePost({
            postId: ytSystemPostId,
            scheduledAt,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.rejected(
          new HumanSessionRequired({
            action: "schedule a YouTube post without explicit human approval",
          }),
        ),
        // 4. Published target and published post ignore stale failure outcomes
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new CreatePost({
            idempotencyKey: "idem_terminal_target",
            parts: [{ mediaIds: [], text: "Multi-target post" }],
            postId: multiPostId,
            targets: [
              { platform: "linkedin", socialAccountId: saLi, targetId: tgtA },
              { platform: "x", socialAccountId: saX, targetId: tgtB },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.then(
          multiPostRef,
          new PostCreated({
            idempotencyKey: "idem_terminal_target",
            parts: [{ mediaIds: [], text: "Multi-target post" }],
            postId: multiPostId,
            targets: [
              { platform: "linkedin", socialAccountId: saLi, targetId: tgtA },
              { platform: "x", socialAccountId: saX, targetId: tgtB },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.replied({ postId: multiPostId }),
        Story.when(
          new ReviewPost({
            comment: "Approved",
            decision: "approved",
            postId: multiPostId,
            reviewerName: "Owner",
            revision: 0,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          multiPostRef,
          new PostReviewed({
            comment: "Approved",
            decision: "approved",
            postId: multiPostId,
            reviewerName: "Owner",
            revision: 0,
            workspaceId: wsId,
          }),
        ),
        Story.provide(CurrentActor, system("publish-worker")),
        Story.when(new StartPostPublishing({ postId: multiPostId, workspaceId: wsId })),
        Story.then(
          multiPostRef,
          new PostPublishingStarted({ postId: multiPostId, round: 1, workspaceId: wsId }),
        ),
        Story.when(
          new RecordTargetOutcome({
            failureReason: null,
            liveVerification: "verifiedPublic",
            permalink: "https://linkedin.com/posts/ok1",
            platformPostId: "li_ok1",
            postId: multiPostId,
            status: "published",
            targetId: tgtA,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          multiPostRef,
          new TargetOutcomeRecorded({
            failureReason: null,
            liveVerification: "verifiedPublic",
            nextPostStatus: "publishing",
            permalink: "https://linkedin.com/posts/ok1",
            platform: "linkedin",
            platformPostId: "li_ok1",
            postId: multiPostId,
            round: 1,
            socialAccountId: saLi,
            status: "published",
            targetId: tgtA,
            workspaceId: wsId,
          }),
        ),
        // Target A succeeds while Target B is still pending -> post remains "publishing"
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.view(WorkspacePosts, wsId, (view) => {
          expect(view.posts[multiPostId]?.status).toBe("publishing");
        }),
        // CancelPost must reject while publishing so in-flight published metadata is never dropped
        Story.when(new CancelPost({ postId: multiPostId, workspaceId: wsId })),
        Story.rejected(
          new Forbidden({ reason: "Cannot cancel a post while publishing is in progress." }),
        ),
        // Stale failure on already-published target A is ignored
        Story.provide(CurrentActor, system("publish-worker")),
        Story.when(
          new RecordTargetOutcome({
            failureReason: "Stale retry error",
            liveVerification: "unknown",
            permalink: null,
            platformPostId: null,
            postId: multiPostId,
            status: "failed",
            targetId: tgtA,
            workspaceId: wsId,
          }),
        ),
        Story.then(multiPostRef),
        // Target B succeeds -> post becomes published
        Story.when(
          new RecordTargetOutcome({
            failureReason: null,
            liveVerification: "verifiedPublic",
            permalink: "https://x.com/peal/status/ok1",
            platformPostId: "x_ok1",
            postId: multiPostId,
            status: "published",
            targetId: tgtB,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          multiPostRef,
          new TargetOutcomeRecorded({
            failureReason: null,
            liveVerification: "verifiedPublic",
            nextPostStatus: "published",
            permalink: "https://x.com/peal/status/ok1",
            platform: "x",
            platformPostId: "x_ok1",
            postId: multiPostId,
            round: 1,
            settledTargets: [
              {
                failureReason: null,
                liveVerification: "verifiedPublic",
                permalink: "https://linkedin.com/posts/ok1",
                platform: "linkedin",
                socialAccountId: saLi,
                status: "published",
                targetId: tgtA,
              },
              {
                failureReason: null,
                liveVerification: "verifiedPublic",
                permalink: "https://x.com/peal/status/ok1",
                platform: "x",
                socialAccountId: saX,
                status: "published",
                targetId: tgtB,
              },
            ],
            socialAccountId: saX,
            status: "published",
            targetId: tgtB,
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.emitWebhook, {
          eventType: "post.published",
          postId: multiPostId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.emitWebhook, { queued: true }),
        ...expectStubbedWorkspaceWebhook(multiPostId),
        // Stale failure on already-published post is ignored and preserves "published"
        Story.when(
          new RecordTargetOutcome({
            failureReason: "Late timeout",
            liveVerification: "unknown",
            permalink: null,
            platformPostId: null,
            postId: multiPostId,
            status: "failed",
            targetId: tgtB,
            workspaceId: wsId,
          }),
        ),
        Story.then(multiPostRef),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.view(WorkspacePosts, wsId, (view) => {
          expect(view.posts[multiPostId]?.status).toBe("published");
          expect(view.posts[cancelledPostId]?.status).toBe("cancelled");
        }),
      );
    },
  );

  it.effect(
    "preserves already-published target status across UpdatePost, SchedulePost, and retry rounds in Post aggregate and WorkspacePosts view",
    () => {
      const partialPostId = PostId.make("post_partial_preserve_1");
      const dropFailedPostId = PostId.make("post_partial_drop_failed_1");
      const tgtA = PostTargetId.make("tgt_preserve_a");
      const tgtB = PostTargetId.make("tgt_preserve_b");
      const saLi = SocialAccountId.make("sa_li_preserve");
      const saX = SocialAccountId.make("sa_x_preserve");
      const partialRef = Post.ref(partialPostId);
      const dropRef = Post.ref(dropFailedPostId);
      const scheduledAt = DateTime.makeUnsafe("2026-12-20T12:00:00Z");
      const retryScheduledAt = DateTime.makeUnsafe("2026-12-21T15:00:00Z");

      return publishingStory(
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new CreatePost({
            idempotencyKey: "idem_partial_preserve_1",
            parts: [{ mediaIds: [], text: "Initial post copy" }],
            postId: partialPostId,
            targets: [
              { platform: "linkedin", socialAccountId: saLi, targetId: tgtA },
              { platform: "x", socialAccountId: saX, targetId: tgtB },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.then(
          partialRef,
          new PostCreated({
            idempotencyKey: "idem_partial_preserve_1",
            parts: [{ mediaIds: [], text: "Initial post copy" }],
            postId: partialPostId,
            targets: [
              { platform: "linkedin", socialAccountId: saLi, targetId: tgtA },
              { platform: "x", socialAccountId: saX, targetId: tgtB },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.replied({ postId: partialPostId }),
        Story.view(WorkspacePosts, wsId, (view) => {
          const targets = view.posts[partialPostId]?.targets ?? [];
          expect(targets.find((target) => target.targetId === tgtA)?.status).toBe("pending");
          expect(targets.find((target) => target.targetId === tgtB)?.status).toBe("pending");
        }),
        Story.when(
          new SchedulePost({
            postId: partialPostId,
            revision: 0,
            scheduledAt,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.then(
          partialRef,
          new PostScheduled({
            approvedByHuman: true,
            postId: partialPostId,
            scheduledAt,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.enqueueScheduledPublish, {
          postId: partialPostId,
          scheduledAt,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.enqueueScheduledPublish, { queued: true }),
        Story.call(PublishDispatcher.emitWebhook, {
          eventType: "post.scheduled",
          postId: partialPostId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.emitWebhook, { queued: true }),
        Story.provide(CurrentActor, system("publish-worker")),
        Story.when(new StartPostPublishing({ postId: partialPostId, workspaceId: wsId })),
        Story.then(
          partialRef,
          new PostPublishingStarted({ postId: partialPostId, round: 1, workspaceId: wsId }),
        ),
        // Target A succeeds, Target B fails -> partialFailure with per-target statuses in view
        Story.when(
          new RecordTargetOutcome({
            failureReason: null,
            liveVerification: "verifiedPublic",
            permalink: "https://linkedin.com/posts/preserve-1",
            platformPostId: "li_preserve_1",
            postId: partialPostId,
            status: "published",
            targetId: tgtA,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          partialRef,
          new TargetOutcomeRecorded({
            failureReason: null,
            liveVerification: "verifiedPublic",
            nextPostStatus: "publishing",
            permalink: "https://linkedin.com/posts/preserve-1",
            platform: "linkedin",
            platformPostId: "li_preserve_1",
            postId: partialPostId,
            round: 1,
            socialAccountId: saLi,
            status: "published",
            targetId: tgtA,
            workspaceId: wsId,
          }),
        ),
        Story.when(
          new RecordTargetOutcome({
            failureReason: "422 rejected",
            liveVerification: "unknown",
            permalink: null,
            platformPostId: null,
            postId: partialPostId,
            status: "failed",
            targetId: tgtB,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          partialRef,
          new TargetOutcomeRecorded({
            failureReason: "422 rejected",
            liveVerification: "unknown",
            nextPostStatus: "partialFailure",
            permalink: null,
            platform: "x",
            platformPostId: null,
            postId: partialPostId,
            round: 1,
            settledTargets: [
              {
                failureReason: null,
                liveVerification: "verifiedPublic",
                permalink: "https://linkedin.com/posts/preserve-1",
                platform: "linkedin",
                socialAccountId: saLi,
                status: "published",
                targetId: tgtA,
              },
              {
                failureReason: "422 rejected",
                liveVerification: "unknown",
                permalink: null,
                platform: "x",
                socialAccountId: saX,
                status: "failed",
                targetId: tgtB,
              },
            ],
            socialAccountId: saX,
            status: "failed",
            targetId: tgtB,
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.emitWebhook, {
          eventType: "post.failed",
          postId: partialPostId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.emitWebhook, { queued: true }),
        ...expectStubbedWorkspaceWebhook(partialPostId),
        ...expectStubbedWorkspaceWebhook(partialPostId),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.view(WorkspacePosts, wsId, (view) => {
          const entry = view.posts[partialPostId];
          expect(entry?.status).toBe("partialFailure");
          expect(entry?.targets?.find((target) => target.targetId === tgtA)?.status).toBe(
            "published",
          );
          expect(entry?.targets?.find((target) => target.targetId === tgtB)?.status).toBe("failed");
        }),
        // UpdatePost on partialFailure MUST preserve tgtA as "published" while resetting tgtB to "pending"
        Story.when(
          new UpdatePost({
            parts: [{ mediaIds: [], text: "Fixed post copy for X" }],
            postId: partialPostId,
            targets: [
              { platform: "linkedin", socialAccountId: saLi, targetId: tgtA },
              { platform: "x", socialAccountId: saX, targetId: tgtB },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.then(
          partialRef,
          new PostUpdated({
            parts: [{ mediaIds: [], text: "Fixed post copy for X" }],
            postId: partialPostId,
            revision: 1,
            targets: [
              { platform: "linkedin", socialAccountId: saLi, targetId: tgtA },
              { platform: "x", socialAccountId: saX, targetId: tgtB },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.cancelScheduledPublish, {
          postId: partialPostId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.cancelScheduledPublish, { cancelled: true }),
        Story.view(WorkspacePosts, wsId, (view) => {
          const entry = view.posts[partialPostId];
          expect(entry?.status).toBe("draft");
          expect(entry?.targets?.find((target) => target.targetId === tgtA)?.status).toBe(
            "published",
          );
          expect(entry?.targets?.find((target) => target.targetId === tgtB)?.status).toBe(
            "pending",
          );
        }),
        // Reschedule + StartPostPublishing + only Target B records published -> post settles directly to "published"!
        Story.when(
          new SchedulePost({
            postId: partialPostId,
            revision: 1,
            scheduledAt: retryScheduledAt,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.then(
          partialRef,
          new PostScheduled({
            approvedByHuman: true,
            postId: partialPostId,
            scheduledAt: retryScheduledAt,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.enqueueScheduledPublish, {
          postId: partialPostId,
          scheduledAt: retryScheduledAt,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.enqueueScheduledPublish, { queued: true }),
        Story.call(PublishDispatcher.emitWebhook, {
          eventType: "post.scheduled",
          postId: partialPostId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.emitWebhook, { queued: true }),
        Story.provide(CurrentActor, system("publish-worker")),
        Story.when(new StartPostPublishing({ postId: partialPostId, workspaceId: wsId })),
        Story.then(
          partialRef,
          new PostPublishingStarted({ postId: partialPostId, round: 2, workspaceId: wsId }),
        ),
        // Recording outcome on tgtB alone settles the post to "published" because tgtA stayed "published"
        Story.when(
          new RecordTargetOutcome({
            failureReason: null,
            liveVerification: "verifiedPublic",
            permalink: "https://x.com/peal/status/preserve-2",
            platformPostId: "x_preserve_2",
            postId: partialPostId,
            status: "published",
            targetId: tgtB,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          partialRef,
          new TargetOutcomeRecorded({
            failureReason: null,
            liveVerification: "verifiedPublic",
            nextPostStatus: "published",
            permalink: "https://x.com/peal/status/preserve-2",
            platform: "x",
            platformPostId: "x_preserve_2",
            postId: partialPostId,
            round: 2,
            settledTargets: [
              {
                failureReason: null,
                liveVerification: "verifiedPublic",
                permalink: "https://linkedin.com/posts/preserve-1",
                platform: "linkedin",
                socialAccountId: saLi,
                status: "published",
                targetId: tgtA,
              },
              {
                failureReason: null,
                liveVerification: "verifiedPublic",
                permalink: "https://x.com/peal/status/preserve-2",
                platform: "x",
                socialAccountId: saX,
                status: "published",
                targetId: tgtB,
              },
            ],
            socialAccountId: saX,
            status: "published",
            targetId: tgtB,
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.emitWebhook, {
          eventType: "post.published",
          postId: partialPostId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.emitWebhook, { queued: true }),
        ...expectStubbedWorkspaceWebhook(partialPostId),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.view(WorkspacePosts, wsId, (view) => {
          const entry = view.posts[partialPostId];
          expect(entry?.status).toBe("published");
          expect(entry?.targets?.find((target) => target.targetId === tgtA)?.status).toBe(
            "published",
          );
          expect(entry?.targets?.find((target) => target.targetId === tgtB)?.status).toBe(
            "published",
          );
        }),
        // Updating a partialFailure post to remove the failed target settles it to "published"
        Story.when(
          new CreatePost({
            idempotencyKey: "idem_drop_failed_1",
            parts: [{ mediaIds: [], text: "Drop failed target test" }],
            postId: dropFailedPostId,
            targets: [
              { platform: "linkedin", socialAccountId: saLi, targetId: tgtA },
              { platform: "x", socialAccountId: saX, targetId: tgtB },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.then(
          dropRef,
          new PostCreated({
            idempotencyKey: "idem_drop_failed_1",
            parts: [{ mediaIds: [], text: "Drop failed target test" }],
            postId: dropFailedPostId,
            targets: [
              { platform: "linkedin", socialAccountId: saLi, targetId: tgtA },
              { platform: "x", socialAccountId: saX, targetId: tgtB },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.replied({ postId: dropFailedPostId }),
        Story.when(
          new SchedulePost({
            postId: dropFailedPostId,
            revision: 0,
            scheduledAt,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.then(
          dropRef,
          new PostScheduled({
            approvedByHuman: true,
            postId: dropFailedPostId,
            scheduledAt,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.enqueueScheduledPublish, {
          postId: dropFailedPostId,
          scheduledAt,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.enqueueScheduledPublish, { queued: true }),
        Story.call(PublishDispatcher.emitWebhook, {
          eventType: "post.scheduled",
          postId: dropFailedPostId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.emitWebhook, { queued: true }),
        Story.provide(CurrentActor, system("publish-worker")),
        Story.when(new StartPostPublishing({ postId: dropFailedPostId, workspaceId: wsId })),
        Story.then(
          dropRef,
          new PostPublishingStarted({ postId: dropFailedPostId, round: 1, workspaceId: wsId }),
        ),
        Story.when(
          new RecordTargetOutcome({
            failureReason: null,
            liveVerification: "verifiedPublic",
            permalink: "https://linkedin.com/posts/drop-1",
            platformPostId: "li_drop_1",
            postId: dropFailedPostId,
            status: "published",
            targetId: tgtA,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          dropRef,
          new TargetOutcomeRecorded({
            failureReason: null,
            liveVerification: "verifiedPublic",
            nextPostStatus: "publishing",
            permalink: "https://linkedin.com/posts/drop-1",
            platform: "linkedin",
            platformPostId: "li_drop_1",
            postId: dropFailedPostId,
            round: 1,
            socialAccountId: saLi,
            status: "published",
            targetId: tgtA,
            workspaceId: wsId,
          }),
        ),
        Story.when(
          new RecordTargetOutcome({
            failureReason: "422 rejected",
            liveVerification: "unknown",
            permalink: null,
            platformPostId: null,
            postId: dropFailedPostId,
            status: "failed",
            targetId: tgtB,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          dropRef,
          new TargetOutcomeRecorded({
            failureReason: "422 rejected",
            liveVerification: "unknown",
            nextPostStatus: "partialFailure",
            permalink: null,
            platform: "x",
            platformPostId: null,
            postId: dropFailedPostId,
            round: 1,
            settledTargets: [
              {
                failureReason: null,
                liveVerification: "verifiedPublic",
                permalink: "https://linkedin.com/posts/drop-1",
                platform: "linkedin",
                socialAccountId: saLi,
                status: "published",
                targetId: tgtA,
              },
              {
                failureReason: "422 rejected",
                liveVerification: "unknown",
                permalink: null,
                platform: "x",
                socialAccountId: saX,
                status: "failed",
                targetId: tgtB,
              },
            ],
            socialAccountId: saX,
            status: "failed",
            targetId: tgtB,
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.emitWebhook, {
          eventType: "post.failed",
          postId: dropFailedPostId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.emitWebhook, { queued: true }),
        ...expectStubbedWorkspaceWebhook(dropFailedPostId),
        ...expectStubbedWorkspaceWebhook(dropFailedPostId),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new UpdatePost({
            parts: [{ mediaIds: [], text: "Drop failed target test" }],
            postId: dropFailedPostId,
            targets: [{ platform: "linkedin", socialAccountId: saLi, targetId: tgtA }],
            workspaceId: wsId,
          }),
        ),
        Story.then(
          dropRef,
          new PostUpdated({
            parts: [{ mediaIds: [], text: "Drop failed target test" }],
            postId: dropFailedPostId,
            revision: 1,
            targets: [{ platform: "linkedin", socialAccountId: saLi, targetId: tgtA }],
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.cancelScheduledPublish, {
          postId: dropFailedPostId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.cancelScheduledPublish, { cancelled: true }),
        Story.view(WorkspacePosts, wsId, (view) => {
          expect(view.posts[dropFailedPostId]?.status).toBe("published");
        }),
        // Confirm Post aggregate itself settled to terminal "published" (cannot be rescheduled)
        Story.when(
          new SchedulePost({
            postId: dropFailedPostId,
            scheduledAt: retryScheduledAt,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.rejected(new PostCannotSchedule()),
      );
    },
  );

  it("mergeTargetsOnPostUpdate preserves published targets while resetting failed and adding new targets", () => {
    const tgtPublished = PostTargetId.make("tgt_m_pub");
    const tgtFailed = PostTargetId.make("tgt_m_fail");
    const tgtNew = PostTargetId.make("tgt_m_new");
    const saLi = SocialAccountId.make("sa_li_m");
    const saX = SocialAccountId.make("sa_x_m");
    const saBs = SocialAccountId.make("sa_bs_m");

    const merged = mergeTargetsOnPostUpdate(
      {
        [tgtPublished]: {
          failureReason: null,
          liveVerification: "verifiedPublic",
          permalink: "https://linkedin.com/posts/m1",
          platformPostId: "li_m1",
          spec: { platform: "linkedin", socialAccountId: saLi, targetId: tgtPublished },
          status: "published",
        },
        [tgtFailed]: {
          failureReason: "422 rejected",
          liveVerification: "unknown",
          permalink: null,
          platformPostId: null,
          spec: { platform: "x", socialAccountId: saX, targetId: tgtFailed },
          status: "failed",
        },
      },
      [
        { platform: "linkedin", socialAccountId: saLi, targetId: tgtPublished },
        { platform: "x", socialAccountId: saX, targetId: tgtFailed },
        { platform: "bluesky", socialAccountId: saBs, targetId: tgtNew },
      ],
    );

    expect(merged[tgtPublished]?.status).toBe("published");
    expect(merged[tgtPublished]?.platformPostId).toBe("li_m1");
    expect(merged[tgtFailed]?.status).toBe("pending");
    expect(merged[tgtFailed]?.failureReason).toBeNull();
    expect(merged[tgtNew]?.status).toBe("pending");
    expect(merged[tgtNew]?.spec.platform).toBe("bluesky");
  });

  it.effect(
    "preserves target firstComment and part altTextByMediaId through CreatePost, UpdatePost, and WorkspacePosts",
    () => {
      const postId = PostId.make("post_fc_alt_1");
      const mediaA = MediaAssetId.make("med_fc_a");
      const mediaB = MediaAssetId.make("med_fc_b");
      const tgtLi = PostTargetId.make("tgt_fc_li");
      const tgtX = PostTargetId.make("tgt_fc_x");
      const saLi = SocialAccountId.make("sa_fc_li");
      const saX = SocialAccountId.make("sa_fc_x");
      const postRef = Post.ref(postId);

      const initialParts = [
        {
          altTextByMediaId: { [mediaA]: "Architecture diagram with latency numbers" },
          mediaIds: [mediaA],
          text: "Initial launch copy",
        },
        {
          mediaIds: [],
          text: "Thread reply 2/2",
        },
      ];
      const initialTargets = [
        {
          firstComment: "Full benchmark report: https://peal.example/q4",
          platform: "linkedin" as const,
          socialAccountId: saLi,
          targetId: tgtLi,
        },
        {
          overrideParts: [
            {
              altTextByMediaId: { [mediaA]: "Short X alt text" },
              mediaIds: [mediaA],
              text: "Short X hook",
            },
          ],
          platform: "x" as const,
          socialAccountId: saX,
          targetId: tgtX,
        },
      ];

      const updatedParts = [
        {
          altTextByMediaId: {
            [mediaA]: "Updated architecture diagram",
            [mediaB]: "Close-up of sensor enclosure",
          },
          mediaIds: [mediaA, mediaB],
          text: "Updated launch copy",
        },
      ];
      const updatedTargets = [
        {
          firstComment: "Updated first comment link: https://peal.example/q4-v2",
          platform: "linkedin" as const,
          socialAccountId: saLi,
          targetId: tgtLi,
        },
      ];

      return publishingStory(
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new CreatePost({
            idempotencyKey: "idem_fc_alt_1",
            parts: initialParts,
            postId,
            targets: initialTargets,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          postRef,
          new PostCreated({
            idempotencyKey: "idem_fc_alt_1",
            parts: initialParts,
            postId,
            targets: initialTargets,
            workspaceId: wsId,
          }),
        ),
        Story.replied({ postId }),
        Story.view(WorkspacePosts, wsId, (view) => {
          const summary = view.posts[postId];
          expect(summary?.parts?.[0]?.altTextByMediaId).toEqual({
            [mediaA]: "Architecture diagram with latency numbers",
          });
          expect(summary?.targets?.find((target) => target.targetId === tgtLi)?.firstComment).toBe(
            "Full benchmark report: https://peal.example/q4",
          );
          expect(
            summary?.targets?.find((target) => target.targetId === tgtX)?.overrideParts?.[0]
              ?.altTextByMediaId,
          ).toEqual({ [mediaA]: "Short X alt text" });
        }),
        Story.when(
          new UpdatePost({
            parts: updatedParts,
            postId,
            targets: updatedTargets,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          postRef,
          new PostUpdated({
            parts: updatedParts,
            postId,
            revision: 1,
            targets: updatedTargets,
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.cancelScheduledPublish, {
          postId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.cancelScheduledPublish, { cancelled: true }),
        Story.view(WorkspacePosts, wsId, (view) => {
          const summary = view.posts[postId];
          expect(summary?.parts?.[0]?.altTextByMediaId).toEqual({
            [mediaA]: "Updated architecture diagram",
            [mediaB]: "Close-up of sensor enclosure",
          });
          expect(summary?.targets?.find((target) => target.targetId === tgtLi)?.firstComment).toBe(
            "Updated first comment link: https://peal.example/q4-v2",
          );
        }),
      );
    },
  );

  it("decodes legacy PostPart, PostTargetSpec, PostSummaryTarget, PostCreated, PostUpdated, and PostState payloads omitting firstComment, altTextByMediaId, and title", () => {
    const legacyPart = Schema.decodeSync(PostPart)({
      mediaIds: ["med_legacy_1"],
      text: "Legacy post body",
    });
    expect(legacyPart.altTextByMediaId).toBeUndefined();

    const legacyTarget = Schema.decodeSync(PostTargetSpec)({
      platform: "linkedin",
      socialAccountId: "sa_legacy_1",
      targetId: "tgt_legacy_1",
    });
    expect(legacyTarget.firstComment).toBeUndefined();

    const legacySummaryTarget = Schema.decodeSync(PostSummaryTarget)({
      platform: "instagram",
      socialAccountId: "sa_legacy_2",
      status: "published",
      targetId: "tgt_legacy_2",
    });
    expect(legacySummaryTarget.firstComment).toBeUndefined();

    const legacyCreated = Schema.decodeSync(PostCreated)({
      _tag: "PostCreated",
      idempotencyKey: "idem_legacy_1",
      parts: [{ mediaIds: ["med_legacy_1"], text: "Legacy post body" }],
      postId: "post_legacy_1",
      targets: [
        {
          platform: "linkedin",
          socialAccountId: "sa_legacy_1",
          targetId: "tgt_legacy_1",
        },
      ],
      workspaceId: "ws_pub",
    });
    expect(legacyCreated.title).toBeUndefined();
    expect(Object.hasOwn(legacyCreated, "title")).toBe(false);

    const legacyUpdated = Schema.decodeSync(PostUpdated)({
      _tag: "PostUpdated",
      parts: [{ mediaIds: ["med_legacy_1"], text: "Updated legacy post body" }],
      postId: "post_legacy_1",
      targets: [
        {
          platform: "linkedin",
          socialAccountId: "sa_legacy_1",
          targetId: "tgt_legacy_1",
        },
      ],
      workspaceId: "ws_pub",
    });
    expect(legacyUpdated.title).toBeUndefined();
    expect(Object.hasOwn(legacyUpdated, "title")).toBe(false);

    const legacyState = Schema.decodeSync(PostState)({
      _tag: "Existing",
      approvedByHuman: false,
      idempotencyKey: "idem_legacy_1",
      parts: [{ mediaIds: ["med_legacy_1"], text: "Legacy post body" }],
      postId: "post_legacy_1",
      round: 0,
      scheduledAt: null,
      status: "draft",
      targets: {
        tgt_legacy_1: {
          failureReason: null,
          liveVerification: "pending",
          permalink: null,
          platformPostId: null,
          spec: {
            platform: "linkedin",
            socialAccountId: "sa_legacy_1",
            targetId: "tgt_legacy_1",
          },
          status: "pending",
        },
      },
      timeZone: null,
      workspaceId: "ws_pub",
    });
    expect(legacyState._tag).toBe("Existing");
    if (legacyState._tag === "Existing") {
      expect(legacyState.parts[0]?.altTextByMediaId).toBeUndefined();
      expect(legacyState.targets["tgt_legacy_1"]?.spec.firstComment).toBeUndefined();
      expect(legacyState.title).toBeUndefined();
      expect(Object.hasOwn(legacyState, "title")).toBe(false);
    }
  });

  it("enforces maxPostTitleLength (200 chars pass, 201 fail) on PostTitle", () => {
    const exactMax = "a".repeat(maxPostTitleLength);
    expect(Schema.decodeSync(PostTitle)(exactMax)).toBe(exactMax);
    expect(Schema.decodeSync(PostTitle)("")).toBe("");
    expect(() => Schema.decodeSync(PostTitle)("a".repeat(maxPostTitleLength + 1))).toThrow();
  });

  it.effect(
    "syncs optional post title across create, omitted-title update, explicit replace/clear, and full publish/retry lifecycle",
    () => {
      const titledPostId = PostId.make("post_title_lifecycle_1");
      const titledPostRef = Post.ref(titledPostId);
      const untitledPostId = PostId.make("post_title_absent_1");
      const untitledPostRef = Post.ref(untitledPostId);
      const clearedPostId = PostId.make("post_title_cleared_1");
      const clearedPostRef = Post.ref(clearedPostId);
      const targetId = PostTargetId.make("tgt_title_li_1");
      const socialAccountId = SocialAccountId.make("sa_title_li_1");
      const targets = [{ platform: "linkedin" as const, socialAccountId, targetId }];
      const scheduledAt = DateTime.makeUnsafe("2026-12-26T14:00:00Z");

      return publishingStory(
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        // 1. Create without title -> key absent in WorkspacePosts view (not undefined)
        Story.when(
          new CreatePost({
            idempotencyKey: "idem_title_absent",
            parts: [{ mediaIds: [], text: "Untitled body" }],
            postId: untitledPostId,
            targets,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          untitledPostRef,
          new PostCreated({
            idempotencyKey: "idem_title_absent",
            parts: [{ mediaIds: [], text: "Untitled body" }],
            postId: untitledPostId,
            targets,
            workspaceId: wsId,
          }),
        ),
        Story.replied({ postId: untitledPostId }),
        Story.view(WorkspacePosts, wsId, (view) => {
          const summary = view.posts[untitledPostId];
          expect(summary).toBeDefined();
          if (summary !== undefined) {
            expect(Object.hasOwn(summary, "title")).toBe(false);
          }
        }),
        // 2. Create with title (padded with spaces) -> view trims it; UpdatePost without title keeps it
        Story.when(
          new CreatePost({
            idempotencyKey: "idem_title_lifecycle",
            parts: [{ mediaIds: [], text: "Initial body" }],
            postId: titledPostId,
            targets,
            title: "  Q4 Launch Brief  ",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          titledPostRef,
          new PostCreated({
            idempotencyKey: "idem_title_lifecycle",
            parts: [{ mediaIds: [], text: "Initial body" }],
            postId: titledPostId,
            targets,
            title: "  Q4 Launch Brief  ",
            workspaceId: wsId,
          }),
        ),
        Story.replied({ postId: titledPostId }),
        Story.view(WorkspacePosts, wsId, (view) => {
          expect(view.posts[titledPostId]?.title).toBe("Q4 Launch Brief");
        }),
        Story.when(
          new UpdatePost({
            parts: [{ mediaIds: [], text: "Edited body without title" }],
            postId: titledPostId,
            targets,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          titledPostRef,
          new PostUpdated({
            parts: [{ mediaIds: [], text: "Edited body without title" }],
            postId: titledPostId,
            revision: 1,
            targets,
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.cancelScheduledPublish, {
          postId: titledPostId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.cancelScheduledPublish, { cancelled: true }),
        Story.state(titledPostRef, (state) => {
          expect(state._tag).toBe("Existing");
          if (state._tag === "Existing") {
            expect(state.title).toBe("  Q4 Launch Brief  ");
          }
        }),
        Story.view(WorkspacePosts, wsId, (view) => {
          expect(view.posts[titledPostId]?.title).toBe("Q4 Launch Brief");
        }),
        // 3. UpdatePost with new title replaces it
        Story.when(
          new UpdatePost({
            parts: [{ mediaIds: [], text: "Final body" }],
            postId: titledPostId,
            targets,
            title: "  Q4 Launch Final  ",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          titledPostRef,
          new PostUpdated({
            parts: [{ mediaIds: [], text: "Final body" }],
            postId: titledPostId,
            revision: 2,
            targets,
            title: "  Q4 Launch Final  ",
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.cancelScheduledPublish, {
          postId: titledPostId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.cancelScheduledPublish, { cancelled: true }),
        Story.view(WorkspacePosts, wsId, (view) => {
          expect(view.posts[titledPostId]?.title).toBe("Q4 Launch Final");
        }),
        // 4. Title survives submit -> review -> schedule -> publish -> fail -> retry -> publish
        Story.when(new SubmitPostForReview({ postId: titledPostId, workspaceId: wsId })),
        Story.then(
          titledPostRef,
          new PostSubmittedForReview({ postId: titledPostId, workspaceId: wsId }),
        ),
        Story.when(
          new ReviewPost({
            comment: "Looks great",
            decision: "approved",
            postId: titledPostId,
            reviewerName: "Alex",
            revision: 2,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          titledPostRef,
          new PostReviewed({
            comment: "Looks great",
            decision: "approved",
            postId: titledPostId,
            reviewerName: "Alex",
            revision: 2,
            workspaceId: wsId,
          }),
        ),
        Story.when(
          new SchedulePost({
            postId: titledPostId,
            revision: 2,
            scheduledAt,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.then(
          titledPostRef,
          new PostScheduled({
            approvedByHuman: true,
            postId: titledPostId,
            scheduledAt,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.enqueueScheduledPublish, {
          postId: titledPostId,
          scheduledAt,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.enqueueScheduledPublish, { queued: true }),
        Story.call(PublishDispatcher.emitWebhook, {
          eventIdentity: "seq_6",
          eventType: "post.scheduled",
          postId: titledPostId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.emitWebhook, { queued: true }),
        Story.when(new StartPostPublishing({ postId: titledPostId, workspaceId: wsId })),
        Story.then(
          titledPostRef,
          new PostPublishingStarted({ postId: titledPostId, round: 1, workspaceId: wsId }),
        ),
        Story.provide(CurrentActor, system("publish-worker")),
        Story.when(
          new RecordTargetOutcome({
            failureReason: "Transient upstream error",
            liveVerification: "pending",
            permalink: null,
            platformPostId: null,
            postId: titledPostId,
            status: "failed",
            targetId,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          titledPostRef,
          new TargetOutcomeRecorded({
            failureReason: "Transient upstream error",
            liveVerification: "pending",
            nextPostStatus: "failed",
            permalink: null,
            platform: "linkedin",
            platformPostId: null,
            postId: titledPostId,
            round: 1,
            settledTargets: [
              {
                failureReason: "Transient upstream error",
                liveVerification: "pending",
                permalink: null,
                platform: "linkedin",
                socialAccountId,
                status: "failed",
                targetId,
              },
            ],
            socialAccountId,
            status: "failed",
            targetId,
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.emitWebhook, {
          eventIdentity: "seq_8",
          eventType: "post.failed",
          postId: titledPostId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.emitWebhook, { queued: true }),
        ...expectStubbedWorkspaceWebhook(titledPostId),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(new StartPostPublishing({ postId: titledPostId, workspaceId: wsId })),
        Story.then(
          titledPostRef,
          new PostPublishingStarted({ postId: titledPostId, round: 2, workspaceId: wsId }),
        ),
        Story.provide(CurrentActor, system("publish-worker")),
        Story.when(
          new RecordTargetOutcome({
            failureReason: null,
            liveVerification: "verifiedPublic",
            permalink: "https://linkedin.example/posts/title-final",
            platformPostId: "li_title_final",
            postId: titledPostId,
            status: "published",
            targetId,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          titledPostRef,
          new TargetOutcomeRecorded({
            failureReason: null,
            liveVerification: "verifiedPublic",
            nextPostStatus: "published",
            permalink: "https://linkedin.example/posts/title-final",
            platform: "linkedin",
            platformPostId: "li_title_final",
            postId: titledPostId,
            round: 2,
            settledTargets: [
              {
                failureReason: null,
                liveVerification: "verifiedPublic",
                permalink: "https://linkedin.example/posts/title-final",
                platform: "linkedin",
                socialAccountId,
                status: "published",
                targetId,
              },
            ],
            socialAccountId,
            status: "published",
            targetId,
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.emitWebhook, {
          eventIdentity: "seq_10",
          eventType: "post.published",
          postId: titledPostId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.emitWebhook, { queued: true }),
        ...expectStubbedWorkspaceWebhook(titledPostId),
        Story.state(titledPostRef, (state) => {
          expect(state._tag).toBe("Existing");
          if (state._tag === "Existing") {
            expect(state.status).toBe("published");
            expect(state.title).toBe("  Q4 Launch Final  ");
          }
        }),
        Story.view(WorkspacePosts, wsId, (view) => {
          expect(view.posts[titledPostId]?.status).toBe("published");
          expect(view.posts[titledPostId]?.title).toBe("Q4 Launch Final");
        }),
        // 5. Clearing title with "" and "   " stores "" in the view (with key present)
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new CreatePost({
            idempotencyKey: "idem_title_clear",
            parts: [{ mediaIds: [], text: "Clearable post" }],
            postId: clearedPostId,
            targets,
            title: "Initial title",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          clearedPostRef,
          new PostCreated({
            idempotencyKey: "idem_title_clear",
            parts: [{ mediaIds: [], text: "Clearable post" }],
            postId: clearedPostId,
            targets,
            title: "Initial title",
            workspaceId: wsId,
          }),
        ),
        Story.replied({ postId: clearedPostId }),
        Story.when(
          new UpdatePost({
            parts: [{ mediaIds: [], text: "Clearable post" }],
            postId: clearedPostId,
            targets,
            title: "   ",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          clearedPostRef,
          new PostUpdated({
            parts: [{ mediaIds: [], text: "Clearable post" }],
            postId: clearedPostId,
            revision: 1,
            targets,
            title: "   ",
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.cancelScheduledPublish, {
          postId: clearedPostId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.cancelScheduledPublish, { cancelled: true }),
        Story.view(WorkspacePosts, wsId, (view) => {
          const summary = view.posts[clearedPostId];
          expect(summary).toBeDefined();
          if (summary !== undefined) {
            expect(Object.hasOwn(summary, "title")).toBe(true);
            expect(summary.title).toBe("");
          }
        }),
        Story.when(
          new UpdatePost({
            parts: [{ mediaIds: [], text: "Clearable post v2" }],
            postId: clearedPostId,
            targets,
            title: "",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          clearedPostRef,
          new PostUpdated({
            parts: [{ mediaIds: [], text: "Clearable post v2" }],
            postId: clearedPostId,
            revision: 2,
            targets,
            title: "",
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.cancelScheduledPublish, {
          postId: clearedPostId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.cancelScheduledPublish, { cancelled: true }),
        Story.view(WorkspacePosts, wsId, (view) => {
          const summary = view.posts[clearedPostId];
          expect(summary).toBeDefined();
          if (summary !== undefined) {
            expect(Object.hasOwn(summary, "title")).toBe(true);
            expect(summary.title).toBe("");
          }
        }),
      );
    },
  );

  it.effect(
    "preserves already-published target outcomes across UpdatePost when targetId shifts after removing or reordering failed targets (R3-F1)",
    () => {
      const postIdOnlyPublished = PostId.make("post_r3_f1_only_pub");
      const postRefOnlyPublished = Post.ref(postIdOnlyPublished);
      const postIdWithNewSibling = PostId.make("post_r3_f1_with_sibling");
      const postRefWithNewSibling = Post.ref(postIdWithNewSibling);
      const xAcc = SocialAccountId.make("sa_r3_x");
      const liAcc = SocialAccountId.make("sa_r3_li");
      const bskyAcc = SocialAccountId.make("sa_r3_bsky");
      const scheduledAt = DateTime.makeUnsafe("2026-12-22T15:00:00Z");

      return publishingStory(
        // Case A: [x (tgt_x_1), linkedin (tgt_linkedin_2)] -> LinkedIn published, X failed.
        // Removing X shifts LinkedIn to tgt_linkedin_1 -> post settles to published and cannot reschedule!
        Story.given(
          postRefOnlyPublished,
          new PostCreated({
            idempotencyKey: "idem_r3_f1_a",
            parts: [{ mediaIds: [], text: "Initial launch copy" }],
            postId: postIdOnlyPublished,
            targets: [
              {
                platform: "x",
                socialAccountId: xAcc,
                targetId: PostTargetId.make("tgt_x_1"),
              },
              {
                platform: "linkedin",
                socialAccountId: liAcc,
                targetId: PostTargetId.make("tgt_linkedin_2"),
              },
            ],
            workspaceId: wsId,
          }),
          new PostPublishingStarted({
            postId: postIdOnlyPublished,
            round: 1,
            workspaceId: wsId,
          }),
          new TargetOutcomeRecorded({
            failureReason: null,
            liveVerification: "verifiedPublic",
            nextPostStatus: "publishing",
            permalink: "https://www.linkedin.com/feed/update/urn:li:share:r3_a",
            platform: "linkedin",
            platformPostId: "urn:li:share:r3_a",
            postId: postIdOnlyPublished,
            socialAccountId: liAcc,
            status: "published",
            targetId: PostTargetId.make("tgt_linkedin_2"),
            workspaceId: wsId,
          }),
          new TargetOutcomeRecorded({
            failureReason: "X 422 rejected",
            liveVerification: "unknown",
            nextPostStatus: "partialFailure",
            permalink: null,
            platform: "x",
            platformPostId: null,
            postId: postIdOnlyPublished,
            socialAccountId: xAcc,
            status: "failed",
            targetId: PostTargetId.make("tgt_x_1"),
            workspaceId: wsId,
          }),
        ),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new UpdatePost({
            parts: [{ mediaIds: [], text: "Edited copy after removing X" }],
            postId: postIdOnlyPublished,
            targets: [
              {
                platform: "linkedin",
                socialAccountId: liAcc,
                targetId: PostTargetId.make("tgt_linkedin_1"),
              },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.then(
          postRefOnlyPublished,
          new PostUpdated({
            parts: [{ mediaIds: [], text: "Edited copy after removing X" }],
            postId: postIdOnlyPublished,
            revision: 1,
            targets: [
              {
                platform: "linkedin",
                socialAccountId: liAcc,
                targetId: PostTargetId.make("tgt_linkedin_1"),
              },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.cancelScheduledPublish, {
          postId: postIdOnlyPublished,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.cancelScheduledPublish, { cancelled: true }),
        // Because LinkedIn is preserved as published under tgt_linkedin_1, the post is now published.
        Story.when(
          new SchedulePost({
            postId: postIdOnlyPublished,
            scheduledAt,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.rejected(new PostCannotSchedule()),
        Story.view(WorkspacePosts, wsId, (view) => {
          const summary = view.posts[postIdOnlyPublished];
          expect(summary?.status).toBe("published");
          expect(summary?.targets).toEqual([
            expect.objectContaining({
              platform: "linkedin",
              socialAccountId: liAcc,
              status: "published",
              targetId: PostTargetId.make("tgt_linkedin_1"),
            }),
          ]);
        }),

        // Case B: Removing X shifts LinkedIn to tgt_linkedin_1 AND adds a new Bluesky target tgt_bsky_2.
        // LinkedIn remains published under tgt_linkedin_1 while Bluesky is pending; scheduling succeeds
        // and only Bluesky needs delivery.
        Story.given(
          postRefWithNewSibling,
          new PostCreated({
            idempotencyKey: "idem_r3_f1_b",
            parts: [{ mediaIds: [], text: "Initial launch copy B" }],
            postId: postIdWithNewSibling,
            targets: [
              {
                platform: "x",
                socialAccountId: xAcc,
                targetId: PostTargetId.make("tgt_x_1"),
              },
              {
                platform: "linkedin",
                socialAccountId: liAcc,
                targetId: PostTargetId.make("tgt_linkedin_2"),
              },
            ],
            workspaceId: wsId,
          }),
          new PostPublishingStarted({
            postId: postIdWithNewSibling,
            round: 1,
            workspaceId: wsId,
          }),
          new TargetOutcomeRecorded({
            failureReason: null,
            liveVerification: "verifiedPublic",
            nextPostStatus: "publishing",
            permalink: "https://www.linkedin.com/feed/update/urn:li:share:r3_b",
            platform: "linkedin",
            platformPostId: "urn:li:share:r3_b",
            postId: postIdWithNewSibling,
            socialAccountId: liAcc,
            status: "published",
            targetId: PostTargetId.make("tgt_linkedin_2"),
            workspaceId: wsId,
          }),
          new TargetOutcomeRecorded({
            failureReason: "X 422 rejected",
            liveVerification: "unknown",
            nextPostStatus: "partialFailure",
            permalink: null,
            platform: "x",
            platformPostId: null,
            postId: postIdWithNewSibling,
            socialAccountId: xAcc,
            status: "failed",
            targetId: PostTargetId.make("tgt_x_1"),
            workspaceId: wsId,
          }),
        ),
        Story.when(
          new UpdatePost({
            parts: [{ mediaIds: [], text: "Edited copy with Bluesky replacement" }],
            postId: postIdWithNewSibling,
            targets: [
              {
                platform: "linkedin",
                socialAccountId: liAcc,
                targetId: PostTargetId.make("tgt_linkedin_1"),
              },
              {
                platform: "bluesky",
                socialAccountId: bskyAcc,
                targetId: PostTargetId.make("tgt_bsky_2"),
              },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.then(
          postRefWithNewSibling,
          new PostUpdated({
            parts: [{ mediaIds: [], text: "Edited copy with Bluesky replacement" }],
            postId: postIdWithNewSibling,
            revision: 1,
            targets: [
              {
                platform: "linkedin",
                socialAccountId: liAcc,
                targetId: PostTargetId.make("tgt_linkedin_1"),
              },
              {
                platform: "bluesky",
                socialAccountId: bskyAcc,
                targetId: PostTargetId.make("tgt_bsky_2"),
              },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.cancelScheduledPublish, {
          postId: postIdWithNewSibling,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.cancelScheduledPublish, { cancelled: true }),
        Story.view(WorkspacePosts, wsId, (view) => {
          const summary = view.posts[postIdWithNewSibling];
          expect(summary?.status).toBe("draft");
          expect(
            summary?.targets?.find((target) => target.targetId === "tgt_linkedin_1")?.status,
          ).toBe("published");
          expect(summary?.targets?.find((target) => target.targetId === "tgt_bsky_2")?.status).toBe(
            "pending",
          );
        }),
      );
    },
  );

  it("mergeTargetsOnPostUpdate preserves exact-ID matches, rejects cross-account targetId reuse, and consumes each published target once", () => {
    const liAcc = SocialAccountId.make("sa_merge_li");
    const xAcc = SocialAccountId.make("sa_merge_x");
    const bskyAcc = SocialAccountId.make("sa_merge_bsky");
    const tgt1 = PostTargetId.make("tgt_1");
    const tgt2 = PostTargetId.make("tgt_2");
    const tgt3 = PostTargetId.make("tgt_3");

    const firstPublished = {
      failureReason: null,
      liveVerification: "verifiedPublic" as const,
      permalink: "https://linkedin.example/1",
      platformPostId: "li_1",
      spec: { platform: "linkedin" as const, socialAccountId: liAcc, targetId: tgt1 },
      status: "published" as const,
    };
    const secondPublished = {
      failureReason: null,
      liveVerification: "verifiedPublic" as const,
      permalink: "https://linkedin.example/2",
      platformPostId: "li_2",
      spec: { platform: "linkedin" as const, socialAccountId: liAcc, targetId: tgt2 },
      status: "published" as const,
    };
    const existing = {
      [tgt1]: firstPublished,
      [tgt2]: secondPublished,
    };

    // Exact match keeps each published target's own platformPostId when IDs are unchanged
    const exactMerged = mergeTargetsOnPostUpdate(existing, [
      { platform: "linkedin", socialAccountId: liAcc, targetId: tgt2 },
      { platform: "linkedin", socialAccountId: liAcc, targetId: tgt1 },
    ]);
    expect(exactMerged[tgt2]?.platformPostId).toBe("li_2");
    expect(exactMerged[tgt1]?.platformPostId).toBe("li_1");

    // Reusing a published targetId for a DIFFERENT platform/account must NOT inherit published status,
    // and an unrelated new account must stay pending even while an old published target is unconsumed.
    const crossAccountMerged = mergeTargetsOnPostUpdate({ [tgt1]: firstPublished }, [
      { platform: "x", socialAccountId: xAcc, targetId: tgt1 },
      { platform: "bluesky", socialAccountId: bskyAcc, targetId: tgt2 },
    ]);
    expect(crossAccountMerged[tgt1]?.status).toBe("pending");
    expect(crossAccountMerged[tgt2]?.status).toBe("pending");

    // Consuming a single published target via fallback match only marks ONE incoming target published
    const singleConsumed = mergeTargetsOnPostUpdate({ [tgt1]: firstPublished }, [
      { platform: "linkedin", socialAccountId: liAcc, targetId: tgt2 },
      { platform: "linkedin", socialAccountId: liAcc, targetId: tgt3 },
    ]);
    expect(singleConsumed[tgt2]?.status).toBe("published");
    expect(singleConsumed[tgt2]?.platformPostId).toBe("li_1");
    expect(singleConsumed[tgt3]?.status).toBe("pending");

    // Duplicate incoming targetId only consumes the exact match once
    const duplicateExact = mergeTargetsOnPostUpdate({ [tgt1]: firstPublished }, [
      { platform: "linkedin", socialAccountId: liAcc, targetId: tgt1 },
      { platform: "linkedin", socialAccountId: liAcc, targetId: tgt1 },
    ]);
    expect(duplicateExact[tgt1]?.status).toBe("pending");
  });

  it.effect(
    "projects active webhook endpoints in WorkspaceWebhooks per workspace and removes revoked endpoints",
    () => {
      const wsOther = WorkspaceId.make("ws_pub_other");
      const otherOwnerId = UserId.make("usr_other_owner");
      const hook1 = WebhookEndpointId.make("wh_view_1");
      const hook2 = WebhookEndpointId.make("wh_view_2");
      const hookOther = WebhookEndpointId.make("wh_view_other");
      const hook1Ref = WebhookEndpoint.ref(hook1);
      const hook2Ref = WebhookEndpoint.ref(hook2);
      const hookOtherRef = WebhookEndpoint.ref(hookOther);

      return publishingStory(
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new RegisterWebhookEndpoint({
            endpointId: hook1,
            events: ["post.published", "post.failed"],
            secret: Redacted.make("whsec_synthetic_hook_one_0001"),
            url: "https://hooks.one.example/peal",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          hook1Ref,
          new WebhookEndpointRegistered({
            endpointId: hook1,
            events: ["post.published", "post.failed"],
            secret: Redacted.make("whsec_synthetic_hook_one_0001"),
            url: "https://hooks.one.example/peal",
            workspaceId: wsId,
          }),
        ),
        Story.replied({ endpointId: hook1 }),
        Story.when(
          new RegisterWebhookEndpoint({
            endpointId: hook2,
            events: ["social_account.reconnect_required"],
            secret: Redacted.make("whsec_synthetic_hook_two_0002"),
            url: "https://hooks.two.example/peal",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          hook2Ref,
          new WebhookEndpointRegistered({
            endpointId: hook2,
            events: ["social_account.reconnect_required"],
            secret: Redacted.make("whsec_synthetic_hook_two_0002"),
            url: "https://hooks.two.example/peal",
            workspaceId: wsId,
          }),
        ),
        Story.replied({ endpointId: hook2 }),
        Story.provide(CurrentActor, humanMember(wsOther, otherOwnerId, "owner")),
        Story.when(
          new RegisterWebhookEndpoint({
            endpointId: hookOther,
            events: ["post.scheduled"],
            secret: Redacted.make("whsec_synthetic_hook_other_0003"),
            url: "https://hooks.other.example/peal",
            workspaceId: wsOther,
          }),
        ),
        Story.then(
          hookOtherRef,
          new WebhookEndpointRegistered({
            endpointId: hookOther,
            events: ["post.scheduled"],
            secret: Redacted.make("whsec_synthetic_hook_other_0003"),
            url: "https://hooks.other.example/peal",
            workspaceId: wsOther,
          }),
        ),
        Story.replied({ endpointId: hookOther }),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(new RevokeWebhookEndpoint({ endpointId: hook1, workspaceId: wsId })),
        Story.then(hook1Ref, new WebhookEndpointRevoked({ endpointId: hook1, workspaceId: wsId })),
        Story.view(WorkspaceWebhooks, wsId, (view) => {
          expect(Object.keys(view.endpoints)).toEqual([hook2]);
          const remaining = view.endpoints[hook2];
          expect(remaining?.url).toBe("https://hooks.two.example/peal");
          expect(remaining?.events).toEqual(["social_account.reconnect_required"]);
          expect(DateTime.isDateTime(remaining?.createdAt)).toBe(true);
        }),
        Story.view(WorkspaceWebhooks, wsOther, (view) => {
          expect(Object.keys(view.endpoints)).toEqual([hookOther]);
          expect(view.endpoints[hookOther]?.url).toBe("https://hooks.other.example/peal");
        }),
      );
    },
  );

  it.effect(
    "prevents WorkspaceWebhooks signing secret leak in both view state and emitted /rpc events",
    () => {
      const hookId = WebhookEndpointId.make("wh_secret_guard");
      const hookRef = WebhookEndpoint.ref(hookId);
      const rawSecret = "whsec_synthetic_never_leak_9876543210";

      // Without `events: []`, Domain.View re-emits source events (`WebhookEndpointRegistered`,
      // including `secret`) to `/rpc` `WorkspaceWebhooks.events` callers.
      expect(WorkspaceWebhooks.definition.events).toEqual([]);
      // `WorkspaceQueueSlots` needs `version: 1` (with `key: Queue`) so cold reads populate
      // pre-existing slots before answering instead of returning `null`.
      expect(WorkspaceQueueSlots.definition.version).toBe(1);

      return publishingStory(
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new RegisterWebhookEndpoint({
            endpointId: hookId,
            events: ["post.published"],
            secret: Redacted.make(rawSecret),
            url: "https://hooks.guard.example/peal",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          hookRef,
          new WebhookEndpointRegistered({
            endpointId: hookId,
            events: ["post.published"],
            secret: Redacted.make(rawSecret),
            url: "https://hooks.guard.example/peal",
            workspaceId: wsId,
          }),
        ),
        Story.replied({ endpointId: hookId }),
        Story.view(WorkspaceWebhooks, wsId, (view) => {
          const encoded = Schema.encodeSync(Schema.fromJsonString(WorkspaceWebhooksViewState))(
            view,
          );
          expect(encoded).not.toContain("whsec_");
          expect(encoded).not.toContain(rawSecret);
          expect(encoded).toContain("https://hooks.guard.example/peal");
        }),
        Story.emitted(WorkspaceWebhooks, wsId, []),
      );
    },
  );

  it.effect(
    "enforces owner-only webhooks:manage / workspace:write reads on WorkspaceWebhooks and workspace:read on WorkspaceQueueSlots",
    () => {
      const wsOther = WorkspaceId.make("ws_other_auth");
      const editorId = UserId.make("usr_editor");
      const approverId = UserId.make("usr_approver");
      const otherOwnerId = UserId.make("usr_other_owner");
      const keyRead = ApiKeyId.make("key_read_only");
      const keyWrite = ApiKeyId.make("key_owner_write");

      const ownerActor = humanMember(wsId, ownerId, "owner");
      const actorsByToken = new Map<string, ReturnType<typeof humanMember>>([
        ["approver", humanMember(wsId, approverId, "approver")],
        ["editor", humanMember(wsId, editorId, "editor")],
        ["keyRead", apiKeyMember(wsId, ownerId, "owner", keyRead, ["workspace:read"])],
        [
          "keyWrite",
          apiKeyMember(wsId, ownerId, "owner", keyWrite, ["workspace:read", "workspace:write"]),
        ],
        ["otherOwner", humanMember(wsOther, otherOwnerId, "owner")],
        ["owner", ownerActor],
      ]);

      class PublishingReadAuthApi extends Domain.Api("PublishingReadAuthApi", {
        model: Publishing,
      }) {}

      const testSessionLayer = Layer.succeed(Session, (effect, options) => {
        const token = Headers.get(options.headers, "x-test-actor").pipe(
          Option.getOrElse(() => "owner"),
        );
        const actor = actorsByToken.get(token) ?? ownerActor;

        return Effect.provideService(effect, CurrentActor, actor);
      });

      const testMediaLibraryLayer = Layer.succeed(MediaLibrary, (effect) =>
        Effect.provideService(effect, LibraryFile, { listed: false }),
      );
      const testStoredMediaLayer = Layer.succeed(StoredMedia, (effect) => effect);

      const testDispatcherLayer = Layer.succeed(PublishDispatcher, {
        cancelScheduledPublish: () => Effect.succeed({ cancelled: true }),
        emitWebhook: () => Effect.succeed({ queued: true }),
        emitWorkspaceEvent: () => Effect.succeed({ queued: true }),
        enqueueLiveVerification: () => Effect.succeed({ queued: true }),
        enqueueScheduledPublish: () => Effect.succeed({ queued: true }),
      });

      const runtimeLayer = PublishingReadAuthApi.layerClientInProcess.pipe(
        Layer.provideMerge(Publishing.layer(PublishingHandlers)),
        Layer.provide(
          Layer.mergeAll(
            Domain.InMemory,
            testSessionLayer,
            testMediaLibraryLayer,
            testStoredMediaLayer,
            testDispatcherLayer,
          ),
        ),
      );

      return Effect.gen(function* () {
        const client = yield* PublishingReadAuthApi.Client;
        const headersFor = (token: string) => Headers.fromInput({ "x-test-actor": token });

        const ownerWh = yield* Effect.exit(
          client.WorkspaceWebhooks.get(wsId, { headers: headersFor("owner") }),
        );
        expect(Exit.isSuccess(ownerWh)).toBe(true);

        const keyWriteWh = yield* Effect.exit(
          client.WorkspaceWebhooks.get(wsId, { headers: headersFor("keyWrite") }),
        );
        expect(Exit.isSuccess(keyWriteWh)).toBe(true);

        for (const deniedToken of ["editor", "approver", "keyRead", "otherOwner"]) {
          const deniedWh = yield* Effect.exit(
            client.WorkspaceWebhooks.get(wsId, { headers: headersFor(deniedToken) }),
          );
          expect(Exit.isFailure(deniedWh)).toBe(true);
          if (Exit.isFailure(deniedWh)) {
            const maybeError = Cause.findErrorOption(deniedWh.cause);
            expect(Option.isSome(maybeError) && maybeError.value._tag === "Forbidden").toBe(true);
          }
        }

        // WorkspaceQueueSlots allows workspace members and read-only keys, blocks other workspaces
        const editorSlots = yield* Effect.exit(
          client.WorkspaceQueueSlots.get(wsId, { headers: headersFor("editor") }),
        );
        expect(Exit.isSuccess(editorSlots)).toBe(true);

        const keyReadSlots = yield* Effect.exit(
          client.WorkspaceQueueSlots.get(wsId, { headers: headersFor("keyRead") }),
        );
        expect(Exit.isSuccess(keyReadSlots)).toBe(true);

        const otherSlots = yield* Effect.exit(
          client.WorkspaceQueueSlots.get(wsId, { headers: headersFor("otherOwner") }),
        );
        expect(Exit.isFailure(otherSlots)).toBe(true);
        if (Exit.isFailure(otherSlots)) {
          const maybeError = Cause.findErrorOption(otherSlots.cause);
          expect(Option.isSome(maybeError) && maybeError.value._tag === "Forbidden").toBe(true);
        }
      }).pipe(Effect.provide(runtimeLayer));
    },
  );

  it.effect(
    "applies ChangeQueueSlots deltas atomically, preserves multiple slots on the same day, and merges concurrent devices",
    () => {
      const tz = TimeZone.make("Europe/Paris");
      const mon0900 = { dayOfWeek: 1, time: LocalTime.make({ hour: 9, minute: 0 }) };
      const mon1430 = { dayOfWeek: 1, time: LocalTime.make({ hour: 14, minute: 30 }) };
      const wed1430 = { dayOfWeek: 3, time: LocalTime.make({ hour: 14, minute: 30 }) };
      const fri1800 = { dayOfWeek: 5, time: LocalTime.make({ hour: 18, minute: 0 }) };
      const queueRef = Queue.ref(wsId);

      return publishingStory(
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        // Two devices without shared local state: A adds Monday 09:00, B adds Wednesday 14:30 -> both remain
        Story.when(
          new ChangeQueueSlots({
            add: [mon0900],
            remove: [],
            timeZone: tz,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          queueRef,
          new QueueSlotsConfigured({
            slots: [mon0900],
            timeZone: tz,
            workspaceId: wsId,
          }),
        ),
        Story.when(
          new ChangeQueueSlots({
            add: [wed1430],
            remove: [],
            timeZone: tz,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          queueRef,
          new QueueSlotsConfigured({
            slots: [mon0900, wed1430],
            timeZone: tz,
            workspaceId: wsId,
          }),
        ),
        // Same-day second slot (Mon 14:30), duplicate (Mon 09:00), remove missing (Fri 18:00),
        // remove existing (Wed 14:30), and same slot in both add+remove (Mon 09:00 -> add wins)
        Story.when(
          new ChangeQueueSlots({
            add: [mon1430, mon0900],
            remove: [wed1430, fri1800, mon0900],
            timeZone: tz,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          queueRef,
          new QueueSlotsConfigured({
            slots: [mon0900, mon1430],
            timeZone: tz,
            workspaceId: wsId,
          }),
        ),
        Story.view(WorkspaceQueueSlots, queueRef, {
          slots: [mon0900, mon1430],
          timeZone: tz,
        }),
        // Verify ConfigureQueueSlots still works alongside ChangeQueueSlots
        Story.when(
          new ConfigureQueueSlots({
            slots: [fri1800],
            timeZone: tz,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          queueRef,
          new QueueSlotsConfigured({
            slots: [fri1800],
            timeZone: tz,
            workspaceId: wsId,
          }),
        ),
        Story.view(WorkspaceQueueSlots, queueRef, {
          slots: [fri1800],
          timeZone: tz,
        }),
      );
    },
  );

  it.effect(
    "scrubs legacy plaintext webhook signing secrets via ScrubWebhookEndpointSecret while keeping active WorkspaceWebhooks intact",
    () => {
      const activeId = WebhookEndpointId.make("wh_scrub_active");
      const revokedId = WebhookEndpointId.make("wh_scrub_revoked");
      const activeRef = WebhookEndpoint.ref(activeId);
      const revokedRef = WebhookEndpoint.ref(revokedId);
      const legacyActiveSecret = "whsec_legacy_active_plain_0123456789";
      const legacyRevokedSecret = "whsec_legacy_revoked_plain_9876543210";

      expect(isRedactedWebhookSecret(legacyActiveSecret)).toBe(false);
      expect(isRedactedWebhookSecret(LEGACY_REDACTED_WEBHOOK_SECRET)).toBe(true);
      expect(isRedactedWebhookSecret(`redacted:${"a".repeat(64)}`)).toBe(true);
      expect(isRedactedWebhookSecret("redacted:not_hex_secret")).toBe(false);

      return publishingStory(
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new RegisterWebhookEndpoint({
            endpointId: activeId,
            events: ["post.published"],
            secret: Redacted.make(legacyActiveSecret),
            url: "https://hooks.scrub-active.example/peal",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          activeRef,
          new WebhookEndpointRegistered({
            endpointId: activeId,
            events: ["post.published"],
            secret: Redacted.make(legacyActiveSecret),
            url: "https://hooks.scrub-active.example/peal",
            workspaceId: wsId,
          }),
        ),
        Story.when(
          new RegisterWebhookEndpoint({
            endpointId: revokedId,
            events: ["post.failed"],
            secret: Redacted.make(legacyRevokedSecret),
            url: "https://hooks.scrub-revoked.example/peal",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          revokedRef,
          new WebhookEndpointRegistered({
            endpointId: revokedId,
            events: ["post.failed"],
            secret: Redacted.make(legacyRevokedSecret),
            url: "https://hooks.scrub-revoked.example/peal",
            workspaceId: wsId,
          }),
        ),
        Story.when(
          new RevokeWebhookEndpoint({
            endpointId: revokedId,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          revokedRef,
          new WebhookEndpointRevoked({
            endpointId: revokedId,
            workspaceId: wsId,
          }),
        ),
        Story.rewrite(activeRef, new ScrubWebhookEndpointSecret()),
        Story.rewrite(revokedRef, new ScrubWebhookEndpointSecret()),
        Story.state(activeRef, (state) => {
          expect(state._tag).toBe("Active");
          if (state._tag === "Active") {
            expect(Redacted.value(state.secret)).toBe(LEGACY_REDACTED_WEBHOOK_SECRET);
            expect(Redacted.value(state.secret)).not.toContain("whsec_");
          }
        }),
        Story.state(revokedRef, { _tag: "Revoked", workspaceId: wsId }),
        Story.view(WorkspaceWebhooks, wsId, (view) => {
          expect(view.endpoints[activeId]?.url).toBe("https://hooks.scrub-active.example/peal");
          expect(view.endpoints[revokedId]).toBeUndefined();
        }),
        // Re-running on already-redacted endpoints is a zero-change no-op.
        Story.rewrite(activeRef, new ScrubWebhookEndpointSecret()),
        Story.rewrite(revokedRef, new ScrubWebhookEndpointSecret()),
      );
    },
  );

  it.effect(
    "requires explicit human approval for TikTok Direct Post while allowing API/MCP agents to queue TikTok draftInbox",
    () => {
      const wsId = WorkspaceId.make("ws_tiktok_direct_gate");
      const ownerId = UserId.make("usr_tiktok_owner");
      const ttAccountId = SocialAccountId.make("soc_tiktok_gate");
      const directPostId = PostId.make("post_tiktok_direct_1");
      const defaultModePostId = PostId.make("post_tiktok_default_1");
      const draftInboxPostId = PostId.make("post_tiktok_inbox_1");
      const directTargetId = PostTargetId.make("tgt_tiktok_direct");
      const defaultTargetId = PostTargetId.make("tgt_tiktok_default");
      const inboxTargetId = PostTargetId.make("tgt_tiktok_inbox");
      const scheduledAt = DateTime.makeUnsafe("2026-12-26T15:00:00Z");
      const directRef = Post.ref(directPostId);
      const defaultRef = Post.ref(defaultModePostId);
      const inboxRef = Post.ref(draftInboxPostId);

      return publishingStory(
        Story.provide(
          CurrentActor,
          mcpMember(wsId, ownerId, "owner", "synthetic-agent", [
            "workspace:read",
            "workspace:write",
            "workspace:publish",
          ]),
        ),
        // 1. Explicit deliveryMode: "directPost" cannot be scheduled unattended by MCP/API
        Story.when(
          new CreatePost({
            idempotencyKey: "idem_tt_direct_1",
            parts: [{ mediaIds: [], text: "TikTok direct launch" }],
            postId: directPostId,
            targets: [
              {
                options: {
                  deliveryMode: "directPost",
                  platform: "tiktok",
                  privacyLevel: "PUBLIC_TO_EVERYONE",
                },
                platform: "tiktok",
                socialAccountId: ttAccountId,
                targetId: directTargetId,
              },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.then(
          directRef,
          new PostCreated({
            idempotencyKey: "idem_tt_direct_1",
            parts: [{ mediaIds: [], text: "TikTok direct launch" }],
            postId: directPostId,
            targets: [
              {
                options: {
                  deliveryMode: "directPost",
                  platform: "tiktok",
                  privacyLevel: "PUBLIC_TO_EVERYONE",
                },
                platform: "tiktok",
                socialAccountId: ttAccountId,
                targetId: directTargetId,
              },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.replied({ postId: directPostId }),
        Story.when(
          new SchedulePost({
            postId: directPostId,
            scheduledAt,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.rejected(
          new HumanSessionRequired({
            action: "schedule a TikTok direct post without explicit human approval",
          }),
        ),
        // 2. Omitted deliveryMode defaults to directPost -> also requires human approval
        Story.when(
          new CreatePost({
            idempotencyKey: "idem_tt_default_1",
            parts: [{ mediaIds: [], text: "TikTok default direct launch" }],
            postId: defaultModePostId,
            targets: [
              {
                options: { platform: "tiktok", privacyLevel: "PUBLIC_TO_EVERYONE" },
                platform: "tiktok",
                socialAccountId: ttAccountId,
                targetId: defaultTargetId,
              },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.then(
          defaultRef,
          new PostCreated({
            idempotencyKey: "idem_tt_default_1",
            parts: [{ mediaIds: [], text: "TikTok default direct launch" }],
            postId: defaultModePostId,
            targets: [
              {
                options: { platform: "tiktok", privacyLevel: "PUBLIC_TO_EVERYONE" },
                platform: "tiktok",
                socialAccountId: ttAccountId,
                targetId: defaultTargetId,
              },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.replied({ postId: defaultModePostId }),
        Story.when(
          new SchedulePost({
            postId: defaultModePostId,
            scheduledAt,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.rejected(
          new HumanSessionRequired({
            action: "schedule a TikTok direct post without explicit human approval",
          }),
        ),
        // 3. Human approval unlocks scheduling by MCP/API and publishing by System
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new ReviewPost({
            comment: "Reviewed creator_info & Music Usage Confirmation",
            decision: "approved",
            postId: directPostId,
            reviewerName: "Maya Chen",
            revision: 0,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          directRef,
          new PostReviewed({
            comment: "Reviewed creator_info & Music Usage Confirmation",
            decision: "approved",
            postId: directPostId,
            reviewerName: "Maya Chen",
            revision: 0,
            workspaceId: wsId,
          }),
        ),
        Story.provide(
          CurrentActor,
          mcpMember(wsId, ownerId, "owner", "synthetic-agent", [
            "workspace:read",
            "workspace:write",
            "workspace:publish",
          ]),
        ),
        Story.when(
          new SchedulePost({
            postId: directPostId,
            scheduledAt,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.then(
          directRef,
          new PostScheduled({
            approvedByHuman: true,
            postId: directPostId,
            scheduledAt,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.enqueueScheduledPublish, {
          postId: directPostId,
          scheduledAt,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.enqueueScheduledPublish, { queued: true }),
        Story.call(PublishDispatcher.emitWebhook, {
          eventType: "post.scheduled",
          postId: directPostId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.emitWebhook, { queued: true }),
        Story.provide(CurrentActor, system("publish-worker")),
        Story.when(new StartPostPublishing({ postId: directPostId, workspaceId: wsId })),
        Story.then(
          directRef,
          new PostPublishingStarted({ postId: directPostId, round: 1, workspaceId: wsId }),
        ),
        // 4. Updating a previously-approved TikTok Direct Post resets approvedByHuman -> human required again
        // And deliveryMode: "draftInbox" CAN still be scheduled unattended by MCP/API
        Story.provide(
          CurrentActor,
          mcpMember(wsId, ownerId, "owner", "synthetic-agent", [
            "workspace:read",
            "workspace:write",
            "workspace:publish",
          ]),
        ),
        Story.when(
          new CreatePost({
            idempotencyKey: "idem_tt_inbox_1",
            parts: [{ mediaIds: [], text: "TikTok draft inbox clip" }],
            postId: draftInboxPostId,
            targets: [
              {
                options: { deliveryMode: "draftInbox", platform: "tiktok" },
                platform: "tiktok",
                socialAccountId: ttAccountId,
                targetId: inboxTargetId,
              },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.then(
          inboxRef,
          new PostCreated({
            idempotencyKey: "idem_tt_inbox_1",
            parts: [{ mediaIds: [], text: "TikTok draft inbox clip" }],
            postId: draftInboxPostId,
            targets: [
              {
                options: { deliveryMode: "draftInbox", platform: "tiktok" },
                platform: "tiktok",
                socialAccountId: ttAccountId,
                targetId: inboxTargetId,
              },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.replied({ postId: draftInboxPostId }),
        Story.when(
          new SchedulePost({
            postId: draftInboxPostId,
            scheduledAt,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.then(
          inboxRef,
          new PostScheduled({
            approvedByHuman: false,
            postId: draftInboxPostId,
            scheduledAt,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.enqueueScheduledPublish, {
          postId: draftInboxPostId,
          scheduledAt,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.enqueueScheduledPublish, { queued: true }),
        Story.call(PublishDispatcher.emitWebhook, {
          eventType: "post.scheduled",
          postId: draftInboxPostId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.emitWebhook, { queued: true }),
        Story.provide(CurrentActor, system("publish-worker")),
        Story.when(new StartPostPublishing({ postId: draftInboxPostId, workspaceId: wsId })),
        Story.then(
          inboxRef,
          new PostPublishingStarted({ postId: draftInboxPostId, round: 1, workspaceId: wsId }),
        ),
      );
    },
  );

  it.effect(
    "propagates warnings, truncated failureReason, and platformPostId to WorkspacePosts/webhooks and isolates single-target RetryTarget",
    () => {
      const wsId = WorkspaceId.make("ws_pr_a4_story");
      const ownerId = UserId.make("usr_pr_a4_owner");
      const postId = PostId.make("post_pr_a4_1");
      const postRef = Post.ref(postId);
      const socA = SocialAccountId.make("soc_pr_a4_a");
      const socB = SocialAccountId.make("soc_pr_a4_b");
      const tgtA = PostTargetId.make("tgt_pr_a4_a");
      const tgtB = PostTargetId.make("tgt_pr_a4_b");
      const scheduledAt = DateTime.makeUnsafe("2026-12-30T15:00:00.000Z");
      const longReason = "E".repeat(2500);
      const truncatedReason = "E".repeat(2000);

      return publishingStory(
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new CreatePost({
            idempotencyKey: "idem_pr_a4_1",
            parts: [{ mediaIds: [], text: "PR-A4 warnings and retry isolation story" }],
            postId,
            targets: [
              { platform: "bluesky", socialAccountId: socA, targetId: tgtA },
              { platform: "linkedin", socialAccountId: socB, targetId: tgtB },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.then(
          postRef,
          new PostCreated({
            idempotencyKey: "idem_pr_a4_1",
            parts: [{ mediaIds: [], text: "PR-A4 warnings and retry isolation story" }],
            postId,
            targets: [
              { platform: "bluesky", socialAccountId: socA, targetId: tgtA },
              { platform: "linkedin", socialAccountId: socB, targetId: tgtB },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.replied({ postId }),
        Story.when(
          new SchedulePost({
            postId,
            revision: 0,
            scheduledAt,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.then(
          postRef,
          new PostScheduled({
            approvedByHuman: true,
            postId,
            scheduledAt,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.enqueueScheduledPublish, {
          postId,
          scheduledAt,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.enqueueScheduledPublish, { queued: true }),
        Story.call(PublishDispatcher.emitWebhook, {
          eventType: "post.scheduled",
          postId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.emitWebhook, { queued: true }),
        Story.provide(CurrentActor, system("publish-worker")),
        Story.when(new StartPostPublishing({ postId, workspaceId: wsId })),
        Story.then(postRef, new PostPublishingStarted({ postId, round: 1, workspaceId: wsId })),
        // Both targets fail in round 1 (with >2000 char failureReason truncated cleanly)
        Story.when(
          new RecordTargetOutcome({
            failureReason: longReason,
            liveVerification: "unknown",
            permalink: null,
            platformPostId: null,
            postId,
            status: "failed",
            targetId: tgtA,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          postRef,
          new TargetOutcomeRecorded({
            failureReason: truncatedReason,
            liveVerification: "unknown",
            nextPostStatus: "publishing",
            permalink: null,
            platform: "bluesky",
            platformPostId: null,
            postId,
            round: 1,
            socialAccountId: socA,
            status: "failed",
            targetId: tgtA,
            workspaceId: wsId,
          }),
        ),
        Story.when(
          new RecordTargetOutcome({
            failureReason: "LinkedIn 429 rate limited",
            liveVerification: "unknown",
            permalink: null,
            platformPostId: null,
            postId,
            status: "failed",
            targetId: tgtB,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          postRef,
          new TargetOutcomeRecorded({
            failureReason: "LinkedIn 429 rate limited",
            liveVerification: "unknown",
            nextPostStatus: "failed",
            permalink: null,
            platform: "linkedin",
            platformPostId: null,
            postId,
            round: 1,
            settledTargets: [
              {
                failureReason: truncatedReason,
                liveVerification: "unknown",
                permalink: null,
                platform: "bluesky",
                socialAccountId: socA,
                status: "failed",
                targetId: tgtA,
              },
              {
                failureReason: "LinkedIn 429 rate limited",
                liveVerification: "unknown",
                permalink: null,
                platform: "linkedin",
                socialAccountId: socB,
                status: "failed",
                targetId: tgtB,
              },
            ],
            socialAccountId: socB,
            status: "failed",
            targetId: tgtB,
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.emitWebhook, {
          eventType: "post.failed",
          postId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.emitWebhook, { queued: true }),
        Story.call(PublishDispatcher.emitWorkspaceEvent, { subjectId: postId, workspaceId: wsId }),
        Story.succeed(PublishDispatcher.emitWorkspaceEvent, { queued: true }),
        Story.view(WorkspacePosts, wsId, (view) => {
          const targetA = view.posts[postId]?.targets?.find((target) => target.targetId === tgtA);
          const targetB = view.posts[postId]?.targets?.find((target) => target.targetId === tgtB);
          expect(targetA?.failureReason).toBe(truncatedReason);
          expect(targetB?.failureReason).toBe("LinkedIn 429 rate limited");
        }),
        // Single-target RetryTarget resets ONLY tgtA, preserves tgtB as failed, and preserves scheduledAt!
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(new RetryTarget({ postId, targetId: tgtA, workspaceId: wsId })),
        Story.then(
          postRef,
          new TargetRetried({ postId, round: 2, targetId: tgtA, workspaceId: wsId }),
        ),
        Story.call(PublishDispatcher.enqueueScheduledPublish, {
          postId,
          retryTargetIds: [tgtA],
          round: 2,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.enqueueScheduledPublish, { queued: true }),
        // Retrying tgtA again while pending is rejected with TargetNotRetryable
        Story.when(new RetryTarget({ postId, targetId: tgtA, workspaceId: wsId })),
        Story.rejected(new TargetNotRetryable({ currentStatus: "pending", targetId: tgtA })),
        Story.view(WorkspacePosts, wsId, (view) => {
          const post = view.posts[postId];
          expect(post?.status).toBe("publishing");
          expect(post?.scheduledAt).toEqual(scheduledAt);
          const targetA = post?.targets?.find((target) => target.targetId === tgtA);
          const targetB = post?.targets?.find((target) => target.targetId === tgtB);
          expect(targetA?.status).toBe("pending");
          expect(targetA?.failureReason).toBeNull();
          expect(targetB?.status).toBe("failed");
          expect(targetB?.failureReason).toBe("LinkedIn 429 rate limited");
        }),
        // tgtA publishes live WITH warnings -> post settles as partialFailure (tgtB still failed),
        // warnings & platformPostId project to WorkspacePosts and post.finished/post.partial webhooks!
        Story.provide(CurrentActor, system("publish-worker")),
        Story.when(
          new RecordTargetOutcome({
            failureReason: null,
            liveVerification: "verifiedPublic",
            permalink: "https://bsky.app/profile/northstar/post/abc",
            platformPostId: "at://did:plc:northstar/app.bsky.feed.post/abc",
            postId,
            status: "published",
            targetId: tgtA,
            warnings: ["Root post published to Bluesky, but thread reply #2 failed"],
            workspaceId: wsId,
          }),
        ),
        Story.then(
          postRef,
          new TargetOutcomeRecorded({
            failureReason: null,
            liveVerification: "verifiedPublic",
            nextPostStatus: "partialFailure",
            permalink: "https://bsky.app/profile/northstar/post/abc",
            platform: "bluesky",
            platformPostId: "at://did:plc:northstar/app.bsky.feed.post/abc",
            postId,
            round: 2,
            settledTargets: [
              {
                failureReason: null,
                liveVerification: "verifiedPublic",
                permalink: "https://bsky.app/profile/northstar/post/abc",
                platform: "bluesky",
                socialAccountId: socA,
                status: "published",
                targetId: tgtA,
                warnings: ["Root post published to Bluesky, but thread reply #2 failed"],
              },
              {
                failureReason: "LinkedIn 429 rate limited",
                liveVerification: "unknown",
                permalink: null,
                platform: "linkedin",
                socialAccountId: socB,
                status: "failed",
                targetId: tgtB,
              },
            ],
            socialAccountId: socA,
            status: "published",
            targetId: tgtA,
            warnings: ["Root post published to Bluesky, but thread reply #2 failed"],
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.emitWebhook, {
          eventType: "post.failed",
          postId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.emitWebhook, { queued: true }),
        Story.call(PublishDispatcher.emitWorkspaceEvent, { subjectId: postId, workspaceId: wsId }),
        Story.succeed(PublishDispatcher.emitWorkspaceEvent, { queued: true }),
        Story.call(PublishDispatcher.emitWorkspaceEvent, { subjectId: postId, workspaceId: wsId }),
        Story.succeed(PublishDispatcher.emitWorkspaceEvent, { queued: true }),
        Story.view(WorkspacePosts, wsId, (view) => {
          const targetA = view.posts[postId]?.targets?.find((target) => target.targetId === tgtA);
          expect(targetA?.status).toBe("published");
          expect(targetA?.platformPostId).toBe("at://did:plc:northstar/app.bsky.feed.post/abc");
          expect(targetA?.warnings).toEqual([
            "Root post published to Bluesky, but thread reply #2 failed",
          ]);
        }),
      );
    },
  );
});
