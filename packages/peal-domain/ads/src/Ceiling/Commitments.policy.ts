import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { networkAccountOf } from "../AdAccount/AdAccount.id.ts";
import { Boost } from "../Boost/Boost.aggregate.ts";
import { BoostFailed } from "../Boost/BoostFailed.event.ts";
import { BoostCompleted } from "../Boost/CompleteBoost.command.ts";
import { BoostPaused } from "../Boost/PauseBoost.command.ts";
import { BoostResumed, ResumeNotConfirmed } from "../Boost/ResumeBoost.command.ts";
import { BoostStopped } from "../Boost/StopBoost.command.ts";
import { BoostStarted, BoostUnconfirmed } from "../Placement/EndCall.command.ts";
import { FollowBoost } from "./FollowBoost.command.ts";
import { Following } from "./Following.decision.ts";

/**
 * Whenever a boost changes where it stands, its account's ceiling follows:
 * what it commits now, and whether it may still spend. The update decides
 * over the boost and its ceiling together (`Following`), so a delayed run
 * never reverts a resuming or active boost back to `paused`.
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
      ResumeNotConfirmed,
    ],
  },
  { description: "Keeps each ad account's ceiling in step with its boosts." },
) {}

export const CommitmentsLive = Commitments.toLayer(
  Effect.gen(function* () {
    const boosts = yield* Boost;
    const following = yield* Following;

    return Effect.fn(function* ({ source }) {
      const boost = yield* boosts.get(source);
      if (boost._tag !== "Asked") return;
      yield* following.send(
        FollowBoost.make({
          networkAccountId: networkAccountOf(boost.order.adAccountId),
          boostId: source.id,
        }),
      );
    });
  }),
);
