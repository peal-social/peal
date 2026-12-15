import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import {
  MediaAssetId,
  PostId,
  PostTargetId,
  ReviewBatchId,
  SocialAccountId,
  UserId,
  WorkspaceId,
} from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as DateTime from "effect/DateTime";
import * as Redacted from "effect/Redacted";
import { MediaAsset } from "../src/publishing/MediaAsset.aggregate.ts";
import {
  MarkMediaReady,
  MediaMarkedReady,
  MediaUploadReserved,
  ReserveMediaUpload,
} from "../src/publishing/MediaAsset.command.ts";
import { Post } from "../src/publishing/Post.aggregate.ts";
import {
  CreatePost,
  PostCreated,
  PostPublishingStarted,
  PostScheduled,
  PostSubmittedForReview,
  RecordTargetLiveVerification,
  RecordTargetOutcome,
  SchedulePost,
  StartPostPublishing,
  SubmitPostForReview,
  TargetLiveVerified,
  TargetOutcomeRecorded,
} from "../src/publishing/Post.command.ts";
import {
  PublishDispatcher,
  Publishing,
  PublishingHandlers,
  WorkspacePosts,
} from "../src/publishing/Publishing.model.ts";
import {
  CreateReviewBatch,
  InvalidReviewToken,
  RecordReviewDecision,
  ReviewBatch,
  ReviewBatchCreated,
  ReviewDecisionRecorded,
  Reviews,
  ReviewsHandlers,
  WorkspaceReviews,
} from "../src/reviews/Reviews.model.ts";
import { humanMember, mcpMember, system, visitor } from "../src/shared/Actor.ts";
import { CurrentActor } from "../src/shared/CurrentActor.context.ts";
import { Forbidden } from "../src/shared/Rejections.ts";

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
            postId,
            scheduledAt,
            timeZone: TimeZone.make("America/New_York"),
            workspaceId: wsId,
          }),
        ),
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
            platformPostId: "tt_123",
            postId,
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
          postId,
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
          postId: p2,
          reviewBatchId: batchId,
          reviewerName: "Jordan Client",
          workspaceId: wsId,
        }),
      ),
      Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
      Story.view(WorkspaceReviews, wsId, (view) => {
        const summary = view.batches[batchId];

        return summary?.status === "completed" && summary.decidedCount === 2;
      }),
    );
  });
});
