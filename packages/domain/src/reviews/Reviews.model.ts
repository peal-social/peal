import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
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
} from "./ReviewBatch.aggregate.ts";
import { ReviewWebhooks, ReviewWebhooksLive } from "./ReviewWebhooks.policy.ts";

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

const BatchSummary = Schema.Struct({
  answeredRevisions: Schema.optionalKey(
    Schema.Record(Schema.String, PostRevision).annotate({
      description:
        "The revision each post had when it was answered, by post id. If the post's revision is now higher, the post changed since and the answer is out of date.",
    }),
  ),
  decidedCount: Schema.Int,
  expiresAt: Schema.DateTimeUtc,
  postCount: Schema.Int,
  status: ReviewBatchStatus,
  title: Schema.String,
});

export class WorkspaceReviews extends Domain.View("WorkspaceReviews", {
  events: [],
  evolve: {
    ReviewBatchCreated: (view, event) => ({
      ...view,
      batches: {
        ...view.batches,
        [event.reviewBatchId]: {
          decidedCount: 0,
          expiresAt: event.expiresAt,
          postCount: event.postIds.length,
          status: "open" as const,
          title: event.title,
        },
      },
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
    ReviewDecisionRecorded: (view, event) => {
      const existing = view.batches[event.reviewBatchId];

      return existing === undefined || existing.status === "revoked"
        ? view
        : {
            ...view,
            batches: {
              ...view.batches,
              [event.reviewBatchId]: {
                ...existing,
                ...(event.revision !== undefined
                  ? {
                      answeredRevisions: {
                        ...existing.answeredRevisions,
                        [event.postId]: event.revision,
                      },
                    }
                  : {}),
                decidedCount: event.isFirstDecisionForPost
                  ? Math.min(existing.postCount, existing.decidedCount + 1)
                  : existing.decidedCount,
                status:
                  event.completedBatch || existing.status === "completed"
                    ? ("completed" as const)
                    : ("open" as const),
              },
            },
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
