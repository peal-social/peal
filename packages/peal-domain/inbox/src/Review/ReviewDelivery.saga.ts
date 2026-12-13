import * as Domain from "@alchemy.run/domain";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Activity } from "effect/workflow";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { ReplyId } from "../Comment/Reply.id.ts";
import { Outcome } from "../Comment/Reply.ts";
import { Gate } from "../Gate.external.ts";
import { AttemptReviewReply } from "./AttemptReviewReply.command.ts";
import { EndReviewReply } from "./EndReviewReply.command.ts";
import { Review, reviewReplyOf } from "./Review.aggregate.ts";
import { ReviewId } from "./Review.id.ts";

const Called = Schema.Union([
  Schema.TaggedStruct("Called", { outcome: Outcome }),
  Schema.TaggedStruct("Stopped", {}),
]);
type Called = typeof Called.Type;

/**
 * Puts one reply on a review, as the old `SendReviewReplyV1` did. A reply
 * to a review is a state on Google (one a review, a new one replaces it),
 * so a run that finds the call already set out reads the review back
 * (`findReviewReply`) and sends again only when the reply is not there; a
 * review it cannot read leaves the reply in doubt, for `ReviewCheck`.
 * `AttemptReviewReply` is committed before every first call. The payload is
 * ids only.
 */
export class ReviewDelivery extends Domain.Saga(
  "ReviewDelivery",
  { key: ReplyId, input: { reviewId: ReviewId, replyId: ReplyId } },
  { description: "Puts one reply on a review; one whose call may have left is read back first." },
) {}

export const ReviewDeliveryLive = ReviewDelivery.toLayer(
  Effect.gen(function* () {
    const reviews = yield* Review;
    const gate = yield* Gate;

    return Effect.fn(function* ({ reviewId, replyId }) {
      const send = (socialAccountId: SocialAccountId, startedAt: DateTime.Utc) =>
        gate.replyToReview({ socialAccountId, reviewId, replyId, startedAt }).pipe(
          Effect.map((answer): Called => ({
            _tag: "Called",
            outcome:
              answer._tag === "Sent"
                ? { _tag: "Sent", platformReplyId: replyId, permalink: null }
                : answer,
          })),
          Effect.catchTag("ReplyRefused", (refused) =>
            Effect.succeed<Called>({
              _tag: "Called",
              outcome: { _tag: "Failed", reason: refused.reason },
            }),
          ),
          Effect.catchDefect(() =>
            Effect.succeed<Called>({
              _tag: "Called",
              outcome: { _tag: "Unconfirmed", reason: "adapterFailure" },
            }),
          ),
        );

      const called = yield* Activity.make({
        name: "call",
        success: Called,
        execute: Effect.gen(function* () {
          const s = yield* reviews.get(reviewId);
          const reply = reviewReplyOf(s, replyId);
          if (s._tag !== "Known" || reply?.status._tag !== "Pending")
            return { _tag: "Stopped" } as Called;
          const attemptedAt = reply.status.attemptedAt;
          if (attemptedAt !== null) {
            const found = yield* gate
              .findReviewReply({
                socialAccountId: s.socialAccountId,
                reviewId,
                replyId,
                startedAt: attemptedAt,
              })
              .pipe(Effect.catchDefect(() => Effect.succeed({ _tag: "Unknown" as const })));
            if (found._tag === "Shown") {
              return {
                _tag: "Called",
                outcome: { _tag: "Sent", platformReplyId: replyId, permalink: null },
              } as Called;
            }
            if (found._tag === "Unknown") {
              return {
                _tag: "Called",
                outcome: { _tag: "Unconfirmed", reason: "interrupted" },
              } as Called;
            }
            return yield* send(s.socialAccountId, attemptedAt);
          }
          const { reply: attempt } = yield* reviews.send(
            AttemptReviewReply.make({ reviewId, replyId }),
          );

          return attempt.call._tag === "Send"
            ? yield* send(attempt.call.socialAccountId, attempt.call.startedAt)
            : ({ _tag: "Stopped" } as Called);
        }),
      });
      if (called._tag === "Stopped") return;
      yield* Activity.make({
        name: "end",
        execute: reviews.send(EndReviewReply.make({ reviewId, replyId, outcome: called.outcome })),
      });
    });
  }),
);
