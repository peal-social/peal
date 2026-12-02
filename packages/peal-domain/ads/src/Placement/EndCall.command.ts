import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { BoostId } from "../Boost/Boost.id.ts";
import { BoostCompleted } from "../Boost/CompleteBoost.command.ts";
import { BoostFailed } from "../Boost/BoostFailed.event.ts";
import { Outcome } from "../Boost/BoostState.ts";
import { BoostStopped, StopNotConfirmed } from "../Boost/StopBoost.command.ts";
import { BoostPaused, PauseNotConfirmed } from "../Boost/PauseBoost.command.ts";
import { BoostResumed, ResumeNotConfirmed } from "../Boost/ResumeBoost.command.ts";

/** How call `seq` ended. */
export class CallEnded extends Domain.Event("CallEnded", { seq: Schema.Int, outcome: Outcome }) {}

/** The network confirmed the boost's campaign runs: it spends from now. */
export class BoostStarted extends Domain.Event("BoostStarted", {}) {}

/**
 * Peal told the network to run the boost, or to hold it, and cannot tell
 * whether it does. It may be spending: it stays counted, its owners are
 * told, and Peal never touches it again; a person settles it.
 */
export class BoostUnconfirmed extends Domain.Event("BoostUnconfirmed", {}) {}

/**
 * What the placement does next: send the next request, try the whole
 * attempt again after its wait, or stop, the boost being settled.
 */
export const Next = Schema.Literals(["Continue", "Retry", "Stop"]);
export type Next = typeof Next.Type;

/**
 * Record how a call ended, which decides what it means for the boost: an
 * object made or found is kept; the campaign confirmed running starts the
 * boost; an unknown answer on the request that spends leaves it
 * unconfirmed, never retried; a refusal for now is tried again; any other
 * refusal fails it; a member's stop is confirmed, or not, and a boost still
 * being placed whose stop is not confirmed is unconfirmed, as nothing places
 * it any more. A boost that starts, or may run, once its end passed (the
 * call was out when `CompleteBoost` came) completes at once. It reports a
 * fact, so it never rejects; a call already ended records nothing.
 */
export class EndCall extends Domain.Command(
  "EndCall",
  {
    input: { boostId: BoostId, seq: Schema.Int, outcome: Outcome },
    events: [
      CallEnded,
      BoostStarted,
      BoostUnconfirmed,
      BoostFailed,
      BoostStopped,
      StopNotConfirmed,
      BoostPaused,
      PauseNotConfirmed,
      BoostResumed,
      ResumeNotConfirmed,
      BoostCompleted,
    ],
    reply: { next: Next },
  },
  { description: "Records how a request to the network ended, and what follows for the boost." },
) {}
