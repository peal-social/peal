import { Story } from "@alchemy.run/domain/Story";
import { describe, expect, it } from "@effect/vitest";
import {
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
import * as DateTime from "effect/DateTime";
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
import { mergeTargetsOnPostUpdate, Post, PostState } from "../src/publishing/Post.aggregate.ts";
import {
  CancelPost,
  CreatePost,
  PostCancelled,
  PostCannotSchedule,
  PostCreated,
  PostPart,
  PostPublishingStarted,
  PostReviewed,
  PostScheduled,
  PostSubmittedForReview,
  PostTargetSpec,
  PostUpdated,
  RecordTargetLiveVerification,
  RecordTargetOutcome,
  ReviewPost,
  SchedulePost,
  StartPostPublishing,
  SubmitPostForReview,
  TargetLiveVerified,
  TargetOutcomeRecorded,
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
  RegisterWebhookEndpoint,
  RevokeWebhookEndpoint,
  WebhookAlreadyExists,
  WebhookEndpoint,
  WebhookEndpointRegistered,
  WebhookEndpointRevoked,
} from "../src/publishing/QueueAndWebhooks.aggregate.ts";
import {
  CreateReviewBatch,
  InvalidReviewToken,
  RecordReviewDecision,
  ReviewBatch,
  ReviewBatchClosed,
  ReviewBatchCreated,
  ReviewDecisionRecorded,
  Reviews,
  ReviewsHandlers,
  RevokeReviewBatch,
  WorkspaceReviews,
} from "../src/reviews/Reviews.model.ts";
import { humanMember, mcpMember, system, visitor } from "../src/shared/Actor.ts";
import { CurrentActor } from "../src/shared/CurrentActor.context.ts";
import { Forbidden, HumanSessionRequired } from "../src/shared/Rejections.ts";

const publishingStory = Story.make(Publishing, {
  layer: PublishingHandlers,
  stub: [PublishDispatcher],
});

const reviewsStory = Story.make(Reviews, {
  layer: ReviewsHandlers,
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
        Story.when(
          new ReserveMediaUpload({
            byteSize: 4_200_000,
            contentType: "video/mp4",
            fileName: "launch-clip.mp4",
            mediaId,
            storageKey: "ws_pub/med_1.mp4",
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
            storageKey: "ws_pub/med_1.mp4",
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
            durationMs: 28_000,
            height: 1920,
            mediaId,
            sha256: "sha256_zero_reencode",
            width: 1080,
            workspaceId: wsId,
          }),
        ),
        Story.when(
          new CreatePost({
            idempotencyKey: "idem_1",
            parts: [{ mediaIds: [mediaId], text: "Peal V2 launch clip" }],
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
            parts: [{ mediaIds: [mediaId], text: "Peal V2 launch clip" }],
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
        Story.view(WorkspacePosts, wsId, (view) => view.posts[postId]?.status === "published"),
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
      Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
      Story.when(
        new CreateReviewBatch({
          expiresAt,
          postIds: [p1, p2],
          reviewBatchId: batchId,
          title: "Week of Dec 16 — Client Calendar",
          tokenDigest: Redacted.make("rev_digest_ok"),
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
      Story.provide(CurrentActor, visitor("bad_digest")),
      Story.when(
        new RecordReviewDecision({
          comment: null,
          decision: "approved",
          postId: p1,
          reviewBatchId: batchId,
          reviewerName: "Jordan Client",
          tokenDigest: "bad_digest",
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
          workspaceId: wsId,
        }),
      ),
      // Re-deciding the same post must not double-count `decidedCount`
      Story.when(
        new RecordReviewDecision({
          comment: "Confirmed looks great!",
          decision: "approved",
          postId: p1,
          reviewBatchId: batchId,
          reviewerName: "Jordan Client",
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
          workspaceId: wsId,
        }),
      ),
      Story.when(
        new RecordReviewDecision({
          comment: "Swap headline photo",
          decision: "changesRequested",
          postId: p2,
          reviewBatchId: batchId,
          reviewerName: "Jordan Client",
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
          workspaceId: wsId,
        }),
      ),
      Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
      Story.view(WorkspaceReviews, wsId, (view) => {
        const summary = view.batches[batchId];

        expect(summary?.status).toBe("completed");
        expect(summary?.decidedCount).toBe(2);
      }),
      // Completed batch is terminal: further review decisions reject with ReviewBatchClosed
      Story.provide(CurrentActor, visitor("rev_digest_ok")),
      Story.when(
        new RecordReviewDecision({
          comment: "Late edit after completion",
          decision: "approved",
          postId: p1,
          reviewBatchId: batchId,
          reviewerName: "Jordan Client",
          tokenDigest: "rev_digest_ok",
        }),
      ),
      Story.rejected(new ReviewBatchClosed()),
      // Revoking a completed batch is an idempotent no-op preserving "completed"
      Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
      Story.when(new RevokeReviewBatch({ reviewBatchId: batchId, workspaceId: wsId })),
      Story.view(WorkspaceReviews, wsId, (view) => {
        expect(view.batches[batchId]?.status).toBe("completed");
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
            storageKey: "ws_pub/banner.png",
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
            storageKey: "ws_pub/banner.png",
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
            durationMs: null,
            height: 600,
            mediaId,
            sha256: "sha256_banner",
            width: 1200,
            workspaceId: wsId,
          }),
        ),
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
          expect(targets.find((t) => t.targetId === tgtA)?.status).toBe("pending");
          expect(targets.find((t) => t.targetId === tgtB)?.status).toBe("pending");
        }),
        Story.when(
          new SchedulePost({
            postId: partialPostId,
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
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.view(WorkspacePosts, wsId, (view) => {
          const entry = view.posts[partialPostId];
          expect(entry?.status).toBe("partialFailure");
          expect(entry?.targets?.find((t) => t.targetId === tgtA)?.status).toBe("published");
          expect(entry?.targets?.find((t) => t.targetId === tgtB)?.status).toBe("failed");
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
          expect(entry?.targets?.find((t) => t.targetId === tgtA)?.status).toBe("published");
          expect(entry?.targets?.find((t) => t.targetId === tgtB)?.status).toBe("pending");
        }),
        // Reschedule + StartPostPublishing + only Target B records published -> post settles directly to "published"!
        Story.when(
          new SchedulePost({
            postId: partialPostId,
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
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.view(WorkspacePosts, wsId, (view) => {
          const entry = view.posts[partialPostId];
          expect(entry?.status).toBe("published");
          expect(entry?.targets?.find((t) => t.targetId === tgtA)?.status).toBe("published");
          expect(entry?.targets?.find((t) => t.targetId === tgtB)?.status).toBe("published");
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
          expect(summary?.targets?.find((t) => t.targetId === tgtLi)?.firstComment).toBe(
            "Full benchmark report: https://peal.example/q4",
          );
          expect(
            summary?.targets?.find((t) => t.targetId === tgtX)?.overrideParts?.[0]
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
          expect(summary?.targets?.find((t) => t.targetId === tgtLi)?.firstComment).toBe(
            "Updated first comment link: https://peal.example/q4-v2",
          );
        }),
      );
    },
  );

  it("decodes legacy PostPart, PostTargetSpec, PostSummaryTarget, and PostState payloads omitting firstComment and altTextByMediaId", () => {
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
    }
  });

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
          expect(summary?.targets?.find((t) => t.targetId === "tgt_linkedin_1")?.status).toBe(
            "published",
          );
          expect(summary?.targets?.find((t) => t.targetId === "tgt_bsky_2")?.status).toBe(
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
});
