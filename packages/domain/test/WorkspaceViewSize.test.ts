import { describe, expect, it } from "@effect/vitest";
import {
  PostId,
  PostTargetId,
  ReviewBatchId,
  SocialAccountId,
  WorkspaceId,
} from "@peal/shared/Ids";
import * as DateTime from "effect/DateTime";
import * as Redacted from "effect/Redacted";
import { Peal } from "../src/Peal.model.ts";
import {
  Post,
  resetFailedTargetsToPending,
  resetTargetToPending,
} from "../src/publishing/Post.aggregate.ts";
import {
  PostCancelled,
  PostCreated,
  PostPublishingStarted,
  PostUpdated,
  TargetOutcomeRecorded,
} from "../src/publishing/Post.command.ts";
import { WorkspacePosts } from "../src/publishing/Publishing.model.ts";
import {
  maxOpenPostsLength,
  maxWorkspacePostsLength,
  openPostsLength,
} from "../src/publishing/WorkspacePostsLimit.ts";
import {
  maxListedReviewCommentPreviewLength,
  maxListedReviewerNameLength,
  maxWorkspaceReviewsLength,
  ReviewBatch,
  ReviewBatchCreated,
  ReviewBatchRevoked,
  ReviewDecisionRecorded,
  WorkspaceReviews,
} from "../src/reviews/Reviews.model.ts";

type Posts = (typeof WorkspacePosts)["~state"];

const workspaceId = WorkspaceId.make("ws_size");

const targets = [
  {
    firstComment: "First",
    platform: "x" as const,
    socialAccountId: SocialAccountId.make("soc_size"),
    targetId: PostTargetId.make("tgt_size"),
  },
];

const mebibyte = 1024 * 1024;

const partsOf = (length: number) => [{ mediaIds: [], text: "a".repeat(length) }];

const inputOf = <Event extends { readonly postId: PostId }>(event: Event) => ({
  envelope: {
    at: DateTime.makeUnsafe("2026-12-24T08:00:00.000Z"),
    commandId: "cmd_size",
    correlationId: "cmd_size",
    id: event.postId,
    seq: 1,
    stream: `Post/${event.postId}`,
  },
  event,
  name: "Post" as const,
  source: Post.ref(event.postId),
});

const apply = (
  view: Posts | null,
  input: Parameters<(typeof WorkspacePosts)["evolve"]>[1],
): Posts => WorkspacePosts.evolve(view, input) ?? { posts: {} };

const created = (postId: string, length: number) =>
  inputOf(
    new PostCreated({
      idempotencyKey: `idem_${postId}`,
      parts: partsOf(length),
      postId: PostId.make(postId),
      targets,
      workspaceId,
    }),
  );

const cancelled = (postId: string) =>
  inputOf(new PostCancelled({ postId: PostId.make(postId), workspaceId }));

/** `count` posts of `length` characters each, that were cancelled. */
const finishedPosts = (count: number, length = mebibyte): Posts =>
  Array.from({ length: count }, (_, index) => `post_old_${String(index)}`).reduce<Posts>(
    (view, postId) => apply(apply(view, created(postId, length)), cancelled(postId)),
    { posts: {} },
  );

const lengthOf = (view: Posts): number => JSON.stringify(view.posts).length;

describe("how large a workspace's lists get", () => {
  it("no view keeps a copy of itself for each change", () => {
    const emitting = Peal.views.filter((view) => view.definition.events?.length !== 0);

    expect(emitting.map((view) => view.viewName)).toEqual([]);
  });

  it("shortens the oldest finished posts to make room for a new one", () => {
    const full = finishedPosts(7);
    expect(full.posts["post_old_0"]?.parts).toBeDefined();

    const after = apply(full, created("post_new", mebibyte + 1000));

    expect(after.posts["post_old_0"]).toEqual({
      ...full.posts["post_old_0"],
      parts: undefined,
      targets: [
        {
          platform: "x",
          socialAccountId: SocialAccountId.make("soc_size"),
          status: "cancelled",
          targetId: PostTargetId.make("tgt_size"),
        },
      ],
    });
    expect(after.posts["post_old_1"]?.parts).toBeDefined();
    expect(after.posts["post_new"]?.parts).toEqual(partsOf(mebibyte + 1000));
    expect(lengthOf(after)).toBeLessThan(maxWorkspacePostsLength + 1000);
  });

  it("strips warnings and failureReason when shortening finished posts while preserving platformPostId", () => {
    let view = apply(null, created("post_published_0", mebibyte));
    view = apply(
      view,
      inputOf(
        new TargetOutcomeRecorded({
          failureReason: "transient note",
          liveVerification: "verifiedPublic",
          nextPostStatus: "published",
          permalink: "https://x.com/northstar/status/12345",
          platform: "x",
          platformPostId: "12345",
          postId: PostId.make("post_published_0"),
          round: 1,
          socialAccountId: SocialAccountId.make("soc_size"),
          status: "published",
          targetId: PostTargetId.make("tgt_size"),
          warnings: ["Optional reply failed"],
          workspaceId,
        }),
      ),
    );
    for (let index = 1; index < 7; index += 1) {
      view = apply(view, created(`post_old_${String(index)}`, mebibyte));
      view = apply(view, cancelled(`post_old_${String(index)}`));
    }

    const after = apply(view, created("post_new", mebibyte + 1000));
    const compactedTarget = after.posts["post_published_0"]?.targets?.[0];

    expect(compactedTarget).toEqual({
      platform: "x",
      platformPostId: "12345",
      socialAccountId: SocialAccountId.make("soc_size"),
      status: "published",
      targetId: PostTargetId.make("tgt_size"),
    });
    expect(compactedTarget?.warnings).toBeUndefined();
    expect(compactedTarget?.failureReason).toBeUndefined();
  });

  it("leaves finished posts out once shortening them is not enough", () => {
    let view = finishedPosts(200, 10);
    for (let index = 0; index < 7; index += 1) {
      view = apply(view, created(`post_open_${String(index)}`, mebibyte));
    }

    const after = apply(view, created("post_new", mebibyte - 30_000));

    expect(after.posts["post_old_0"]).toBeUndefined();
    expect(after.posts["post_old_199"]).toBeDefined();
    expect(after.posts["post_open_0"]).toEqual(view.posts["post_open_0"]);
    expect(after.posts["post_new"]?.parts).toBeDefined();
    expect(lengthOf(after)).toBeLessThan(maxWorkspacePostsLength + 10_000);
  });

  it("never grows past its limit, whatever is sent before the list caught up", () => {
    let view: Posts = { posts: {} };
    for (let index = 0; index < 12; index += 1) {
      view = apply(view, created(`post_${String(index)}`, mebibyte));
    }
    expect(Object.keys(view.posts)).toHaveLength(7);
    expect(lengthOf(view)).toBeLessThan(maxWorkspacePostsLength);

    // The oldest post would grow to three times its size.
    const edited = apply(
      view,
      inputOf(
        new PostUpdated({
          parts: partsOf(3 * mebibyte),
          postId: PostId.make("post_0"),
          revision: 1,
          targets,
          workspaceId,
        }),
      ),
    );
    expect(lengthOf(edited)).toBeLessThan(maxWorkspacePostsLength);
    expect(edited.posts["post_0"]).toMatchObject({ partCount: 1, revision: 1, status: "draft" });
    // Without its accounts, it cannot be approved or published with half its text.
    expect(edited.posts["post_0"]?.targets).toBeUndefined();
    expect(edited.posts["post_0"]?.parts).toBeUndefined();
  });

  it("counts only open posts against the room a new post has", () => {
    const view = apply(
      apply(finishedPosts(3), created("post_a", mebibyte)),
      created("post_b", mebibyte),
    );
    const publishing = apply(
      view,
      inputOf(new PostPublishingStarted({ postId: PostId.make("post_b"), round: 1, workspaceId })),
    );

    const open = openPostsLength(publishing.posts, "post_none");
    expect(open).toBeGreaterThan(2 * mebibyte);
    expect(open).toBeLessThan(2 * mebibyte + 2000);
    expect(openPostsLength(publishing.posts, "post_a")).toBeLessThan(mebibyte + 1000);
    expect(maxOpenPostsLength).toBeLessThan(maxWorkspacePostsLength);
  });
});

type Reviews = (typeof WorkspaceReviews)["~state"];

const reviewNow = DateTime.makeUnsafe("2026-12-24T08:00:00.000Z");
const reviewExpiresAt = DateTime.makeUnsafe("2026-12-31T08:00:00.000Z");

const reviewInputOf = <Event extends { readonly reviewBatchId: ReviewBatchId }>(event: Event) => ({
  envelope: {
    at: reviewNow,
    commandId: "cmd_review_size",
    correlationId: "cmd_review_size",
    id: event.reviewBatchId,
    seq: 1,
    stream: `ReviewBatch/${event.reviewBatchId}`,
  },
  event,
  name: "ReviewBatch" as const,
  source: ReviewBatch.ref(event.reviewBatchId),
});

const applyReview = (
  view: Reviews | null,
  input: Parameters<(typeof WorkspaceReviews)["evolve"]>[1],
): Reviews => WorkspaceReviews.evolve(view, input) ?? { batches: {} };

describe("how large WorkspaceReviews gets and how it counts decisions", () => {
  it("projects bounded decisions and recounts cleanly when a decision is revised", () => {
    const batchId = ReviewBatchId.make("rvb_recount");
    const postA = PostId.make("post_a");
    const postB = PostId.make("post_b");

    let view = applyReview(
      null,
      reviewInputOf(
        new ReviewBatchCreated({
          expiresAt: reviewExpiresAt,
          postIds: [postA, postB],
          reviewBatchId: batchId,
          title: "Launch week",
          tokenDigest: Redacted.make("digest_1"),
          workspaceId,
        }),
      ),
    );

    expect(view.batches[batchId]).toMatchObject({
      approvedCount: 0,
      changesRequestedCount: 0,
      createdAt: reviewNow,
      decidedCount: 0,
      decisions: {},
      postCount: 2,
      postIds: [postA, postB],
    });

    view = applyReview(
      view,
      reviewInputOf(
        new ReviewDecisionRecorded({
          comment: "c".repeat(400),
          completedBatch: false,
          decidedAt: reviewNow,
          decision: "changesRequested",
          isFirstDecisionForPost: true,
          postId: postA,
          reviewBatchId: batchId,
          reviewerName: "N".repeat(120),
          revision: 0,
          workspaceId,
        }),
      ),
    );

    const firstSummary = view.batches[batchId];
    expect(firstSummary?.approvedCount).toBe(0);
    expect(firstSummary?.changesRequestedCount).toBe(1);
    expect(firstSummary?.decidedCount).toBe(1);
    expect(firstSummary?.decisions?.[postA]?.commentPreview).toHaveLength(
      maxListedReviewCommentPreviewLength,
    );
    expect(firstSummary?.decisions?.[postA]?.commentTruncated).toBe(true);
    expect(firstSummary?.decisions?.[postA]?.reviewerName).toHaveLength(
      maxListedReviewerNameLength,
    );

    // Revising the same post from changesRequested -> approved must not double-count.
    view = applyReview(
      view,
      reviewInputOf(
        new ReviewDecisionRecorded({
          comment: "Looks great now",
          completedBatch: false,
          decidedAt: reviewNow,
          decision: "approved",
          isFirstDecisionForPost: false,
          postId: postA,
          reviewBatchId: batchId,
          reviewerName: "Client Reviewer",
          revision: 1,
          workspaceId,
        }),
      ),
    );

    const revisedSummary = view.batches[batchId];
    expect(revisedSummary?.approvedCount).toBe(1);
    expect(revisedSummary?.changesRequestedCount).toBe(0);
    expect(revisedSummary?.decidedCount).toBe(1);
    expect(revisedSummary?.decisions?.[postA]).toMatchObject({
      commentPreview: "Looks great now",
      decision: "approved",
      reviewerName: "Client Reviewer",
      revision: 1,
    });
    expect(revisedSummary?.decisions?.[postA]?.commentTruncated).toBeUndefined();
  });

  it("enforces the 4 MiB cap by stripping oldest revoked batches before touching the newest batch", () => {
    const postIds = Array.from({ length: 100 }, (_, index) => PostId.make(`post_${String(index)}`));
    const longComment = "x".repeat(maxListedReviewCommentPreviewLength);
    const longName = "R".repeat(maxListedReviewerNameLength);
    let view: Reviews = { batches: {} };

    // Build 115 batches × 100 decisions (~4.8 MiB unconstrained), revoking the first 60.
    for (let batchIndex = 0; batchIndex < 115; batchIndex += 1) {
      const batchId = ReviewBatchId.make(`rvb_cap_${String(batchIndex)}`);
      view = applyReview(
        view,
        reviewInputOf(
          new ReviewBatchCreated({
            expiresAt: reviewExpiresAt,
            postIds,
            reviewBatchId: batchId,
            title: `Batch ${String(batchIndex)}`,
            tokenDigest: Redacted.make(`digest_${String(batchIndex)}`),
            workspaceId,
          }),
        ),
      );

      for (const postId of postIds) {
        view = applyReview(
          view,
          reviewInputOf(
            new ReviewDecisionRecorded({
              comment: longComment,
              completedBatch: false,
              decidedAt: reviewNow,
              decision: "changesRequested",
              isFirstDecisionForPost: true,
              postId,
              reviewBatchId: batchId,
              reviewerName: longName,
              revision: 0,
              workspaceId,
            }),
          ),
        );
      }

      if (batchIndex < 60) {
        view = applyReview(
          view,
          reviewInputOf(
            new ReviewBatchRevoked({
              reviewBatchId: batchId,
              workspaceId,
            }),
          ),
        );
      }
    }

    expect(JSON.stringify(view.batches).length).toBeLessThanOrEqual(
      maxWorkspaceReviewsLength + 10_000,
    );
    expect(view.batches["rvb_cap_0"]?.decisions).toBeUndefined();
    expect(view.batches["rvb_cap_114"]?.decisions?.["post_99"]?.commentPreview).toBe(longComment);
  });

  it("omits approvedCount and changesRequestedCount when decisions are incomplete (legacy or cap-stripped batches)", () => {
    const legacyBatchId = ReviewBatchId.make("rvb_legacy");
    const postD = PostId.make("post_d");

    // Pre-PR-A6 batch: decidedCount=3 but no projected decisions map yet.
    const legacyView: Reviews = {
      batches: {
        [legacyBatchId]: {
          decidedCount: 3,
          expiresAt: reviewExpiresAt,
          postCount: 4,
          status: "open",
          title: "Legacy batch",
        },
      },
    };

    const afterLegacyDecision = applyReview(
      legacyView,
      reviewInputOf(
        new ReviewDecisionRecorded({
          comment: "Ship it",
          completedBatch: true,
          decidedAt: reviewNow,
          decision: "approved",
          isFirstDecisionForPost: true,
          postId: postD,
          reviewBatchId: legacyBatchId,
          reviewerName: "Client",
          revision: 0,
          workspaceId,
        }),
      ),
    );
    expect(afterLegacyDecision.batches[legacyBatchId]?.decidedCount).toBe(4);
    expect(afterLegacyDecision.batches[legacyBatchId]?.approvedCount).toBeUndefined();
    expect(afterLegacyDecision.batches[legacyBatchId]?.changesRequestedCount).toBeUndefined();

    // Cap-stripped completed batch: earlier decisions were evicted, then one post is revised.
    const strippedView: Reviews = {
      batches: {
        [legacyBatchId]: {
          approvedCount: 90,
          changesRequestedCount: 10,
          decidedCount: 100,
          expiresAt: reviewExpiresAt,
          postCount: 100,
          status: "completed",
          title: "Cap-stripped batch",
        },
      },
    };

    const afterStrippedRevision = applyReview(
      strippedView,
      reviewInputOf(
        new ReviewDecisionRecorded({
          comment: "Approved after revision",
          completedBatch: true,
          decidedAt: reviewNow,
          decision: "approved",
          isFirstDecisionForPost: false,
          postId: postD,
          reviewBatchId: legacyBatchId,
          reviewerName: "Client",
          revision: 1,
          workspaceId,
        }),
      ),
    );
    expect(afterStrippedRevision.batches[legacyBatchId]?.decidedCount).toBe(100);
    expect(afterStrippedRevision.batches[legacyBatchId]?.approvedCount).toBeUndefined();
    expect(afterStrippedRevision.batches[legacyBatchId]?.changesRequestedCount).toBeUndefined();
  });

  it("resets only failed targets in resetFailedTargetsToPending and ignores missing targets in resetTargetToPending", () => {
    const publishedTargetId = PostTargetId.make("tgt_pub_1");
    const failedTargetId = PostTargetId.make("tgt_fail_1");
    const targets = {
      [failedTargetId]: {
        failureReason: "Upstream 500",
        liveVerification: "pending" as const,
        permalink: null,
        platformPostId: null,
        spec: {
          platform: "linkedin" as const,
          socialAccountId: SocialAccountId.make("soc_li_1"),
          targetId: failedTargetId,
        },
        status: "failed" as const,
        warnings: ["First comment skipped"],
      },
      [publishedTargetId]: {
        failureReason: null,
        liveVerification: "verifiedPublic" as const,
        permalink: "https://linkedin.com/feed/update/1",
        platformPostId: "urn:li:share:1",
        spec: {
          platform: "linkedin" as const,
          socialAccountId: SocialAccountId.make("soc_li_2"),
          targetId: publishedTargetId,
        },
        status: "published" as const,
      },
    };

    const afterResetFailed = resetFailedTargetsToPending(targets);
    expect(afterResetFailed[publishedTargetId]?.status).toBe("published");
    expect(afterResetFailed[failedTargetId]?.status).toBe("pending");
    expect(afterResetFailed[failedTargetId]?.failureReason).toBeNull();
    expect(afterResetFailed[failedTargetId]?.warnings).toBeUndefined();

    const afterMissingTarget = resetTargetToPending(targets, "tgt_does_not_exist");
    expect(afterMissingTarget).toBe(targets);
  });
});
