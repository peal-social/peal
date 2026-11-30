import * as Domain from "@alchemy.run/domain";
import { BoostId } from "../Boost/Boost.id.ts";
import { Amount } from "../Money.ts";
import { Standing } from "./CeilingState.ts";

/**
 * What a boost commits changed: it ran, paused, stopped, completed or
 * failed. `committed` only ever goes down (a failed boost commits nothing,
 * a stopped one what it can have spent); `standing` follows the boost.
 */
export class CommitmentAdjusted extends Domain.Event("CommitmentAdjusted", {
  boostId: BoostId,
  committed: Amount,
  standing: Standing,
}) {}
