import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { FailureReason } from "../Comment/Reply.ts";
import { ReviewId } from "./Review.id.ts";

/** Google took the location's reply off the review. */
export class ReplyWithdrawn extends Domain.Event("ReplyWithdrawn", {}) {}

/** Google refused, or could not be reached: the reply is still there. */
export class WithdrawalFailed extends Domain.Event("WithdrawalFailed", { reason: FailureReason }) {}

/** How asking Google ended. */
export const WithdrawalOutcome = Schema.Union([
  Schema.TaggedStruct("Done", {}),
  Schema.TaggedStruct("Failed", { reason: FailureReason }),
]);
export type WithdrawalOutcome = typeof WithdrawalOutcome.Type;

/** `Withdrawal` tells how Google answered. An answer when no withdrawal is on its way records nothing. */
export class EndWithdrawal extends Domain.Command(
  "EndWithdrawal",
  {
    input: { reviewId: ReviewId, outcome: WithdrawalOutcome },
    events: [ReplyWithdrawn, WithdrawalFailed],
  },
  {
    description: "Records how Google answered a request to take the location's reply off a review.",
  },
) {}
