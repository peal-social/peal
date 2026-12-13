import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Activity, DurableClock } from "effect/workflow";
import { ReplyId } from "../Comment/Reply.id.ts";
import { Gate } from "../Gate.external.ts";
import { Review, reviewReplyOf } from "./Review.aggregate.ts";
import { ReviewId } from "./Review.id.ts";
import { SettleReviewReply } from "./SettleReviewReply.command.ts";

/** How long a reply to a review stays in doubt before it is read back alone. */
export const checkAfter = Duration.hours(1);

/**
 * Settles a reply to a review left in doubt, as the old `CheckReviewReply`
 * did: an hour on, unless a read of the location settled it first, the
 * review is read back alone (`findReviewReply`, sending nothing) and the
 * reply is settled by what it shows. A review it still cannot read leaves
 * the reply in doubt for the next read of its location: no person settles
 * a review's reply.
 */
export class ReviewCheck extends Domain.Saga(
  "ReviewCheck",
  { key: ReplyId, input: { reviewId: ReviewId, replyId: ReplyId } },
  {
    description:
      "Reads a review back an hour after a reply to it was left in doubt, and settles it.",
  },
) {}

export const ReviewCheckLive = ReviewCheck.toLayer(
  Effect.gen(function* () {
    const reviews = yield* Review;
    const gate = yield* Gate;

    return Effect.fn(function* ({ reviewId, replyId }) {
      yield* DurableClock.sleep({
        name: "wait",
        duration: checkAfter,
        inMemoryThreshold: Duration.zero,
      });
      const found = yield* Activity.make({
        name: "read",
        success: Schema.NullOr(Schema.Struct({ shown: Schema.Boolean, at: Schema.DateTimeUtc })),
        execute: Effect.gen(function* () {
          const s = yield* reviews.get(reviewId);
          const reply = reviewReplyOf(s, replyId);
          if (s._tag !== "Known" || reply?.status._tag !== "Unconfirmed") return null;
          // It reads after its hour's wait, so no earlier than the doubt plus that hour.
          const at = DateTime.addDuration(reply.status.at, checkAfter);
          const answer = yield* gate
            .findReviewReply({
              socialAccountId: s.socialAccountId,
              reviewId,
              replyId,
              startedAt: reply.writtenAt,
            })
            .pipe(Effect.catchDefect(() => Effect.succeed({ _tag: "Unknown" as const })));

          return answer._tag === "Unknown" ? null : { shown: answer._tag === "Shown", at };
        }),
      });
      if (found === null) return;
      yield* Activity.make({
        name: "settle",
        execute: reviews.send(
          SettleReviewReply.make({
            reviewId,
            replyId,
            shown: found.shown,
            readStartedAt: found.at,
          }),
        ),
      });
    });
  }),
);
