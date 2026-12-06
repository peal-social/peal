import * as Domain from "@alchemy.run/domain";
import { Boost } from "../Boost/Boost.aggregate.ts";
import { standingOf } from "../Boost/BoostState.ts";
import { AdjustCommitment } from "./AdjustCommitment.command.ts";
import { Ceiling } from "./Ceiling.aggregate.ts";
import { adjust } from "./CeilingFold.ts";
import { FollowBoost } from "./FollowBoost.command.ts";

/**
 * Brings an account's ceiling into step with a boost's current state in one
 * decision: reads the boost and its ceiling together so a lagging
 * `Commitments` delivery cannot revert an `"open"` commitment back to
 * `"paused"` after a resume has started.
 */
export class Following extends Domain.Decision(FollowBoost, {
  reads: { boost: Boost, ceiling: Ceiling },
  keyOf: (cmd) => ({ boost: cmd.boostId, ceiling: cmd.networkAccountId }),
  decide: ({ boost, ceiling }, cmd) => {
    const b = boost.state;
    if (b._tag !== "Asked") return [];
    const events = adjust(
      ceiling.state,
      AdjustCommitment.make({
        networkAccountId: cmd.networkAccountId,
        boostId: cmd.boostId,
        committed: b.committed,
        standing: standingOf(b),
      }),
    );
    return events.map((event) => ceiling.record(event));
  },
}) {}
