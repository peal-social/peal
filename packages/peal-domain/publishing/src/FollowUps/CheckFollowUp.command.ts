import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { FollowUpId } from "./FollowUp.id.ts";
import { Hold } from "./FollowUpState.ts";

/**
 * The follow-up fell due, for the `attempt`-th time, on the UTC `day` its
 * call counts against: `SendFollowUp` runs for it.
 */
export class FollowUpDue extends Domain.Event("FollowUpDue", {
  attempt: Schema.Int,
  day: Schema.String,
}) {}

/** The follow-up's window passed before it went out, and why: what held it last. */
export class FollowUpExpired extends Domain.Event("FollowUpExpired", { reason: Hold }) {}

/**
 * The follow-up's deadline: it falls due, or expires past its window.
 * Armed by `FollowUpTiming` for the attempt it is at, so a deadline armed
 * for an earlier one does nothing.
 */
export class CheckFollowUp extends Domain.Command(
  "CheckFollowUp",
  {
    input: { followUpId: FollowUpId, attempt: Schema.Int },
    events: [FollowUpDue, FollowUpExpired],
  },
  { description: "A follow-up's deadline: it falls due, or expires once its window passed." },
) {}
