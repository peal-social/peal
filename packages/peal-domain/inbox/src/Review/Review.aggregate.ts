import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import { memberInPerson } from "peal-domain-shared/Permission";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { memberActing } from "../Acting.ts";
import { ReplyId, replyIdOf } from "../Comment/Reply.id.ts";
import { blocks, FailureReason, Reply, type ReplyStatus } from "../Comment/Reply.ts";
import { ReplyEmpty } from "../Comment/ReplyEmpty.rejection.ts";
import { ReplyTooLong } from "../Comment/ReplyTooLong.rejection.ts";
import { replyInInbox } from "../Permissions.ts";
import { ArchiveReview, ReviewArchived } from "./ArchiveReview.command.ts";
import { AttemptReviewReply, ReviewReplyAttempted } from "./AttemptReviewReply.command.ts";
import {
  EndReviewReply,
  ReviewReplyFailed,
  ReviewReplySent,
  ReviewReplyUnconfirmed,
} from "./EndReviewReply.command.ts";
import { EndWithdrawal, ReplyWithdrawn, WithdrawalFailed } from "./EndWithdrawal.command.ts";
import { ExpireReview, ReviewExpired } from "./ExpireReview.command.ts";
import { OpenReview, ReviewOpened } from "./OpenReview.command.ts";
import {
  maxReviewReplyBytes,
  ReplyToReview,
  ReviewGone,
  ReviewNotFound,
  ReviewReplyPending,
  ReviewReplyUnavailable,
  ReviewReplyWritten,
} from "./ReplyToReview.command.ts";
import { ReviewId } from "./Review.id.ts";
import { ReviewFacts } from "./ReviewFacts.context.ts";
import { ReviewWithdrawalPending } from "./ReviewWithdrawalPending.rejection.ts";
import { SettleReviewReply } from "./SettleReviewReply.command.ts";
import { WithdrawalRequested, WithdrawReviewReply } from "./WithdrawReviewReply.command.ts";

/** The last request to take the location's reply off the review: on its way, done, or refused and why. */
export const Withdrawal = Schema.Union([
  Schema.TaggedStruct("Pending", {}),
  Schema.TaggedStruct("Done", { at: Schema.DateTimeUtc }),
  Schema.TaggedStruct("Failed", { at: Schema.DateTimeUtc, reason: FailureReason }),
]);
export type Withdrawal = typeof Withdrawal.Type;

/**
 * What the workspace did about one review: its replies, one on its way or
 * in doubt at a time, whether it was set aside, and the last withdrawal of
 * the location's reply.
 */
export const ReviewState = Schema.Union([
  Schema.TaggedStruct("Absent", {
    /** Next unused reply sequence number, kept across resets so saga ids never collide. */
    nextReply: Schema.optionalKey(Schema.Int),
  }),
  Schema.TaggedStruct("Known", {
    workspaceId: WorkspaceId,
    socialAccountId: SocialAccountId,
    replies: Schema.Array(Reply),
    archived: Schema.optionalKey(Schema.Boolean),
    withdrawal: Schema.optionalKey(Withdrawal),
    /** Next unused reply sequence number, strictly monotonic across the review's history. */
    nextReply: Schema.optionalKey(Schema.Int),
  }),
]);
export type ReviewState = typeof ReviewState.Type;

const sequenceOf = (id: string): number => {
  const hash = id.lastIndexOf("#");
  if (hash === -1) return 0;
  const n = Number(id.slice(hash + 1));
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
};

const lastReplyNumber = (s: ReviewState): number => {
  const fromCounter = s.nextReply !== undefined ? s.nextReply - 1 : 0;
  if (s._tag !== "Known") return fromCounter;
  let max = Math.max(fromCounter, s.replies.length);
  for (const reply of s.replies) {
    max = Math.max(max, sequenceOf(reply.replyId));
  }
  return max;
};

/**
 * Next unused reply sequence number for a review at stream `version`.
 * Continues monotonically across `DropReview` delete rewrites (which reset
 * state to `initial` while preserving `version`).
 */
export const nextReplyNumber = (s: ReviewState, version: number): number => {
  if (s._tag === "Known") return lastReplyNumber(s) + 1;
  if (s.nextReply !== undefined) return s.nextReply;
  return version + 1;
};

interface CarriedNextReply {
  readonly nextReply?: number;
}

const carriedNextReply = (
  s: Extract<ReviewState, { readonly _tag: "Absent" }>,
  seq?: number,
): CarriedNextReply => {
  if (s.nextReply !== undefined) return { nextReply: s.nextReply };
  return seq !== undefined && seq > 1 ? { nextReply: seq } : {};
};

export const reviewReplyOf = (s: ReviewState, replyId: ReplyId): Reply | undefined =>
  s._tag === "Known" ? s.replies.find((reply) => reply.replyId === replyId) : undefined;

const withStatus = (s: ReviewState, replyId: ReplyId, status: ReplyStatus): ReviewState =>
  s._tag === "Known"
    ? {
        ...s,
        replies: s.replies.map((reply) =>
          reply.replyId === replyId ? { ...reply, status } : reply,
        ),
      }
    : s;

/** The review as it starts when its first event is not a reply. */
const known = (
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  s: Extract<ReviewState, { readonly _tag: "Absent" }>,
  seq?: number,
): Extract<ReviewState, { readonly _tag: "Known" }> => ({
  _tag: "Known",
  workspaceId,
  socialAccountId,
  replies: [],
  ...carriedNextReply(s, seq),
});

/** How the review's own marks change it, shared by the aggregate and the `Reviews` query's reading of it. */
export const markFold = {
  ReviewArchived: (s: ReviewState, e: ReviewArchived, seq?: number): ReviewState =>
    s._tag === "Known"
      ? { ...s, archived: true }
      : { ...known(e.workspaceId, e.socialAccountId, s, seq), archived: true },
  ReviewOpened: (s: ReviewState): ReviewState =>
    s._tag === "Known" ? { ...s, archived: false } : s,
  WithdrawalRequested: (s: ReviewState, e: WithdrawalRequested, seq?: number): ReviewState =>
    s._tag === "Known"
      ? { ...s, withdrawal: { _tag: "Pending" } }
      : { ...known(e.workspaceId, e.socialAccountId, s, seq), withdrawal: { _tag: "Pending" } },
  ReplyWithdrawn: (s: ReviewState, at: DateTime.Utc): ReviewState =>
    s._tag === "Known" ? { ...s, withdrawal: { _tag: "Done", at } } : s,
  WithdrawalFailed: (s: ReviewState, e: WithdrawalFailed, at: DateTime.Utc): ReviewState =>
    s._tag === "Known" ? { ...s, withdrawal: { _tag: "Failed", at, reason: e.reason } } : s,
};

/** The review of the caller's workspace, from its history or the store's facts; ReviewNotFound for another's. */
const ownReview = Effect.fn(function* (s: ReviewState, reviewId: ReviewId) {
  const facts = yield* ReviewFacts;
  const actor = yield* memberActing(replyInInbox);
  const where = s._tag === "Known" ? s : facts;
  if (
    where._tag !== "Known" ||
    actor._tag !== "Member" ||
    actor.workspaceId !== where.workspaceId
  ) {
    return yield* ReviewNotFound.make({ reviewId });
  }

  return where;
});

/** A text's length in UTF-8 bytes, as Google counts a reply. */
export const utf8Length = (text: string): number => new TextEncoder().encode(text).length;

/**
 * One review of a business location, as the workspace dealt with it. What
 * the review says, its stars and who wrote it are in the reviews' store,
 * kept 29 days from Google's own `updateTime`, never here.
 */
export class Review extends Domain.Aggregate(
  "Review",
  {
    id: ReviewId,
    state: ReviewState,
    initial: { _tag: "Absent" },
    commands: [
      ReplyToReview,
      AttemptReviewReply,
      EndReviewReply,
      SettleReviewReply,
      ExpireReview,
      ArchiveReview,
      OpenReview,
      WithdrawReviewReply,
      EndWithdrawal,
    ],
    keyOf: (command) => command.reviewId,
    decide: {
      ReplyToReview: Effect.fn(function* (s, cmd, { version }) {
        const facts = yield* ReviewFacts;
        const actor = yield* memberActing(replyInInbox);
        if (
          facts._tag !== "Known" ||
          actor._tag !== "Member" ||
          actor.workspaceId !== facts.workspaceId
        ) {
          return yield* ReviewNotFound.make({ reviewId: cmd.reviewId });
        }
        const person = yield* memberInPerson(replyInInbox, facts.workspaceId);
        if (!facts.shown) return yield* ReviewGone.make({ reviewId: cmd.reviewId });
        if (facts.replying !== "available")
          return yield* ReviewReplyUnavailable.make({ standing: facts.replying });
        if (cmd.text.trim() === "") return yield* ReplyEmpty.make();
        const length = utf8Length(cmd.text);
        if (length > maxReviewReplyBytes)
          return yield* ReplyTooLong.make({ length, maximum: maxReviewReplyBytes });
        const waiting = s._tag === "Known" ? s.replies.find(blocks) : undefined;
        if (waiting !== undefined)
          return yield* ReviewReplyPending.make({ replyId: waiting.replyId });
        // The withdrawal takes off whatever reply Google shows when it runs: this one could be it.
        if (s._tag === "Known" && s.withdrawal?._tag === "Pending") {
          return yield* ReviewWithdrawalPending.make({ reviewId: cmd.reviewId });
        }

        return [
          ReviewReplyWritten.make({
            replyId: replyIdOf(cmd.reviewId, nextReplyNumber(s, version)),
            workspaceId: facts.workspaceId,
            socialAccountId: facts.socialAccountId,
            text: cmd.text,
            authorId: person.userId,
          }),
        ];
      }),
      ArchiveReview: Effect.fn(function* (s, cmd) {
        const where = yield* ownReview(s, cmd.reviewId);

        if (s._tag === "Known" && s.archived === true) return [];
        return [
          ReviewArchived.make({
            workspaceId: where.workspaceId,
            socialAccountId: where.socialAccountId,
          }),
        ];
      }),
      OpenReview: Effect.fn(function* (s, cmd) {
        yield* ownReview(s, cmd.reviewId);

        return s._tag === "Known" && s.archived === true ? [ReviewOpened.make()] : [];
      }),
      WithdrawReviewReply: Effect.fn(function* (s, cmd) {
        const facts = yield* ReviewFacts;
        yield* memberActing(replyInInbox);
        if (facts._tag !== "Known") return yield* ReviewNotFound.make({ reviewId: cmd.reviewId });
        const where = yield* ownReview(s, cmd.reviewId);
        yield* memberInPerson(replyInInbox, where.workspaceId);
        if (facts.replying !== "available")
          return yield* ReviewReplyUnavailable.make({ standing: facts.replying });
        const waiting = s._tag === "Known" ? s.replies.find(blocks) : undefined;
        if (waiting !== undefined)
          return yield* ReviewReplyPending.make({ replyId: waiting.replyId });

        if (s._tag === "Known" && s.withdrawal?._tag === "Pending") return [];
        return [
          WithdrawalRequested.make({
            workspaceId: facts.workspaceId,
            socialAccountId: facts.socialAccountId,
          }),
        ];
      }),
      EndWithdrawal: (s, cmd) => {
        if (s._tag !== "Known" || s.withdrawal?._tag !== "Pending") return [];
        return cmd.outcome._tag === "Done"
          ? [ReplyWithdrawn.make()]
          : [WithdrawalFailed.make({ reason: cmd.outcome.reason })];
      },
      AttemptReviewReply: (s, cmd) => {
        const reply = reviewReplyOf(s, cmd.replyId);
        return reply?.status._tag === "Pending" && reply.status.attemptedAt === null
          ? [ReviewReplyAttempted.make({ replyId: cmd.replyId })]
          : [];
      },
      EndReviewReply: (s, cmd) => {
        if (reviewReplyOf(s, cmd.replyId)?.status._tag !== "Pending") return [];
        return Match.valueTags(cmd.outcome, {
          Sent: () => [ReviewReplySent.make({ replyId: cmd.replyId })],
          Failed: (outcome) => [
            ReviewReplyFailed.make({ replyId: cmd.replyId, reason: outcome.reason }),
          ],
          Unconfirmed: (outcome) => [
            ReviewReplyUnconfirmed.make({ replyId: cmd.replyId, reason: outcome.reason }),
          ],
        });
      },
      ExpireReview: (s) =>
        s._tag === "Known" && !s.replies.some(blocks) && s.withdrawal?._tag !== "Pending"
          ? [ReviewExpired.make()]
          : [],
      SettleReviewReply: (s, cmd) => {
        const status = reviewReplyOf(s, cmd.replyId)?.status;
        if (status?._tag !== "Unconfirmed") return [];
        if (DateTime.toEpochMillis(cmd.readStartedAt) < DateTime.toEpochMillis(status.at))
          return [];
        return cmd.shown
          ? [ReviewReplySent.make({ replyId: cmd.replyId })]
          : [ReviewReplyFailed.make({ replyId: cmd.replyId, reason: "notSent" })];
      },
    },
    evolve: {
      ReviewReplyWritten: (s, e, { at }) => {
        const reply: Reply = {
          replyId: e.replyId,
          text: e.text,
          authorId: e.authorId,
          automationId: null,
          writtenAt: at,
          status: { _tag: "Pending", attemptedAt: null },
        };
        const nextReply = Math.max(lastReplyNumber(s) + 1, sequenceOf(e.replyId) + 1);
        return s._tag === "Known"
          ? { ...s, replies: [...s.replies, reply], nextReply }
          : {
              _tag: "Known" as const,
              workspaceId: e.workspaceId,
              socialAccountId: e.socialAccountId,
              replies: [reply],
              nextReply,
            };
      },
      ReviewReplyAttempted: (s, e, { at }) =>
        withStatus(s, e.replyId, { _tag: "Pending", attemptedAt: at }),
      ReviewReplySent: (s, e, { at }) =>
        withStatus(s, e.replyId, { _tag: "Sent", at, platformReplyId: null, permalink: null }),
      ReviewReplyFailed: (s, e, { at }) =>
        withStatus(s, e.replyId, { _tag: "Failed", at, reason: e.reason }),
      ReviewReplyUnconfirmed: (s, e, { at }) =>
        withStatus(s, e.replyId, { _tag: "Unconfirmed", at, reason: e.reason }),
      ReviewExpired: (s) => s,
      ReviewArchived: (s, e, { seq }) => markFold.ReviewArchived(s, e, seq),
      ReviewOpened: (s) => markFold.ReviewOpened(s),
      WithdrawalRequested: (s, e, { seq }) => markFold.WithdrawalRequested(s, e, seq),
      ReplyWithdrawn: (s, _e, { at }) => markFold.ReplyWithdrawn(s, at),
      WithdrawalFailed: (s, e, { at }) => markFold.WithdrawalFailed(s, e, at),
    },
    reply: {
      ReplyToReview: (s) => ({
        replyId: s._tag === "Known" ? s.replies[s.replies.length - 1]!.replyId : ReplyId.make(""),
      }),
      AttemptReviewReply: (s, events) => {
        const attempted = events.find((e) => e._tag === "ReviewReplyAttempted");
        const reply = attempted === undefined ? undefined : reviewReplyOf(s, attempted.replyId);
        return {
          call:
            s._tag === "Known" &&
            reply?.status._tag === "Pending" &&
            reply.status.attemptedAt !== null
              ? {
                  _tag: "Send" as const,
                  socialAccountId: s.socialAccountId,
                  startedAt: reply.status.attemptedAt,
                }
              : { _tag: "Stop" as const },
        };
      },
    },
  },
  {
    description:
      "One review of a business location as the workspace dealt with it: its replies, one at a time.",
  },
) {}
