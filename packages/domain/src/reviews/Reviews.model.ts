import * as Domain from "@alchemy.run/domain";
import { PostId, ReviewBatchId, WorkspaceId } from "@peal/shared/Ids";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { requireWorkspaceAccess } from "../shared/Authorization.ts";
import { CurrentActor } from "../shared/CurrentActor.context.ts";
import { Forbidden } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";

export const ReviewTokenDigest = Schema.Redacted(
  Schema.NonEmptyString.check(Schema.isMaxLength(256)),
);
export const ReviewDecisionKind = Schema.Literals(["approved", "changesRequested"]);
export type ReviewDecisionKind = typeof ReviewDecisionKind.Type;

export const ReviewBatchStatus = Schema.Literals(["open", "completed", "revoked"]);
export type ReviewBatchStatus = typeof ReviewBatchStatus.Type;

export const ReviewAuditEntry = Schema.Struct({
  comment: Schema.NullOr(Schema.String),
  decidedAt: Schema.DateTimeUtc,
  decision: ReviewDecisionKind,
  postId: PostId,
  reviewerName: Schema.NonEmptyString,
});
export type ReviewAuditEntry = typeof ReviewAuditEntry.Type;

export class ReviewBatchAlreadyExists extends Domain.Rejection("ReviewBatchAlreadyExists") {}
export class ReviewBatchNotFound extends Domain.Rejection("ReviewBatchNotFound") {}
export class ReviewBatchEmpty extends Domain.Rejection("ReviewBatchEmpty") {}
export class ReviewBatchClosed extends Domain.Rejection("ReviewBatchClosed") {}
export class ReviewBatchExpired extends Domain.Rejection("ReviewBatchExpired") {}
export class InvalidReviewToken extends Domain.Rejection("InvalidReviewToken") {}
export class PostNotInReviewBatch extends Domain.Rejection("PostNotInReviewBatch") {}

export class ReviewBatchCreated extends Domain.Event("ReviewBatchCreated", {
  expiresAt: Schema.DateTimeUtc,
  postIds: Schema.Array(PostId),
  reviewBatchId: ReviewBatchId,
  title: Schema.NonEmptyString,
  tokenDigest: ReviewTokenDigest,
  workspaceId: WorkspaceId,
}) {}

export class ReviewDecisionRecorded extends Domain.Event("ReviewDecisionRecorded", {
  comment: Schema.NullOr(Schema.String),
  completedBatch: Schema.Boolean,
  decidedAt: Schema.DateTimeUtc,
  decision: ReviewDecisionKind,
  isFirstDecisionForPost: Schema.Boolean,
  postId: PostId,
  reviewBatchId: ReviewBatchId,
  reviewerName: Schema.NonEmptyString,
  workspaceId: WorkspaceId,
}) {}

export class ReviewBatchRevoked extends Domain.Event("ReviewBatchRevoked", {
  reviewBatchId: ReviewBatchId,
  workspaceId: WorkspaceId,
}) {}

export class CreateReviewBatch extends Domain.Command("CreateReviewBatch", {
  events: [ReviewBatchCreated],
  input: {
    expiresAt: Schema.DateTimeUtc,
    postIds: Schema.Array(PostId),
    reviewBatchId: ReviewBatchId,
    title: Schema.NonEmptyString,
    tokenDigest: ReviewTokenDigest,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, ReviewBatchAlreadyExists, ReviewBatchEmpty],
  reply: { reviewBatchId: ReviewBatchId },
}) {}

export class RecordReviewDecision extends Domain.Command("RecordReviewDecision", {
  events: [ReviewDecisionRecorded],
  input: {
    comment: Schema.NullOr(Schema.String),
    decision: ReviewDecisionKind,
    postId: PostId,
    reviewBatchId: ReviewBatchId,
    reviewerName: Schema.NonEmptyString,
    tokenDigest: Schema.NullOr(Schema.NonEmptyString),
  },
  middleware: [Session],
  rejects: [
    Forbidden,
    ReviewBatchNotFound,
    ReviewBatchClosed,
    ReviewBatchExpired,
    InvalidReviewToken,
    PostNotInReviewBatch,
  ],
}) {}

export class RevokeReviewBatch extends Domain.Command("RevokeReviewBatch", {
  events: [ReviewBatchRevoked],
  input: {
    reviewBatchId: ReviewBatchId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, ReviewBatchNotFound],
}) {}

export const matchesReviewToken = (
  expectedDigest: Redacted.Redacted<string>,
  cmdTokenDigest: string | null,
  visitorTokenDigest: string,
): boolean => {
  const expected = Redacted.value(expectedDigest);

  return cmdTokenDigest === expected && visitorTokenDigest === expected;
};

export const isFirstReviewDecision = (
  decisions: Readonly<Record<string, ReviewAuditEntry>>,
  postId: PostId,
): boolean => decisions[postId] === undefined;

export const isReviewBatchCompletedAfterDecision = (
  decisions: Readonly<Record<string, ReviewAuditEntry>>,
  postId: PostId,
  totalPosts: number,
): boolean => {
  const decidedCount = Object.keys(decisions).length + (decisions[postId] === undefined ? 1 : 0);

  return decidedCount >= totalPosts;
};

export const putReviewDecision = (
  decisions: Readonly<Record<string, ReviewAuditEntry>>,
  entry: ReviewAuditEntry,
) => ({
  ...decisions,
  [entry.postId]: entry,
});

export const ReviewBatchState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Active", {
    decisions: Schema.Record(Schema.String, ReviewAuditEntry),
    expiresAt: Schema.DateTimeUtc,
    postIds: Schema.Array(PostId),
    reviewBatchId: ReviewBatchId,
    status: ReviewBatchStatus,
    title: Schema.NonEmptyString,
    tokenDigest: ReviewTokenDigest,
    workspaceId: WorkspaceId,
  }),
]);
export type ReviewBatchState = typeof ReviewBatchState.Type;

export class ReviewBatch extends Domain.Aggregate("ReviewBatch", {
  commands: [CreateReviewBatch, RecordReviewDecision, RevokeReviewBatch],
  decide: {
    CreateReviewBatch: Effect.fn(function* (state, cmd) {
      yield* requireWorkspaceAccess(cmd.workspaceId, "workspace:write", "workspace:write");

      if (state._tag !== "Absent") {
        return yield* new ReviewBatchAlreadyExists();
      }

      const uniquePostIds = [...new Set(cmd.postIds)];

      if (uniquePostIds.length === 0) {
        return yield* new ReviewBatchEmpty();
      }

      return [
        new ReviewBatchCreated({
          expiresAt: cmd.expiresAt,
          postIds: uniquePostIds,
          reviewBatchId: cmd.reviewBatchId,
          title: cmd.title,
          tokenDigest: cmd.tokenDigest,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    RecordReviewDecision: Effect.fn(function* (state, cmd) {
      const actor = yield* CurrentActor;

      if (state._tag === "Absent") {
        return yield* new ReviewBatchNotFound();
      }

      if (state.status === "revoked" || state.status === "completed") {
        return yield* new ReviewBatchClosed();
      }

      if (actor._tag === "Visitor") {
        if (!matchesReviewToken(state.tokenDigest, cmd.tokenDigest, actor.tokenDigest)) {
          return yield* new InvalidReviewToken();
        }
      } else {
        yield* requireWorkspaceAccess(state.workspaceId, "posts:review");
      }

      const now = yield* DateTime.now;

      if (DateTime.isGreaterThanOrEqualTo(now, state.expiresAt)) {
        return yield* new ReviewBatchExpired();
      }

      if (!state.postIds.includes(cmd.postId)) {
        return yield* new PostNotInReviewBatch();
      }

      const isFirstDecisionForPost = isFirstReviewDecision(state.decisions, cmd.postId);
      const completedBatch = isReviewBatchCompletedAfterDecision(
        state.decisions,
        cmd.postId,
        state.postIds.length,
      );

      return [
        new ReviewDecisionRecorded({
          comment: cmd.comment,
          completedBatch,
          decidedAt: now,
          decision: cmd.decision,
          isFirstDecisionForPost,
          postId: cmd.postId,
          reviewBatchId: cmd.reviewBatchId,
          reviewerName: cmd.reviewerName,
          workspaceId: state.workspaceId,
        }),
      ];
    }),
    RevokeReviewBatch: Effect.fn(function* (state, cmd) {
      yield* requireWorkspaceAccess(cmd.workspaceId, "workspace:write", "workspace:write");

      if (state._tag === "Absent" || state.workspaceId !== cmd.workspaceId) {
        return yield* new ReviewBatchNotFound();
      }

      if (state.status === "revoked" || state.status === "completed") {
        return [];
      }

      return [
        new ReviewBatchRevoked({
          reviewBatchId: cmd.reviewBatchId,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
  },
  evolve: {
    ReviewBatchCreated: (_, event) => ({
      _tag: "Active" as const,
      decisions: {},
      expiresAt: event.expiresAt,
      postIds: event.postIds,
      reviewBatchId: event.reviewBatchId,
      status: "open" as const,
      title: event.title,
      tokenDigest: event.tokenDigest,
      workspaceId: event.workspaceId,
    }),
    ReviewBatchRevoked: (state) =>
      state._tag === "Active" && state.status !== "completed"
        ? { ...state, status: "revoked" as const }
        : state,
    ReviewDecisionRecorded: (state, event) =>
      state._tag === "Active" && state.status !== "completed" && state.status !== "revoked"
        ? {
            ...state,
            decisions: putReviewDecision(state.decisions, {
              comment: event.comment,
              decidedAt: event.decidedAt,
              decision: event.decision,
              postId: event.postId,
              reviewerName: event.reviewerName,
            }),
            status: event.completedBatch ? ("completed" as const) : ("open" as const),
          }
        : state,
  },
  id: ReviewBatchId,
  initial: { _tag: "Absent" },
  invariants: {
    BatchHasAtLeastOnePost: (state) => state._tag !== "Active" || state.postIds.length >= 1,
  },
  keyOf: (cmd) => cmd.reviewBatchId,
  reply: {
    CreateReviewBatch: (state) => ({
      reviewBatchId: state._tag === "Active" ? state.reviewBatchId : ReviewBatchId.make("absent"),
    }),
  },
  state: ReviewBatchState,
  transitions: {
    CompletedBatchStaysCompleted: ({ after, before }) =>
      !(before._tag === "Active" && before.status === "completed") ||
      (after._tag === "Active" && after.status === "completed"),
    RevokedBatchStaysRevoked: ({ after, before }) =>
      !(before._tag === "Active" && before.status === "revoked") ||
      (after._tag === "Active" && after.status === "revoked"),
  },
}) {}

const BatchSummary = Schema.Struct({
  decidedCount: Schema.Int,
  expiresAt: Schema.DateTimeUtc,
  postCount: Schema.Int,
  status: ReviewBatchStatus,
  title: Schema.String,
});

export class WorkspaceReviews extends Domain.View("WorkspaceReviews", {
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

      return existing === undefined || existing.status !== "open"
        ? view
        : {
            ...view,
            batches: {
              ...view.batches,
              [event.reviewBatchId]: {
                ...existing,
                decidedCount: event.isFirstDecisionForPost
                  ? Math.min(existing.postCount, existing.decidedCount + 1)
                  : existing.decidedCount,
                status: event.completedBatch ? ("completed" as const) : ("open" as const),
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
  aggregates: [ReviewBatch],
  views: [WorkspaceReviews],
}) {}

export const ReviewsHandlers = Layer.mergeAll(WorkspaceReviewsLive);
