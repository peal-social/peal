import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Outcome } from "../Post/Target.ts";
import { FollowUpId } from "./FollowUp.id.ts";
import { AfterCall } from "./FollowUpState.ts";

/**
 * A follow-up's call ended, and how; `after` is what follows, decided here
 * so a run that comes back to it reads the same: sent, failed, unconfirmed
 * (never sent again), or put off by the platform.
 */
export class FollowUpCallEnded extends Domain.Event("FollowUpCallEnded", {
  attempt: Schema.Int,
  outcome: Outcome,
  after: AfterCall,
}) {}

/** Record how a follow-up's call ended. Sent by `SendFollowUp`; a call already ended records nothing. */
export class EndFollowUpCall extends Domain.Command(
  "EndFollowUpCall",
  {
    input: { followUpId: FollowUpId, attempt: Schema.Int, outcome: Outcome },
    events: [FollowUpCallEnded],
  },
  { description: "Records how a follow-up's call ended, and what follows." },
) {}
