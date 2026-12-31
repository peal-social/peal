import * as Domain from "@alchemy.run/domain";
import { PostId, ReviewBatchId, WorkspaceId } from "@peal/shared/Ids";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { Post, requireReviewedRevision } from "../publishing/Post.aggregate.ts";
import {
  PostContentChanged,
  PostNotFound,
  PostRevision,
  ReviewCommentInput,
  ReviewerNameInput,
} from "../publishing/Post.command.ts";
import { requireHumanWorkspaceAccess, requireWorkspaceAccess } from "../shared/Authorization.ts";
import { CurrentActor } from "../shared/CurrentActor.context.ts";
import { Forbidden, HumanSessionRequired } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";
import {
  IssuedShareLink,
  requireShareLinkExpiry,
  ShareLinkExpiryOutOfRange,
  ShareLinkIssuer,
} from "../shared/ShareLink.ts";
import { WorkspaceListFull } from "../shared/WorkspaceListLimits.ts";

/** Longest title of a review batch, in UTF-16 code units. */
export const maxReviewBatchTitleLength = 200;

/** Most posts one review batch can hold. */
export const maxReviewBatchPosts = 100;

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
  revision: Schema.optionalKey(PostRevision),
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
  revision: Schema.optionalKey(PostRevision),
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
    postIds: Schema.Array(PostId).check(Schema.isMaxLength(maxReviewBatchPosts)),
    reviewBatchId: ReviewBatchId,
    title: Schema.NonEmptyString.check(Schema.isMaxLength(maxReviewBatchTitleLength)),
    workspaceId: WorkspaceId,
  },
  middleware: [Session, ShareLinkIssuer],
  rejects: [
    Forbidden,
    ReviewBatchAlreadyExists,
    ReviewBatchEmpty,
    ShareLinkExpiryOutOfRange,
    WorkspaceListFull,
  ],
  reply: {
    reviewBatchId: ReviewBatchId,
    reviewUrl: Schema.optionalKey(
      Schema.String.annotate({
        description:
          "The private link to send to the reviewer. Owners and editors with workspace:write can also fetch it again while the link is active.",
      }),
    ),
  },
}) {}

export class RecordReviewDecision extends Domain.Command("RecordReviewDecision", {
  events: [ReviewDecisionRecorded],
  input: {
    comment: Schema.NullOr(ReviewCommentInput),
    decision: ReviewDecisionKind,
    postId: PostId,
    reviewBatchId: ReviewBatchId,
    reviewerName: ReviewerNameInput,
    revision: PostRevision,
    tokenDigest: Schema.NullOr(Schema.NonEmptyString),
  },
  middleware: [Session],
  rejects: [
    Forbidden,
    HumanSessionRequired,
    ReviewBatchNotFound,
    ReviewBatchClosed,
    ReviewBatchExpired,
    InvalidReviewToken,
    PostNotInReviewBatch,
    PostNotFound,
    PostContentChanged,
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
  {
    commandTokenDigest,
    visitorTokenDigest,
  }: { readonly commandTokenDigest: string | null; readonly visitorTokenDigest: string },
): boolean => {
  const expected = Redacted.value(expectedDigest);

  return commandTokenDigest === expected && visitorTokenDigest === expected;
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

/** Whether a post has an answer for this very revision. Answers without one are for revision 0. */
export const hasReviewDecisionFor = (
  decisions: Readonly<Record<string, ReviewAuditEntry>>,
  postId: PostId,
  revision: number,
): boolean => {
  const decision = decisions[postId];

  return decision !== undefined && (decision.revision ?? 0) === revision;
};

export const isSameReviewAnswer = (
  decisions: Readonly<Record<string, ReviewAuditEntry>>,
  command: RecordReviewDecision,
): boolean => {
  const given = decisions[command.postId];

  return (
    given !== undefined &&
    given.comment === command.comment &&
    given.decision === command.decision &&
    given.reviewerName === command.reviewerName &&
    (given.revision ?? 0) === command.revision
  );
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
    createdAt: Schema.optionalKey(Schema.DateTimeUtc),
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

/** Who may answer for a batch: whoever holds its link, or a member who may review posts. */
export const requireReviewAccess = (
  batch: Extract<ReviewBatchState, { readonly _tag: "Active" }>,
  command: Pick<RecordReviewDecision, "tokenDigest">,
) =>
  Effect.gen(function* () {
    const actor = yield* CurrentActor;

    if (actor._tag !== "Visitor") {
      yield* requireHumanWorkspaceAccess(batch.workspaceId, {
        action: "record a review decision",
        capability: "posts:review",
      });
    } else if (
      !matchesReviewToken(batch.tokenDigest, {
        commandTokenDigest: command.tokenDigest,
        visitorTokenDigest: actor.tokenDigest,
      })
    ) {
      return yield* new InvalidReviewToken();
    }
  });

export class ReviewBatch extends Domain.Aggregate("ReviewBatch", {
  commands: [CreateReviewBatch, RevokeReviewBatch],
  decide: {
    CreateReviewBatch: Effect.fn(function* (state, command) {
      yield* requireWorkspaceAccess(command.workspaceId, "workspace:write", "workspace:write");

      if (state._tag !== "Absent") {
        return yield* new ReviewBatchAlreadyExists();
      }

      const uniquePostIds = [...new Set(command.postIds)];

      if (Array.isReadonlyArrayEmpty(uniquePostIds)) {
        return yield* new ReviewBatchEmpty();
      }

      yield* requireShareLinkExpiry(command.expiresAt);
      const link = yield* IssuedShareLink;

      return [
        new ReviewBatchCreated({
          expiresAt: command.expiresAt,
          postIds: uniquePostIds,
          reviewBatchId: command.reviewBatchId,
          title: command.title,
          tokenDigest: Redacted.make(link.digest),
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    RevokeReviewBatch: Effect.fn(function* (state, command) {
      yield* requireWorkspaceAccess(command.workspaceId, "workspace:write", "workspace:write");

      if (state._tag === "Absent" || state.workspaceId !== command.workspaceId) {
        return yield* new ReviewBatchNotFound();
      }

      if (state.status === "revoked") {
        return [];
      }

      return [
        new ReviewBatchRevoked({
          reviewBatchId: command.reviewBatchId,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
  },
  events: [ReviewDecisionRecorded],
  evolve: {
    ReviewBatchCreated: (_, event, { at }) => ({
      _tag: "Active" as const,
      createdAt: at,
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
      state._tag === "Active" ? { ...state, status: "revoked" as const } : state,
    ReviewDecisionRecorded: (state, event) =>
      state._tag === "Active" && state.status !== "revoked"
        ? {
            ...state,
            decisions: putReviewDecision(state.decisions, {
              comment: event.comment,
              decidedAt: event.decidedAt,
              decision: event.decision,
              postId: event.postId,
              reviewerName: event.reviewerName,
              ...(event.revision !== undefined ? { revision: event.revision } : {}),
            }),
            status:
              event.completedBatch || state.status === "completed"
                ? ("completed" as const)
                : ("open" as const),
          }
        : state,
  },
  id: ReviewBatchId,
  initial: { _tag: "Absent" },
  invariants: {
    BatchHasAtLeastOnePost: (state) => state._tag !== "Active" || state.postIds.length >= 1,
  },
  keyOf: (command) => command.reviewBatchId,
  reply: {
    CreateReviewBatch: (state) => ({
      reviewBatchId: state._tag === "Active" ? state.reviewBatchId : ReviewBatchId.make("absent"),
    }),
  },
  state: ReviewBatchState,
  transitions: {
    CompletedBatchNeverReopens: ({ after, before }) =>
      !(before._tag === "Active" && before.status === "completed") ||
      (after._tag === "Active" && after.status !== "open"),
    RevokedBatchStaysRevoked: ({ after, before }) =>
      !(before._tag === "Active" && before.status === "revoked") ||
      (after._tag === "Active" && after.status === "revoked"),
  },
}) {}

/**
 * Records a reviewer's decision, only for the revision of the post the reviewer saw. A completed
 * batch takes no more decisions, except on a post that changed after it was answered.
 */
export class RecordReviewDecisionDecision extends Domain.Decision(RecordReviewDecision, {
  reads: { batch: ReviewBatch, post: Post },
  keyOf: (command) => ({ batch: command.reviewBatchId, post: command.postId }),
  decide: ({ batch, post }, command) =>
    Effect.gen(function* () {
      const { state } = batch;

      if (state._tag === "Absent") {
        return yield* new ReviewBatchNotFound();
      }

      yield* requireReviewAccess(state, command);

      if (state.status === "revoked") {
        return yield* new ReviewBatchClosed();
      }

      const now = yield* DateTime.now;

      if (DateTime.isGreaterThanOrEqualTo(now, state.expiresAt)) {
        return yield* new ReviewBatchExpired();
      }

      if (!state.postIds.includes(command.postId)) {
        return yield* new PostNotInReviewBatch();
      }

      if (post.state._tag !== "Existing" || post.state.workspaceId !== state.workspaceId) {
        return yield* new PostNotFound();
      }

      yield* requireReviewedRevision(post.state, command.revision);

      // The same answer again, as a second click sends it. The first one stands.
      if (isSameReviewAnswer(state.decisions, command)) {
        return [];
      }

      if (
        state.status === "completed" &&
        hasReviewDecisionFor(state.decisions, command.postId, command.revision)
      ) {
        return yield* new ReviewBatchClosed();
      }

      return [
        batch.record(
          new ReviewDecisionRecorded({
            comment: command.comment,
            completedBatch: isReviewBatchCompletedAfterDecision(
              state.decisions,
              command.postId,
              state.postIds.length,
            ),
            decidedAt: now,
            decision: command.decision,
            isFirstDecisionForPost: isFirstReviewDecision(state.decisions, command.postId),
            postId: command.postId,
            reviewBatchId: command.reviewBatchId,
            reviewerName: command.reviewerName,
            revision: command.revision,
            workspaceId: state.workspaceId,
          }),
        ),
      ];
    }),
}) {}
