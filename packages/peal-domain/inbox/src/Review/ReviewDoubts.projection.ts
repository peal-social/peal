import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import {
  ReviewReplyFailed,
  ReviewReplySent,
  ReviewReplyUnconfirmed,
} from "./EndReviewReply.command.ts";
import { Review, reviewReplyOf } from "./Review.aggregate.ts";
import { ReviewStore } from "./ReviewStore.ts";

/**
 * The replies to reviews left in doubt, beside the reviews in the store,
 * with their text: what the reviews sweep compares with the location's
 * reply a later read finds, to send `SettleReviewReply`. A reply sent or
 * failed is no longer in doubt.
 */
export class ReviewDoubts extends Domain.Projection(
  "ReviewDoubts",
  { from: [Review], key: Review, on: [ReviewReplyUnconfirmed, ReviewReplySent, ReviewReplyFailed] },
  { description: "The replies to reviews in doubt, for the reviews sweep to settle." },
) {}

export const ReviewDoubtsLive = ReviewDoubts.toLayer(
  Effect.gen(function* () {
    const store = yield* ReviewStore;
    const reviews = yield* Review;
    return {
      write: Effect.fn(function* (batch) {
        for (const { key, event, envelope } of batch) {
          if (event._tag !== "ReviewReplyUnconfirmed") {
            yield* store.settle(event.replyId);
            continue;
          }
          const s = yield* reviews.get(key);
          const reply = reviewReplyOf(s, event.replyId);
          if (s._tag !== "Known" || reply === undefined || reply.status._tag !== "Unconfirmed")
            continue;
          yield* store.doubt({
            reviewId: key.id,
            replyId: event.replyId,
            socialAccountId: s.socialAccountId,
            text: reply.text,
            since: envelope.at,
          });
        }
      }),
      rewrite: Effect.fn(function* () {}),
    };
  }),
);
