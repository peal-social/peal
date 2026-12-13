import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import { ReviewArchived } from "./ArchiveReview.command.ts";
import {
  ReviewReplyFailed,
  ReviewReplySent,
  ReviewReplyUnconfirmed,
} from "./EndReviewReply.command.ts";
import { ReplyWithdrawn } from "./EndWithdrawal.command.ts";
import { ReviewOpened } from "./OpenReview.command.ts";
import { ReviewReplyWritten } from "./ReplyToReview.command.ts";
import { Review, reviewReplyOf, type ReviewState } from "./Review.aggregate.ts";
import { ReviewStore } from "./ReviewStore.ts";

const hasActiveReply = (s: ReviewState): boolean => {
  if (s._tag !== "Known") return false;
  const withdrawnAt =
    s.withdrawal?._tag === "Done" ? DateTime.toEpochMillis(s.withdrawal.at) : null;
  return s.replies.some(
    (reply) =>
      reply.status._tag !== "Failed" &&
      (withdrawnAt === null || DateTime.toEpochMillis(reply.writtenAt) > withdrawnAt),
  );
};

/**
 * Projects review doubts, archived status, and active reply state into the
 * reviews store so both the reviews sweep and filtered list queries stay
 * consistent with the `Review` aggregate.
 */
export class ReviewDoubts extends Domain.Projection(
  "ReviewDoubts",
  {
    from: [Review],
    key: Review,
    on: [
      ReviewReplyWritten,
      ReviewReplyUnconfirmed,
      ReviewReplySent,
      ReviewReplyFailed,
      ReviewArchived,
      ReviewOpened,
      ReplyWithdrawn,
    ],
  },
  {
    description: "Projects review doubts, archived marks, and reply state into the reviews store.",
  },
) {}

export const ReviewDoubtsLive = ReviewDoubts.toLayer(
  Effect.gen(function* () {
    const store = yield* ReviewStore;
    const reviews = yield* Review;

    return {
      write: Effect.fn(function* (batch) {
        for (const { key, event, envelope } of batch) {
          yield* Match.valueTags(event, {
            ReviewArchived: () => store.setArchived(key.id, true),
            ReviewOpened: () => store.setArchived(key.id, false),
            ReviewReplyWritten: () => store.setReplied(key.id, true),
            ReplyWithdrawn: () =>
              reviews
                .get(key)
                .pipe(Effect.flatMap((s) => store.setReplied(key.id, hasActiveReply(s)))),
            ReviewReplySent: (sent) =>
              store.settle(sent.replyId).pipe(Effect.flatMap(() => store.setReplied(key.id, true))),
            ReviewReplyFailed: (failed) =>
              store.settle(failed.replyId).pipe(
                Effect.flatMap(() => reviews.get(key)),
                Effect.flatMap((s) => store.setReplied(key.id, hasActiveReply(s))),
              ),
            ReviewReplyUnconfirmed: (unconfirmed) =>
              reviews.get(key).pipe(
                Effect.flatMap((s) => {
                  const reply = reviewReplyOf(s, unconfirmed.replyId);
                  if (
                    s._tag !== "Known" ||
                    reply === undefined ||
                    reply.status._tag !== "Unconfirmed"
                  ) {
                    return Effect.void;
                  }
                  return store.doubt({
                    reviewId: key.id,
                    replyId: unconfirmed.replyId,
                    socialAccountId: s.socialAccountId,
                    text: reply.text,
                    since: envelope.at,
                  });
                }),
              ),
          });
        }
      }),
      rewrite: Effect.fn(function* () {}),
    };
  }),
);
