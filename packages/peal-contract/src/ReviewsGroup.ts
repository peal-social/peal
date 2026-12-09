import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  commandHeaders,
  IdempotencyKeyReused,
  InvalidCursor,
  ReplyEmpty,
  ReplyTooLong,
  ReviewGone,
  ReviewNotFound,
  ReviewReplyPending,
  ReviewReplyUnavailable,
  ReviewWithdrawalPending,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";
import { nextCursor, pageQuery } from "./Page.ts";

// The workspace's reviews inbox, `/api/v1/inbox/reviews`: list Google Business
// Profile reviews and Facebook Page ratings/recommendations with filtering,
// read a single review, reply to a review, withdraw a location reply, and
// archive or reopen reviews.

/** Default page size for reviews lists, paired with `peal-domain-inbox/Page`. */
export const defaultReviewPageSize = 30;
/** Maximum page size for reviews lists, paired with `peal-domain-inbox/Page`. */
export const maxReviewPageSize = 100;
/** Maximum UTF-8 byte length for a review reply, paired with `peal-domain-inbox/Review/ReplyToReview.command`. */
export const maxReviewReplyBytes = 4_096;

export const ReviewPlatformSchema = Schema.Literals(["googleBusiness", "facebook"]).annotate({
  identifier: "ReviewPlatform",
  description: "Platform a review or recommendation came from: `googleBusiness` or `facebook`.",
});

export const ReviewRecommendationTypeSchema = Schema.Literals(["positive", "negative"]).annotate({
  identifier: "ReviewRecommendationType",
  description:
    "Recommendation polarity on Facebook Pages (`positive` or `negative`); null on numeric-only reviews.",
});

export const ReviewStatusSchema = Schema.Literals(["active", "archived"]).annotate({
  identifier: "ReviewStatus",
  description: "Lifecycle status of a review in Peal: `active` or `archived`.",
});

export const ReviewOutgoingReplyStatusSchema = Schema.Literals([
  "pending",
  "sent",
  "failed",
  "unconfirmed",
]).annotate({
  identifier: "ReviewOutgoingReplyStatus",
  description:
    "Delivery state of a review reply written through Peal: `pending`, `sent`, `failed`, or `unconfirmed`.",
});

export const ReviewOutgoingReplySchema = Schema.Struct({
  /** Peal reply identifier. */
  id: Schema.String,
  /** The reply text written in Peal. */
  text: Schema.String,
  status: ReviewOutgoingReplyStatusSchema.annotateKey({
    description: "Current delivery status of this reply.",
  }),
  /** When the reply was written in Peal. */
  writtenAt: Schema.DateTimeUtc,
  /** When delivery settled (`sent`, `failed`, or `unconfirmed`); null while pending. */
  settledAt: Schema.NullOr(Schema.DateTimeUtc),
  /** Machine-readable failure reason when `status` is `failed`; null otherwise. */
  failureReason: Schema.NullOr(Schema.String),
  /** Machine-readable doubt reason when `status` is `unconfirmed`; null otherwise. */
  unconfirmedReason: Schema.NullOr(Schema.String),
}).annotate({
  identifier: "ReviewOutgoingReply",
  description: "A reply to a review initiated through Peal and its delivery status.",
});

export const ReviewWithdrawalSchema = Schema.Struct({
  status: Schema.Literals(["pending", "done", "failed"]).annotate({
    description: "Status of the latest request to delete the review's reply.",
  }),
  /** When the withdrawal finished (`done` or `failed`); null while pending. */
  at: Schema.NullOr(Schema.DateTimeUtc),
  /** Machine-readable failure reason when `status` is `failed`; null otherwise. */
  failureReason: Schema.NullOr(Schema.String),
}).annotate({
  identifier: "ReviewWithdrawal",
  description: "State of the latest request to remove the business's reply from a review.",
});

export const ReviewSchema = Schema.Struct({
  /** URL-safe review identifier for Peal API routes. */
  id: Schema.String,
  /** The review's raw identifier on the platform. */
  platformReviewId: Schema.String,
  /** The connected social account (GBP location or Facebook Page) that received the review. */
  socialAccountId: Schema.String,
  platform: ReviewPlatformSchema.annotateKey({
    description: "The platform the review came from (`googleBusiness` or `facebook`).",
  }),
  /** Public display name of the reviewer, or null when anonymous / unavailable. */
  reviewer: Schema.NullOr(Schema.String),
  /** Numeric star rating (1–5), or null for Facebook Page recommendations without a star rating. */
  rating: Schema.NullOr(Schema.Int),
  /** Recommendation polarity (`positive` or `negative`) on Facebook Pages; null otherwise. */
  recommendationType: Schema.NullOr(ReviewRecommendationTypeSchema),
  /** Review comment text (empty when rating/recommendation only). */
  text: Schema.String,
  /** Number of photos attached to the review on the platform. */
  photoCount: Schema.Int,
  /** When the review was last updated on the platform. */
  updatedAt: Schema.DateTimeUtc,
  /** Current owner/page reply text shown on the platform; null if none. */
  locationReply: Schema.NullOr(Schema.String),
  /** True when the platform shows a reply or Peal has a non-failed reply after the latest withdrawal. */
  hasReply: Schema.Boolean,
  status: ReviewStatusSchema.annotateKey({
    description: "Whether the review is `active` or `archived` in Peal.",
  }),
  /** True when the review is active and still awaits a reply. */
  waiting: Schema.Boolean,
  /** Replies initiated through Peal for this review and their delivery states. */
  replies: Schema.Array(ReviewOutgoingReplySchema),
  /** Latest reply-withdrawal request, if any. */
  withdrawal: Schema.NullOr(ReviewWithdrawalSchema),
}).annotate({
  identifier: "Review",
  description:
    "A customer review or recommendation on a connected Google Business Profile location or Facebook Page.",
});

export const ReviewPageSchema = Schema.Struct({
  /** Reviews on this page, most recently updated first. */
  items: Schema.Array(ReviewSchema),
  nextCursor,
}).annotate({
  identifier: "ReviewPage",
  description: "One page of workspace reviews.",
});

export const ReplyToReviewRequestSchema = Schema.Struct({
  /** Reply text (non-empty, up to 4,096 UTF-8 bytes). */
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(maxReviewReplyBytes)),
}).annotate({
  identifier: "ReplyToReviewRequest",
  description: "Request body for replying to a customer review.",
});

export const ReviewReplyAcceptedSchema = Schema.Struct({
  /** URL-safe review identifier. */
  reviewId: Schema.String,
  /** Peal reply identifier. */
  replyId: Schema.String,
  status: ReviewOutgoingReplyStatusSchema.annotateKey({
    description: "Current delivery status of the reply.",
  }),
}).annotate({
  identifier: "ReviewReplyAccepted",
  description: "Receipt for a review reply queued for delivery.",
});

export const ReviewWithdrawalAcceptedSchema = Schema.Struct({
  /** URL-safe review identifier. */
  reviewId: Schema.String,
  status: Schema.Literals(["pending", "done", "failed"]).annotate({
    description: "Current status of the reply withdrawal request.",
  }),
  /** Machine-readable failure reason when `status` is `failed`; null otherwise. */
  failureReason: Schema.NullOr(Schema.String),
}).annotate({
  identifier: "ReviewWithdrawalAccepted",
  description: "Receipt for removing the business's reply from a review.",
});

const listReviewsQuery = {
  ...pageQuery(maxReviewPageSize),
  socialAccountId: Schema.optionalKey(
    Schema.String.annotate({
      description: "Filter reviews to one connected social account.",
    }),
  ),
  platform: Schema.optionalKey(
    ReviewPlatformSchema.annotateKey({
      description: "Filter reviews to one platform (`googleBusiness` or `facebook`).",
    }),
  ),
  minRating: Schema.optionalKey(
    Schema.FiniteFromString.check(
      Schema.isInt(),
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(5),
    ).annotate({
      description:
        "Minimum star rating (1–5). Excludes recommendations without a numeric star rating.",
    }),
  ),
  maxRating: Schema.optionalKey(
    Schema.FiniteFromString.check(
      Schema.isInt(),
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(5),
    ).annotate({
      description:
        "Maximum star rating (1–5). Excludes recommendations without a numeric star rating.",
    }),
  ),
  hasReply: Schema.optionalKey(
    Schema.Literals(["true", "false"]).annotate({
      description: "Filter by whether the review already has a reply (`true` or `false`).",
    }),
  ),
  status: Schema.optionalKey(
    ReviewStatusSchema.annotateKey({
      description: "Filter by review status in Peal: `active` or `archived`.",
    }),
  ),
};

const reviewParams = {
  reviewId: Schema.String.annotate({
    description: "The URL-safe review identifier (`id` from list reviews).",
  }),
};

const reviewsDocs = OpenApi.annotations({
  description:
    "Read and manage customer reviews and recommendations from Google Business Profile locations and Facebook Pages.",
  externalDocs: docsLink("/peal-api/inbox#reviews-mentions", "Reviews API"),
  override: tagLabel("Reviews"),
});

export class ReviewsGroup extends HttpApiGroup.make("reviews")
  .add(
    HttpApiEndpoint.get("list", "/", {
      headers: workspaceHeaders,
      query: listReviewsQuery,
      success: ReviewPageSchema,
      error: [...workspaceErrors, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List reviews",
        description: `Lists the workspace's reviews and recommendations across Google Business Profile locations and Facebook Pages, most recently updated first, ${defaultReviewPageSize} a page unless \`limit\` says otherwise. Filter by \`minRating\`, \`maxRating\`, \`hasReply\`, \`platform\`, \`socialAccountId\`, or \`status\` (\`active\`/\`archived\`). Needs \`inbox:read\`.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("get", "/:reviewId", {
      headers: workspaceHeaders,
      params: reviewParams,
      success: ReviewSchema,
      error: [...workspaceErrors, ReviewNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get a review",
        description:
          "Returns one review or recommendation with its rating/polarity, current platform reply, Peal delivery history, and archive state. Needs `inbox:read`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("reply", "/:reviewId/reply", {
      headers: commandHeaders,
      params: reviewParams,
      payload: ReplyToReviewRequestSchema,
      success: ReviewReplyAcceptedSchema,
      error: [
        ...workspaceErrors,
        ReviewNotFound,
        ReviewGone,
        ReviewReplyUnavailable,
        ReplyEmpty,
        ReplyTooLong,
        ReviewReplyPending,
        ReviewWithdrawalPending,
        IdempotencyKeyReused,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Reply to a review",
        description:
          "Posts or replaces the business's reply to a review. Requires an in-person member session with `inbox:reply` (Google Business Profile policy forbids automated/API-key review replies). Supports `Idempotency-Key`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("deleteReply", "/:reviewId/reply", {
      headers: commandHeaders,
      params: reviewParams,
      success: ReviewWithdrawalAcceptedSchema,
      error: [
        ...workspaceErrors,
        ReviewNotFound,
        ReviewReplyUnavailable,
        ReviewReplyPending,
        IdempotencyKeyReused,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete a review reply",
        description:
          "Deletes the business's current reply from a review on the platform. Requires an in-person member session with `inbox:reply`. Supports `Idempotency-Key`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("archive", "/:reviewId/archive", {
      headers: commandHeaders,
      params: reviewParams,
      success: ReviewSchema,
      error: [...workspaceErrors, ReviewNotFound, IdempotencyKeyReused],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Archive a review",
        description:
          "Marks a review as archived so it no longer appears among active waiting reviews. Idempotent. Needs `inbox:reply`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("reopen", "/:reviewId/reopen", {
      headers: commandHeaders,
      params: reviewParams,
      success: ReviewSchema,
      error: [...workspaceErrors, ReviewNotFound, IdempotencyKeyReused],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Reopen a review",
        description:
          "Brings an archived review back to `active` status. Idempotent. Needs `inbox:reply`.",
      }),
    ),
  )
  .annotateMerge(reviewsDocs)
  .prefix("/api/v1/inbox/reviews") {}
