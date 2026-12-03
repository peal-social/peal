import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { DropReview } from "./DropReview.rewrite.ts";
import { ReviewExpired } from "./ExpireReview.command.ts";
import { Review } from "./Review.aggregate.ts";

/** Whenever a review's keeping ends, remove its history; the rewrite id names it, so it is removed once. */
export class ReviewRetention extends Domain.Policy(
  "ReviewRetention",
  { from: Review, on: [ReviewExpired] },
  { description: "Removes what the workspace did about a review once its keeping ends." },
) {}

export const ReviewRetentionLive = ReviewRetention.toLayer(
  Effect.gen(function* () {
    const reviews = yield* Review;
    return Effect.fn(function* ({ source }) {
      yield* reviews
        .rewrite(source, DropReview.make(), { rewriteId: `drop:${source.id}` })
        .pipe(Effect.orDie);
    });
  }),
);
