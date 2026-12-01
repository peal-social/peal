import * as Domain from "@alchemy.run/domain";
import { ContractRequestId } from "./ContractRequest.id.ts";

/**
 * How long a form's request no contract was ever found for keeps what its
 * sender wrote: 5 years from its receipt, the period in which a claim about
 * it can be brought (the data-processing registry's `contracts`, which the
 * privacy policy's table shows; the server's tests check the two agree).
 */
export const unmatchedRetentionYears = 5;

/** What the form's sender wrote is forgotten: its key is shredded, and nothing sealed under it opens again. */
export class SenderForgotten extends Domain.Event("SenderForgotten", {}) {}

/**
 * Forget what a form's sender wrote, at the end of its retention: a
 * request never tied to a contract, `unmatchedRetentionYears` after it
 * came. One tied to a contract is kept with that contract, and this
 * records nothing. Scheduled when the request comes; never refused.
 */
export class ForgetSender extends Domain.Command(
  "ForgetSender",
  {
    input: { requestId: ContractRequestId },
    events: [SenderForgotten],
  },
  { description: "Forgets what a form's sender wrote once its retention is over. Never refused." },
) {}
