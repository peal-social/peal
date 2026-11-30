import * as Domain from "@alchemy.run/domain";
import { SpendCommitted } from "../Boost/RequestBoost.command.ts";
import { NetworkAccountId } from "../Network.ts";
import { AdjustCommitment } from "./AdjustCommitment.command.ts";
import { SpendingAllowed } from "./AllowSpending.command.ts";
import { CeilingState, commitmentOf, withinCeiling } from "./CeilingState.ts";
import { CommitmentAdjusted } from "./CommitmentAdjusted.event.ts";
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
      AdjustCommitment: (s, cmd) => {
        const commitment = commitmentOf(s, cmd.boostId);
        if (commitment === undefined || commitment.standing === "closed") return [];
        const committed = Math.min(commitment.committed, cmd.committed);
        return committed === commitment.committed && cmd.standing === commitment.standing
          ? []
          : [new CommitmentAdjusted({ boostId: cmd.boostId, committed, standing: cmd.standing })];
      },
    },
    evolve: {
      SpendingAllowed: (s, e) => ({
        ...s,
        spending: { _tag: "On" as const, workspaceId: e.workspaceId, ceiling: e.ceiling, by: e.by },
      }),
      SpendingStopped: (s) => ({ ...s, spending: { _tag: "Off" as const } }),
      SpendCommitted: (s, e) => ({
        ...s,
        commitments: [
          ...s.commitments,
          { boostId: e.boostId, workspaceId: e.workspaceId, months: e.months, committed: e.committed, standing: "open" as const },
        ],
      }),
      CommitmentAdjusted: (s, e) => ({
        ...s,
        commitments: s.commitments.map((each) =>
          each.boostId === e.boostId ? { ...each, committed: e.committed, standing: e.standing } : each,
        ),
      }),
    },
    transitions: {
      /** A commitment is added only while spending is on, and leaves every month it touches within the ceiling. */
      NothingIsAddedPastTheCeiling: ({ before, after }) => {
        if (after.commitments.length === before.commitments.length) return true;
        const added = after.commitments[after.commitments.length - 1];
        return added !== undefined && withinCeiling(after, added);
      },
      /** What a boost commits never goes up, and a closed boost never reopens. */
      CommitmentsOnlyGoDown: ({ before, after }) =>
        before.commitments.every((was) => {
          const now = commitmentOf(after, was.boostId);
          return now !== undefined && now.committed <= was.committed && (was.standing !== "closed" || now.standing === "closed");
        }),
    },
  },
  { description: "An ad account's monthly ceiling at its network, and what each boost commits against it." },
) {}
