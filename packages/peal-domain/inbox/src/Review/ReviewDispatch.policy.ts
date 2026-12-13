import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { ReviewReplyUnconfirmed } from "./EndReviewReply.command.ts";
import { ExpireReview, reviewKeptFor } from "./ExpireReview.command.ts";
import { ReviewReplyWritten } from "./ReplyToReview.command.ts";
import { Review } from "./Review.aggregate.ts";
import { ReviewCheck } from "./ReviewCheck.saga.ts";
import { ReviewDelivery } from "./ReviewDelivery.saga.ts";

/**
 * Whenever a reply to a review is written, send it; whenever one is left
 * in doubt, check it an hour on; and keep what was done about the review
 * 29 days from its last reply. Each run is keyed by the reply, so a
 * policy that runs twice starts each once.
 */
export class ReviewDispatch extends Domain.Policy(
  "ReviewDispatch",
  { from: Review, on: [ReviewReplyWritten, ReviewReplyUnconfirmed] },
  { description: "Sends each reply to a review, and checks one left in doubt an hour on." },
) {}

export const ReviewDispatchLive = ReviewDispatch.toLayer(
  Effect.gen(function* () {
    const reviews = yield* Review;
    const deliveries = yield* ReviewDelivery;
    const checks = yield* ReviewCheck;

    return Effect.fn(function* ({ source, event }) {
      const input = { reviewId: source.id, replyId: event.replyId };
      if (event._tag === "ReviewReplyUnconfirmed")
        return yield* checks.start(event.replyId, input).pipe(Effect.asVoid);
      yield* deliveries.start(event.replyId, input);
      yield* reviews.schedule(ExpireReview.make({ reviewId: source.id }), {
        after: reviewKeptFor,
        commandId: `expire:${source.id}`,
      });
    });
  }),
);
