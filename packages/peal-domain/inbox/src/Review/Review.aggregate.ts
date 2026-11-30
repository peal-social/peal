import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { memberInPerson } from "peal-domain-shared/Permission";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { memberActing } from "../Acting.ts";
import { replyInInbox } from "../Permissions.ts";
import { blocks, Reply, type ReplyStatus } from "../Comment/Reply.ts";
import { ReplyId, replyIdOf } from "../Comment/Reply.id.ts";
import { ReplyEmpty } from "../Comment/ReplyEmpty.rejection.ts";
import { ReplyTooLong } from "../Comment/ReplyTooLong.rejection.ts";
import { AttemptReviewReply, ReviewReplyAttempted } from "./AttemptReviewReply.command.ts";
import { EndReviewReply, ReviewReplyFailed, ReviewReplySent, ReviewReplyUnconfirmed } from "./EndReviewReply.command.ts";
import {
  maxReviewReplyBytes,
  ReplyToReview,
  ReviewGone,
  ReviewNotFound,
  ReviewReplyPending,
  ReviewReplyUnavailable,
  ReviewReplyWritten,
} from "./ReplyToReview.command.ts";
import { ExpireReview, ReviewExpired } from "./ExpireReview.command.ts";
import { ReviewId } from "./Review.id.ts";
import { ReviewFacts } from "./ReviewFacts.context.ts";
import { SettleReviewReply } from "./SettleReviewReply.command.ts";

/** What the workspace did about one review: its replies, one on its way or in doubt at a time. */
export const ReviewState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Known", { workspaceId: WorkspaceId, socialAccountId: SocialAccountId, replies: Schema.Array(Reply) }),
]);
export type ReviewState = typeof ReviewState.Type;

export const reviewReplyOf = (s: ReviewState, replyId: ReplyId): Reply | undefined =>
  s._tag === "Known" ? s.replies.find((reply) => reply.replyId === replyId) : undefined;

const withStatus = (s: ReviewState, replyId: ReplyId, status: ReplyStatus): ReviewState =>
  s._tag === "Known"
    ? { ...s, replies: s.replies.map((reply) => (reply.replyId === replyId ? { ...reply, status } : reply)) }
    : s;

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
    commands: [ReplyToReview, AttemptReviewReply, EndReviewReply, SettleReviewReply, ExpireReview],
    keyOf: (command) => command.reviewId,
    decide: {
      ReplyToReview: Effect.fn(function* (s, cmd) {
        const facts = yield* ReviewFacts;
        const actor = yield* memberActing(replyInInbox);
        if (facts._tag !== "Known" || actor._tag !== "Member" || actor.workspaceId !== facts.workspaceId) {
          return yield* new ReviewNotFound({ reviewId: cmd.reviewId });
        }
        const person = yield* memberInPerson(replyInInbox, facts.workspaceId);
        if (!facts.shown) return yield* new ReviewGone({ reviewId: cmd.reviewId });
        if (facts.replying !== "available") return yield* new ReviewReplyUnavailable({ standing: facts.replying });
        if (cmd.text.trim() === "") return yield* new ReplyEmpty();
        const length = utf8Length(cmd.text);
        if (length > maxReviewReplyBytes) return yield* new ReplyTooLong({ length, maximum: maxReviewReplyBytes });
        const waiting = s._tag === "Known" ? s.replies.find(blocks) : undefined;
        if (waiting !== undefined) return yield* new ReviewReplyPending({ replyId: waiting.replyId });
        return [
          new ReviewReplyWritten({
            replyId: replyIdOf(cmd.reviewId, s._tag === "Known" ? s.replies.length + 1 : 1),
            workspaceId: facts.workspaceId,
            socialAccountId: facts.socialAccountId,
            text: cmd.text,
            authorId: person.userId,
          }),
        ];
      }),
      AttemptReviewReply: (s, cmd) => {
        const reply = reviewReplyOf(s, cmd.replyId);
        return reply?.status._tag === "Pending" && reply.status.attemptedAt === null
          ? [new ReviewReplyAttempted({ replyId: cmd.replyId })]
          : [];
      },
      EndReviewReply: (s, cmd) => {
        if (reviewReplyOf(s, cmd.replyId)?.status._tag !== "Pending") return [];
        const outcome = cmd.outcome;
        switch (outcome._tag) {
          case "Sent":
            return [new ReviewReplySent({ replyId: cmd.replyId })];
          case "Failed":
            return [new ReviewReplyFailed({ replyId: cmd.replyId, reason: outcome.reason })];
          case "Unconfirmed":
            return [new ReviewReplyUnconfirmed({ replyId: cmd.replyId, reason: outcome.reason })];
        }
      },
      ExpireReview: (s) =>
        s._tag === "Known" && !s.replies.some(blocks) ? [new ReviewExpired()] : [],
      SettleReviewReply: (s, cmd) => {
        const status = reviewReplyOf(s, cmd.replyId)?.status;
        if (status?._tag !== "Unconfirmed") return [];
        if (DateTime.toEpochMillis(cmd.readStartedAt) < DateTime.toEpochMillis(status.at)) return [];
        return cmd.shown
          ? [new ReviewReplySent({ replyId: cmd.replyId })]
          : [new ReviewReplyFailed({ replyId: cmd.replyId, reason: "notSent" })];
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
        return s._tag === "Known"
          ? { ...s, replies: [...s.replies, reply] }
          : { _tag: "Known" as const, workspaceId: e.workspaceId, socialAccountId: e.socialAccountId, replies: [reply] };
      },
      ReviewReplyAttempted: (s, e, { at }) => withStatus(s, e.replyId, { _tag: "Pending", attemptedAt: at }),
      ReviewReplySent: (s, e, { at }) => withStatus(s, e.replyId, { _tag: "Sent", at, platformReplyId: null, permalink: null }),
      ReviewReplyFailed: (s, e, { at }) => withStatus(s, e.replyId, { _tag: "Failed", at, reason: e.reason }),
      ReviewReplyUnconfirmed: (s, e, { at }) => withStatus(s, e.replyId, { _tag: "Unconfirmed", at, reason: e.reason }),
      ReviewExpired: (s) => s,
    },
    reply: {
      ReplyToReview: (s) => ({ replyId: s._tag === "Known" ? s.replies[s.replies.length - 1]!.replyId : ReplyId.make("") }),
      AttemptReviewReply: (s, events) => {
        const attempted = events.find((e) => e._tag === "ReviewReplyAttempted");
        const reply = attempted === undefined ? undefined : reviewReplyOf(s, attempted.replyId);
        return {
          call:
            s._tag === "Known" && reply?.status._tag === "Pending" && reply.status.attemptedAt !== null
              ? { _tag: "Send" as const, socialAccountId: s.socialAccountId, startedAt: reply.status.attemptedAt }
              : { _tag: "Stop" as const },
        };
      },
    },
  },
  { description: "One review of a business location as the workspace dealt with it: its replies, one at a time." },
) {}
