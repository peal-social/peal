import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Gate } from "../Gate.external.ts";
import { EndWithdrawal, type WithdrawalOutcome } from "./EndWithdrawal.command.ts";
import { Review } from "./Review.aggregate.ts";
import { ReviewStore } from "./ReviewStore.ts";
import { WithdrawalRequested } from "./WithdrawReviewReply.command.ts";

/**
 * Whenever a member asks to take the location's reply off a review, ask
 * Google through the location's gate, clear the reply the reviews' store
 * shows once Google did, and record the answer. Deleting a reply twice
 * changes nothing more on Google, so a policy that runs twice is harmless.
 */
export class Withdrawal extends Domain.Policy(
  "Withdrawal",
  { from: Review, on: [WithdrawalRequested] },
  { description: "Takes the location's reply off a review on Google, and records the answer." },
) {}

export const WithdrawalLive = Withdrawal.toLayer(
  Effect.gen(function* () {
    const reviews = yield* Review;
    const gate = yield* Gate;
    const store = yield* ReviewStore;
    return Effect.fn(function* ({ source, event }) {
      const outcome = yield* gate.withdrawReviewReply({ socialAccountId: event.socialAccountId, reviewId: source.id }).pipe(
        Effect.as<WithdrawalOutcome>({ _tag: "Done" }),
        Effect.catchTag("ReplyRefused", (refused) => Effect.succeed<WithdrawalOutcome>({ _tag: "Failed", reason: refused.reason })),
        Effect.catchDefect(() => Effect.succeed<WithdrawalOutcome>({ _tag: "Failed", reason: "platformUnavailable" })),
      );
      if (outcome._tag === "Done") yield* store.withdrawn(source.id);
      yield* reviews.send(new EndWithdrawal({ reviewId: source.id, outcome }));
    });
  }),
);
