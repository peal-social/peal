import type { SpendCommitted } from "../Boost/RequestBoost.command.ts";
import type { AdjustCommitment } from "./AdjustCommitment.command.ts";
import type { SpendingAllowed } from "./AllowSpending.command.ts";
import { type CeilingState, commitmentOf, withinCeiling } from "./CeilingState.ts";
import { CommitmentAdjusted } from "./CommitmentAdjusted.event.ts";

// The ceiling's decide, evolve and rules, as functions: `Ceiling` is made of
// them, and so is the aggregate its proof reads the ceiling's arithmetic on
// (`test/Ceiling.ledger.ts`), so both say the same thing.

/** Follow a boost that changed, never raising what it commits nor reopening it. */
export const adjust = (
  s: CeilingState,
  cmd: AdjustCommitment,
): ReadonlyArray<CommitmentAdjusted> => {
  const commitment = commitmentOf(s, cmd.boostId);
  if (commitment === undefined || commitment.standing === "closed") return [];
  const committed = Math.min(commitment.committed, cmd.committed);
  return committed === commitment.committed && cmd.standing === commitment.standing
    ? []
    : [CommitmentAdjusted.make({ boostId: cmd.boostId, committed, standing: cmd.standing })];
};

export const allowed = (s: CeilingState, e: SpendingAllowed): CeilingState => ({
  ...s,
  spending: { _tag: "On" as const, workspaceId: e.workspaceId, ceiling: e.ceiling, by: e.by },
});

export const stopped = (s: CeilingState): CeilingState => ({
  ...s,
  spending: { _tag: "Off" as const },
});

export const committed = (s: CeilingState, e: SpendCommitted): CeilingState => ({
  ...s,
  commitments: [
    ...s.commitments,
    {
      boostId: e.boostId,
      workspaceId: e.workspaceId,
      months: e.months,
      committed: e.committed,
      standing: "open" as const,
    },
  ],
});

export const adjusted = (s: CeilingState, e: CommitmentAdjusted): CeilingState => ({
  ...s,
  commitments: s.commitments.map((each) =>
    each.boostId === e.boostId ? { ...each, committed: e.committed, standing: e.standing } : each,
  ),
});

/** What a boost refused at its last check leaves on the ceiling: nothing committed, closed. */
export const closing = (boostId: CommitmentAdjusted["boostId"]): CommitmentAdjusted =>
  CommitmentAdjusted.make({ boostId, committed: 0, standing: "closed" });

/** A boost is counted once: no two commitments name the same boost. */
export const oneCommitmentPerBoost = (s: CeilingState): boolean =>
  s.commitments.every(
    (each, index) =>
      !s.commitments
        .slice(index + 1)
        .map((other) => other.boostId)
        .includes(each.boostId),
  );

/** A commitment is added only while spending is on, and leaves every month it touches within the ceiling. */
export const nothingIsAddedPastTheCeiling = ({
  before,
  after,
}: {
  readonly before: CeilingState;
  readonly after: CeilingState;
}): boolean => {
  if (after.commitments.length === before.commitments.length) return true;
  const added = after.commitments[after.commitments.length - 1];
  return added !== undefined && withinCeiling(after, added);
};

/** What a boost commits never goes up, and a closed boost never reopens. */
export const commitmentsOnlyGoDown = ({
  before,
  after,
}: {
  readonly before: CeilingState;
  readonly after: CeilingState;
}): boolean =>
  before.commitments.every((was) => {
    const now = commitmentOf(after, was.boostId);
    return (
      now !== undefined &&
      now.committed <= was.committed &&
      (was.standing !== "closed" || now.standing === "closed")
    );
  });
