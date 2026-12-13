import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { networkAccountOf, workspaceOf } from "../AdAccount/AdAccount.id.ts";
import { Boost } from "../Boost/Boost.aggregate.ts";
import type { BoostId } from "../Boost/Boost.id.ts";
import { BoostFailed } from "../Boost/BoostFailed.event.ts";
import { type Asked, callInFlight, type FailureReason } from "../Boost/BoostState.ts";
import { Ceiling } from "../Ceiling/Ceiling.aggregate.ts";
import { closing } from "../Ceiling/CeilingFold.ts";
import { type CeilingState, committedIn, outstanding } from "../Ceiling/CeilingState.ts";
import { CurrentModes } from "../CurrentModes.context.ts";
import { type Modes, spends } from "../Mode.ts";
import { networkOf } from "../Network.ts";
import { CallStarted } from "./CallStarted.event.ts";
import { StartSpending } from "./StartSpending.command.ts";

/**
 * Why the boost may not run after all, if anything says so now. Exported so
 * a proof can name it.
 */
export const refusalOf = (
  boost: Asked,
  ceiling: CeilingState,
  boostId: BoostId,
  modes: Modes,
  now: DateTime.Utc,
): FailureReason | null => {
  if (!DateTime.isLessThan(now, boost.order.endsAt)) return "runOver";
  if (!spends(modes, networkOf(networkAccountOf(boost.order.adAccountId)))) {
    return "spendingUnavailable";
  }
  const spending = ceiling.spending;
  if (spending._tag === "Off" || spending.workspaceId !== workspaceOf(boost.order.adAccountId))
    return "spendingOff";
  if (spending.ceiling.currency !== boost.order.currency) return "currencyMismatch";
  for (const month of boost.order.months) {
    if (committedIn(ceiling, month, boostId) + boost.committed > spending.ceiling.amount)
      return "ceilingExceeded";
  }
  const cap = boost.cap;
  if (cap !== null && cap.spendCap !== null) {
    // Room the network did not say was left is room not counted on.
    const left = cap.amountSpent === null ? 0 : Math.max(0, cap.spendCap - cap.amountSpent);
    if (left - outstanding(ceiling, boostId) < boost.committed) return "accountSpendCap";
  }
  return null;
};

/** Whether anything says now that the boost may not run. */
export const isRefused = (
  boost: Asked,
  ceiling: CeilingState,
  boostId: BoostId,
  modes: Modes,
  now: DateTime.Utc,
): boolean => refusalOf(boost, ceiling, boostId, modes, now) !== null;

/** Why the boost may not run, for one that `isRefused`. */
export const reasonOf = (
  boost: Asked,
  ceiling: CeilingState,
  boostId: BoostId,
  modes: Modes,
  now: DateTime.Utc,
): FailureReason => refusalOf(boost, ceiling, boostId, modes, now) ?? "refused";

/**
 * The last check before the request that spends, decided with the account's
 * ceiling as it is now, in one step with recording that request. It is the
 * old server's check "under the account's spending lock": nothing turns a
 * campaign on unless the boost is still asked, with what it committed, and
 * the ceiling, the owner's decision and the account's cap still allow it.
 */
export class Activation extends Domain.Decision(StartSpending, {
  reads: { boost: Boost, ceiling: Ceiling },
  keyOf: (cmd) => ({ boost: cmd.boostId, ceiling: cmd.networkAccountId }),
  decide: Effect.fn(function* ({ boost, ceiling }, cmd, { now }) {
    const s = boost.state;
    if (
      s._tag !== "Asked" ||
      s.status._tag !== "Requested" ||
      s.stopAsked !== null ||
      callInFlight(s) !== undefined
    ) {
      return [];
    }
    if (s.objects.campaignId === null || s.objects.adSetId === null || s.objects.adId === null)
      return [];
    const modes = yield* CurrentModes;

    if (isRefused(s, ceiling.state, cmd.boostId, modes, now)) {
      return [
        boost.record(
          BoostFailed.make({
            reason: reasonOf(s, ceiling.state, cmd.boostId, modes, now),
            code: null,
          }),
        ),
        ceiling.record(closing(cmd.boostId)),
      ];
    }
    return [boost.record(CallStarted.make({ seq: s.calls.length + 1, step: "activateCampaign" }))];
  }),
  reply: (_, events) => {
    const started = events.find((event) => event._tag === "CallStarted");
    return {
      call:
        started === undefined
          ? { _tag: "Stop" as const }
          : { _tag: "Go" as const, seq: started.seq },
    };
  },
}) {}
