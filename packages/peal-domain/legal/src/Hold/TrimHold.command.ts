import * as Domain from "@alchemy.run/domain";
import { UserId } from "peal-domain-shared/User.id";

/** The hold's first year is over: its sign-in identifiers and payment references no longer open. */
export class HoldTrimmed extends Domain.Event("HoldTrimmed", {}) {}

/**
 * The first deadline of a hold, a year after the account closed. Never
 * refused, so it can be scheduled; it records nothing for a hold already
 * trimmed or gone.
 */
export class TrimHold extends Domain.Command(
  "TrimHold",
  { input: { userId: UserId }, events: [HoldTrimmed] },
  {
    description:
      "Ends the year a closed account's sign-in identifiers and payment references are kept.",
  },
) {}
