import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { networkAccountOf } from "../AdAccount/AdAccount.id.ts";
import { Boost } from "../Boost/Boost.aggregate.ts";
import { BoostFailed } from "../Boost/BoostFailed.event.ts";
import { standingOf } from "../Boost/BoostState.ts";
import { BoostCompleted } from "../Boost/CompleteBoost.command.ts";
import { BoostPaused } from "../Boost/PauseBoost.command.ts";
import { BoostResumed } from "../Boost/ResumeBoost.command.ts";
import { BoostStopped } from "../Boost/StopBoost.command.ts";
import { BoostStarted, BoostUnconfirmed } from "../Placement/EndCall.command.ts";
import { AdjustCommitment } from "./AdjustCommitment.command.ts";
import { Ceiling } from "./Ceiling.aggregate.ts";

/**
 * Whenever a boost changes where it stands, its account's ceiling follows:
 * what it commits now, and whether it may still spend. Until this runs the
 * ceiling counts the boost as it was, which is never less.
 */
export class Commitments extends Domain.Policy(
  "Commitments",
  {
    from: Boost,
    on: [
      BoostStarted,
      BoostUnconfirmed,
      BoostFailed,
      BoostCompleted,
      BoostStopped,
      BoostPaused,
      BoostResumed,
    ],
  },
  { description: "Keeps each ad account's ceiling in step with its boosts." },
) {}

export const CommitmentsLive = Commitments.toLayer(
  Effect.gen(function* () {
    const boosts = yield* Boost;
    const ceilings = yield* Ceiling;
    return Effect.fn(function* ({ source }) {
      const boost = yield* boosts.get(source);
      if (boost._tag !== "Asked") return;
      yield* ceilings.send(
        AdjustCommitment.make({
          networkAccountId: networkAccountOf(boost.order.adAccountId),
          boostId: source.id,
          committed: boost.committed,
          standing: standingOf(boost.status),
        }),
      );
    });
  }),
);
