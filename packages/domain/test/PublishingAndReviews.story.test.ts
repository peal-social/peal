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
import { MediaAsset } from "../src/publishing/MediaAsset.aggregate.ts";
import {
  MarkMediaFailed,
  MarkMediaReady,
  MediaMarkedReady,
  MediaUploadReserved,
  ReserveMediaUpload,
} from "../src/publishing/MediaAsset.command.ts";
import { Post } from "../src/publishing/Post.aggregate.ts";
import {
  CancelPost,
  CreatePost,
  PostCancelled,
  PostCannotSchedule,
  PostCreated,
  PostPublishingStarted,
  PostReviewed,
  PostScheduled,
  PostSubmittedForReview,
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
            view.posts[ytPostId]?.status === "draft" &&
            view.posts[ytPostId]?.scheduledAt === null &&
            view.posts[ytPostId]?.targetStatuses?.[ytTargetId] === "pending",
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
          expect(view.posts[retryPostId]?.targetStatuses).toEqual({
            [tgtLi]: "published",
            [tgtX]: "published",
          });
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
          expect(view.posts[multiPostId]?.targetStatuses).toEqual({
            [tgtA]: "published",
            [tgtB]: "pending",
          });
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
          expect(view.posts[multiPostId]?.targetStatuses).toEqual({
            [tgtA]: "published",
            [tgtB]: "published",
          });
          expect(view.posts[cancelledPostId]?.status).toBe("cancelled");
          expect(view.posts[cancelledPostId]?.targetStatuses).toEqual({
            [tgtA]: "cancelled",
          });
        }),
      );
    },
  );
});
