import * as Domain from "@alchemy.run/domain";
import { BoostId } from "../Boost/Boost.id.ts";
import { Amount } from "../Money.ts";
import { NetworkAccountId } from "../Network.ts";
import { Standing } from "./CeilingState.ts";
import { CommitmentAdjusted } from "./CommitmentAdjusted.event.ts";

/**
 * Follow a boost that changed: what it commits now, and its standing.
 * `Commitments` sends it after the boost's event. It reports a fact, so it
 * never rejects; it never raises what a boost commits nor reopens a closed
 * one, and records nothing when nothing changes. Until it arrives the
 * ceiling counts the boost as it was, which only ever counts more.
 */
export class AdjustCommitment extends Domain.Command(
  "AdjustCommitment",
  {
    input: {
      networkAccountId: NetworkAccountId,
      boostId: BoostId,
      committed: Amount,
      standing: Standing,
    },
    events: [CommitmentAdjusted],
  },
  { description: "Follows a boost's new commitment and standing on its account's ceiling." },
) {}
