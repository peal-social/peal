import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { BoostId } from "../Boost/Boost.id.ts";
import { CallStarted, Go } from "./CallStarted.event.ts";

/** The steps that spend nothing: making objects paused, turning on what sits under a paused campaign, pausing. */
export const QuietStep = Schema.Literals([
  "createCampaign",
  "createAdSet",
  "createAd",
  "activateAd",
  "activateAdSet",
  "pause",
]);
export type QuietStep = typeof QuietStep.Type;

/** Which saga is recording the call, so one saga never claims another's start condition. */
export const CallPurpose = Schema.Literals(["place", "pause", "stop"]);
export type CallPurpose = typeof CallPurpose.Type;

/**
 * Record a request that spends nothing before it leaves. Sent by the
 * placement just before it calls the network. Never refused: a boost no
 * longer being placed, or one with a call already under way, answers
 * `Stop`. The step that spends is `StartSpending`, decided with the ceiling.
 */
export class StartCall extends Domain.Command(
  "StartCall",
  {
    input: {
      boostId: BoostId,
      step: QuietStep,
      purpose: Schema.optionalKey(CallPurpose),
    },
    events: [CallStarted],
    reply: { call: Go },
  },
  { description: "Records a request to the network that spends nothing, before it leaves." },
) {}
