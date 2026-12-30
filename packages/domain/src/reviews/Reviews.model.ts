import * as Domain from "@alchemy.run/domain";
import { PostId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { Post } from "../publishing/Post.aggregate.ts";
import { PostRevision } from "../publishing/Post.command.ts";
import { requireWorkspaceAccess } from "../shared/Authorization.ts";
import { Forbidden } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";
import {
  RecordReviewDecisionDecision,
  ReviewBatch,
  ReviewBatchStatus,
  ReviewDecisionKind,
} from "./ReviewBatch.aggregate.ts";
import { ReviewWebhooks, ReviewWebhooksLive } from "./ReviewWebhooks.policy.ts";
import {
  fitWorkspaceReviews,
  maxListedReviewCommentPreviewLength,
  maxListedReviewerNameLength,
} from "./WorkspaceReviewsLimit.ts";

export {
  CreateReviewBatch,
  hasReviewDecisionFor,
  InvalidReviewToken,
  isFirstReviewDecision,
  isReviewBatchCompletedAfterDecision,
  matchesReviewToken,
  maxReviewBatchPosts,
  maxReviewBatchTitleLength,
  PostNotInReviewBatch,
  putReviewDecision,
  RecordReviewDecision,
  RecordReviewDecisionDecision,
  requireReviewAccess,
  ReviewAuditEntry,
  ReviewBatch,
  ReviewBatchAlreadyExists,
  ReviewBatchClosed,
  ReviewBatchCreated,
  ReviewBatchEmpty,
  ReviewBatchExpired,
  ReviewBatchNotFound,
  ReviewBatchRevoked,
  ReviewBatchState,
  ReviewBatchStatus,
  ReviewDecisionKind,
  ReviewDecisionRecorded,
  ReviewTokenDigest,
  RevokeReviewBatch,
} from "./ReviewBatch.aggregate.ts";

export {
  fitWorkspaceReviews,
  isOpenReviewBatch,
  maxListedReviewBatches,
  maxListedReviewCommentPreviewLength,
  maxListedReviewerNameLength,
  maxWorkspaceReviewsLength,
} from "./WorkspaceReviewsLimit.ts";

const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export const ReviewDecisionSummary = Schema.Struct({
  commentPreview: Schema.NullOr(Schema.String),
  commentTruncated: Schema.optionalKey(Schema.Boolean),
  decidedAt: Schema.DateTimeUtc,
  decision: ReviewDecisionKind,
  reviewerName: Schema.NonEmptyString,
  revision: Schema.optionalKey(PostRevision),
});
export type ReviewDecisionSummary = typeof ReviewDecisionSummary.Type;

const BatchSummary = Schema.Struct({
  answeredRevisions: Schema.optionalKey(
    Schema.Record(Schema.String, PostRevision).annotate({
      description:
        "The revision each post had when it was answered, by post id. If the post's revision is now higher, the post changed since and the answer is out of date.",
    }),
  ),
  approvedCount: Schema.optionalKey(NonNegativeInt),
  changesRequestedCount: Schema.optionalKey(NonNegativeInt),
  createdAt: Schema.optionalKey(Schema.DateTimeUtc),
  decidedCount: Schema.Int,
  decisions: Schema.optionalKey(Schema.Record(Schema.String, ReviewDecisionSummary)),
  expiresAt: Schema.DateTimeUtc,
  postCount: Schema.Int,
  postIds: Schema.optionalKey(Schema.Array(PostId)),
  status: ReviewBatchStatus,
  title: Schema.String,
});
type BatchSummary = typeof BatchSummary.Type;

const truncateBoundedText = (value: string, maxLength: number): string => {
  if (value.length <= maxLength) {
    return value;
  }

  return value.slice(0, maxLength).replace(/[\uD800-\uDBFF]$/u, "");
};

const summarizeDecision = (event: {
  readonly comment: string | null;
  readonly decidedAt: ReviewDecisionSummary["decidedAt"];
  readonly decision: ReviewDecisionKind;
  readonly reviewerName: string;
  readonly revision?: number | undefined;
}): ReviewDecisionSummary => {
  const truncatedName = truncateBoundedText(event.reviewerName, maxListedReviewerNameLength);
  const reviewerName = truncatedName.length > 0 ? truncatedName : event.reviewerName.slice(0, 1);
  const commentPreview =
    event.comment === null
      ? null
      : truncateBoundedText(event.comment, maxListedReviewCommentPreviewLength);
  const commentTruncated =
    event.comment !== null && event.comment.length > maxListedReviewCommentPreviewLength;

  return {
    commentPreview,
    ...(commentTruncated ? { commentTruncated: true } : {}),
    decidedAt: event.decidedAt,
    decision: event.decision,
    reviewerName,
    ...(event.revision !== undefined ? { revision: event.revision } : {}),
  };
};

const countDecisionKinds = (decisions: Readonly<Record<string, ReviewDecisionSummary>>) => {
  let approvedCount = 0;
  let changesRequestedCount = 0;

  for (const entry of Object.values(decisions)) {
    if (entry.decision === "approved") {
      approvedCount += 1;
    } else {
      changesRequestedCount += 1;
    }
  }

  return { approvedCount, changesRequestedCount };
};

const stripBatchDecisions = (batch: BatchSummary): BatchSummary => {
  const { decisions: _decisions, postIds: _postIds, ...rest } = batch;

  return rest;
};

const trimBatchDecisionPreviews = (batch: BatchSummary): BatchSummary => {
  if (batch.decisions === undefined) {
    return batch;
  }

  return {
    ...batch,
    decisions: Record.map(batch.decisions, (entry) =>
      entry.commentPreview === null
        ? entry
        : {
            ...entry,
            commentPreview: null,
            commentTruncated: true,
          },
    ),
  };
};

export class WorkspaceReviews extends Domain.View("WorkspaceReviews", {
  events: [],
  evolve: {
    ReviewBatchCreated: (view, event, { at }) => ({
      ...view,
      batches: fitWorkspaceReviews({
        batches: {
          ...view.batches,
          [event.reviewBatchId]: {
            approvedCount: 0,
            changesRequestedCount: 0,
            createdAt: at,
            decidedCount: 0,
            decisions: {},
            expiresAt: event.expiresAt,
            postCount: event.postIds.length,
            postIds: [...event.postIds],
            status: "open" as const,
            title: event.title,
          },
        },
        changedBatchId: event.reviewBatchId,
        now: at,
        stripDecisions: stripBatchDecisions,
        trimDecisionPreviews: trimBatchDecisionPreviews,
      }),
    }),
    ReviewBatchRevoked: (view, event) => {
      const existing = view.batches[event.reviewBatchId];

      return existing === undefined
        ? view
        : {
            ...view,
            batches: {
              ...view.batches,
              [event.reviewBatchId]: { ...existing, status: "revoked" as const },
            },
          };
    },
    ReviewDecisionRecorded: (view, event, { at }) => {
      const existing = view.batches[event.reviewBatchId];
      if (existing === undefined || existing.status === "revoked") {
        return view;
      }

      const nextDecisions = {
        ...existing.decisions,
        [event.postId]: summarizeDecision(event),
      };
      const nextDecidedCount = event.isFirstDecisionForPost
        ? Math.min(existing.postCount, existing.decidedCount + 1)
        : existing.decidedCount;
      const {
        approvedCount: _prevApproved,
        changesRequestedCount: _prevChanges,
        ...restExisting
      } = existing;
      const hasCompleteDecisions = Object.keys(nextDecisions).length === nextDecidedCount;
      const counts = hasCompleteDecisions ? countDecisionKinds(nextDecisions) : undefined;

      return {
        ...view,
        batches: fitWorkspaceReviews({
          batches: {
            ...view.batches,
            [event.reviewBatchId]: {
              ...restExisting,
              ...(event.revision !== undefined
                ? {
                    answeredRevisions: {
                      ...existing.answeredRevisions,
                      [event.postId]: event.revision,
                    },
                  }
                : {}),
              ...(counts !== undefined
                ? {
                    approvedCount: counts.approvedCount,
                    changesRequestedCount: counts.changesRequestedCount,
                  }
                : {}),
              decidedCount: nextDecidedCount,
              decisions: nextDecisions,
              status:
                event.completedBatch || existing.status === "completed"
                  ? ("completed" as const)
                  : ("open" as const),
            },
          },
          changedBatchId: event.reviewBatchId,
          now: at,
          stripDecisions: stripBatchDecisions,
          trimDecisionPreviews: trimBatchDecisionPreviews,
        }),
      };
    },
  },
  from: [ReviewBatch],
  initial: { batches: {} },
  key: WorkspaceId,
  keyOf: {
    ReviewBatchCreated: ({ event }) => event.workspaceId,
    ReviewBatchRevoked: ({ event }) => event.workspaceId,
    ReviewDecisionRecorded: ({ event }) => event.workspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden],
  state: Schema.Struct({ batches: Schema.Record(Schema.String, BatchSummary) }),
}) {}

export const WorkspaceReviewsLive = WorkspaceReviews.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* requireWorkspaceAccess(request.key, "workspace:read", "workspace:read");
    }),
  ),
);

/** Zero-login weekly/campaign external review batches with immutable reviewer audit trails. */
export class Reviews extends Domain.Model("Reviews", {
  aggregates: [ReviewBatch, Post],
  decisions: [RecordReviewDecisionDecision],
  policies: [ReviewWebhooks],
  views: [WorkspaceReviews],
}) {}

export const ReviewsHandlers = Layer.mergeAll(WorkspaceReviewsLive, ReviewWebhooksLive);
