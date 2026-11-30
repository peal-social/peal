import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { BoostId } from "../Boost/Boost.id.ts";
import { BoostExists, CeilingExceeded, SpendCommitted, SpendingOff } from "../Boost/RequestBoost.command.ts";
import { CurrencyMismatch } from "../CurrencyMismatch.rejection.ts";
import type { Currency } from "../Money.ts";
import { HeldElsewhere } from "./AllowSpending.command.ts";
import { type CeilingState, committedIn } from "./CeilingState.ts";
import type { Month } from "./Month.ts";

/** What a boost asks of its account's ceiling: its amount, in every month its run touches. */
export interface Ask {
  readonly boostId: BoostId;
  readonly workspaceId: WorkspaceId;
  readonly currency: Currency;
  readonly months: ReadonlyArray<Month>;
  readonly committed: number;
}

/**
 * Whether the ceiling takes a boost: the commitment to record, or why not.
 * The whole of what `Booking` decides on the ceiling, apart so that a proof
 * reads it on the ceiling alone (`test/Ceiling.prove.test.ts`): a boost is
 * counted once, only while its workspace holds the account's spending, in
 * its currency, and only where every month it touches stays within the
 * ceiling.
 */
export const admit = (
  s: CeilingState,
  ask: Ask,
): SpendCommitted | BoostExists | SpendingOff | HeldElsewhere | CurrencyMismatch | CeilingExceeded => {
  if (s.commitments.map((each) => each.boostId).includes(ask.boostId)) return new BoostExists({ boostId: ask.boostId });
  const spending = s.spending;
  if (spending._tag === "Off") return new SpendingOff();
  if (spending.workspaceId !== ask.workspaceId) return new HeldElsewhere();
  if (spending.ceiling.currency !== ask.currency) {
    return new CurrencyMismatch({ expected: spending.ceiling.currency, given: ask.currency });
  }
  for (const month of ask.months) {
    const committed = committedIn(s, month, null);
    // Written as a difference, so that an amount the prover only compares is never added.
    if (ask.committed > spending.ceiling.amount - committed) {
      return new CeilingExceeded({ ceiling: spending.ceiling, month, committed, requested: ask.committed });
    }
  }
  return new SpendCommitted({
    boostId: ask.boostId,
    workspaceId: ask.workspaceId,
    months: ask.months,
    committed: ask.committed,
  });
};
