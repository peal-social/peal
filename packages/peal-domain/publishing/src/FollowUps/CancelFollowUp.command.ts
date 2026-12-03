import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { FollowUpId } from "./FollowUp.id.ts";
import { CancelReason } from "./FollowUpState.ts";

/** The follow-up was given up before it went out, and why. */
export class FollowUpCancelled extends Domain.Event("FollowUpCancelled", {
  reason: CancelReason,
}) {}

/** Give up a due follow-up: its rule ended. Sent by `SendFollowUp` for the attempt it runs. */
export class CancelFollowUp extends Domain.Command(
  "CancelFollowUp",
  {
    input: { followUpId: FollowUpId, attempt: Schema.Int, reason: CancelReason },
    events: [FollowUpCancelled],
  },
  { description: "Gives up a due follow-up whose rule ended." },
) {}
