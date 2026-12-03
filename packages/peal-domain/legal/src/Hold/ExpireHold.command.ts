import * as Domain from "@alchemy.run/domain";
import { UserId } from "peal-domain-shared/User.id";

/** The hold's five years are over: it is removed next, whole. */
export class HoldExpired extends Domain.Event("HoldExpired", {}) {}

/**
 * The last deadline of a hold, five years after the account closed. Never
 * refused, so it can be scheduled; it records nothing for a hold already
 * expired or gone.
 */
export class ExpireHold extends Domain.Command(
  "ExpireHold",
  { input: { userId: UserId }, events: [HoldExpired] },
  {
    description: "Ends the five years a closed account's identity is kept, so the hold is removed.",
  },
) {}
