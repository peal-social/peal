import * as Domain from "@alchemy.run/domain";
import { BoostId } from "../Boost/Boost.id.ts";
import { NetworkAccountId } from "../Network.ts";
import { CommitmentAdjusted } from "./CommitmentAdjusted.event.ts";

/**
 * Align a network account's ceiling with a boost's current state in one step
 * (`Following`), so a delayed policy delivery never reverts an open or
 * resuming boost's commitment back to `paused`.
 */
export class FollowBoost extends Domain.Command(
  "FollowBoost",
  {
    input: {
      networkAccountId: NetworkAccountId,
      boostId: BoostId,
    },
    events: [CommitmentAdjusted],
  },
  {
    description:
      "Brings an ad account's ceiling into step with a boost's current commitment and standing.",
  },
) {}
