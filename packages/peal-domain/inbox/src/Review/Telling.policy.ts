import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Announcements } from "../Announcements.ts";
import { ReviewReplySent } from "./EndReviewReply.command.ts";
import { Review } from "./Review.aggregate.ts";

/** Whenever a reply to a review goes out, tell the workspace's endpoints, keyed by the event. */
export class ReviewTelling extends Domain.Policy(
  "ReviewTelling",
  { from: Review, on: [ReviewReplySent] },
  { description: "Tells the workspace's endpoints that a reply to a review went out." },
) {}

export const ReviewTellingLive = ReviewTelling.toLayer(
  Effect.gen(function* () {
    const reviews = yield* Review;
    const announcements = yield* Announcements;

    return Effect.fn(function* ({ source, event, envelope }) {
      const review = yield* reviews.get(source);
      if (review._tag !== "Known") return;
      yield* announcements.announce({
        _tag: "ReviewReplied",
        eventId: `${envelope.stream}:${envelope.seq}`,
        workspaceId: review.workspaceId,
        occurredAt: envelope.at,
        socialAccountId: review.socialAccountId,
        reviewId: source.id,
        replyId: event.replyId,
      });
    });
  }),
);
