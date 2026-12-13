import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { DropReview } from "./DropReview.rewrite.ts";
import { ReplyWithdrawn, WithdrawalFailed } from "./EndWithdrawal.command.ts";
import { ExpireReview, ReviewExpired, reviewKeptFor } from "./ExpireReview.command.ts";
import { Review } from "./Review.aggregate.ts";

/**
 * Whenever a review's keeping ends, remove its history; the rewrite id names
 * the expiry event, so each expiry removes it once. Whenever a withdrawal
 * finishes, re-arm expiry 29 days out so a review skipped during a pending
 * withdrawal still expires once it settles.
 */
export class ReviewRetention extends Domain.Policy(
  "ReviewRetention",
  { from: Review, on: [ReviewExpired, ReplyWithdrawn, WithdrawalFailed] },
  {
    description:
      "Removes what the workspace did about a review once its keeping ends, and re-arms expiry when a withdrawal finishes.",
  },
) {}

export const ReviewRetentionLive = ReviewRetention.toLayer(
  Effect.gen(function* () {
    const reviews = yield* Review;

    return Effect.fn(function* ({ source, event, envelope }) {
      if (event._tag === "ReviewExpired") {
        yield* reviews
          .rewrite(source, DropReview.make(), { rewriteId: `drop:${source.id}:${envelope.seq}` })
          .pipe(Effect.orDie);
        return;
      }
      yield* reviews.schedule(ExpireReview.make({ reviewId: source.id }), {
        at: DateTime.addDuration(envelope.at, reviewKeptFor),
        commandId: `expire:${source.id}`,
      });
    });
  }),
);
