import * as Domain from "@alchemy.run/domain";
import { SpendCommitted } from "../Boost/RequestBoost.command.ts";
import { NetworkAccountId } from "../Network.ts";
import { AdjustCommitment } from "./AdjustCommitment.command.ts";
import { SpendingAllowed } from "./AllowSpending.command.ts";
import {
  adjust,
  adjusted,
  allowed,
  commitmentsOnlyGoDown,
  committed,
  nothingIsAddedPastTheCeiling,
  oneCommitmentPerBoost,
  stopped,
} from "./CeilingFold.ts";
import { CeilingState } from "./CeilingState.ts";
import { SpendingStopped } from "./SpendingStopped.event.ts";

/**
 * What one ad account may spend through Peal, and everything committed
 * against it, keyed by the account at its network: the ceiling and the
 * commitments are one instance, so a boost is decided with the ceiling it
 * is counted against (`Booking`), and a disconnection, a reconnection or a
 * second workspace connecting the account resets nothing.
 */
export class Ceiling extends Domain.Aggregate(
  "Ceiling",
  {
    id: NetworkAccountId,
    state: CeilingState,
    initial: { spending: { _tag: "Off" }, commitments: [] },
    commands: [AdjustCommitment],
    events: [SpendingAllowed, SpendingStopped, SpendCommitted],
    keyOf: (cmd) => cmd.networkAccountId,
    decide: {
      AdjustCommitment: adjust,
    },
    evolve: {
      SpendingAllowed: allowed,
      SpendingStopped: stopped,
      SpendCommitted: committed,
      CommitmentAdjusted: adjusted,
    },
    invariants: {
      /** A boost is counted once: no two commitments name the same boost. */
      OneCommitmentPerBoost: oneCommitmentPerBoost,
    },
    transitions: {
      /** A commitment is added only while spending is on, and leaves every month it touches within the ceiling. */
      NothingIsAddedPastTheCeiling: nothingIsAddedPastTheCeiling,
      /** What a boost commits never goes up, and a closed boost never reopens. */
      CommitmentsOnlyGoDown: commitmentsOnlyGoDown,
    },
  },
  {
    description:
      "An ad account's monthly ceiling at its network, and what each boost commits against it.",
  },
) {}
