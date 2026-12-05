import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { AdAccount } from "../AdAccount/AdAccount.aggregate.ts";
import { networkAccountOf, workspaceOf } from "../AdAccount/AdAccount.id.ts";
import { AdAccountNotFound } from "../AdAccount/AdAccountNotFound.rejection.ts";
import { CurrentAllowance } from "../Boost/CurrentAllowance.context.ts";
import { LimitReached } from "../Boost/LimitReached.rejection.ts";
import { committedOf, isValid, monthsOf, violationsOf } from "../Boost/Plan.ts";
import { AccountUnusable, InvalidBoost } from "../Boost/RequestBoost.command.ts";
import { CurrencyMismatch } from "../CurrencyMismatch.rejection.ts";
import { CurrentModes } from "../CurrentModes.context.ts";
import { spends } from "../Mode.ts";
import { networkOf, traits } from "../Network.ts";
import { spendAds } from "../Permissions.ts";
import { SpendingUnavailable } from "../SpendingUnavailable.rejection.ts";
import { admit } from "./Admission.ts";
import { Ceiling } from "./Ceiling.aggregate.ts";
import { withinCeiling } from "./CeilingState.ts";
import { ReserveSpend } from "./ReserveSpend.command.ts";

/**
 * Atomic spending reservation for standalone ads, budgeted campaigns/ad sets,
 * messaging/call ads, and confirmed staged changes. Reads the workspace's
 * ad account and the network account's ceiling together so concurrent
 * reservations serialize on the ceiling and can never exceed it.
 */
export class SpendingReservation extends Domain.Decision(ReserveSpend, {
  reads: { account: AdAccount, ceiling: Ceiling },
  keyOf: (cmd) => ({
    account: cmd.adAccountId,
    ceiling: networkAccountOf(cmd.adAccountId),
  }),
  decide: Effect.fn(function* ({ account, ceiling }, cmd, { now }) {
    const workspaceId = workspaceOf(cmd.adAccountId);
    const actor = yield* memberWith(spendAds, workspaceId);
    // Staff acting as a member only read.
    if (actor.via?._tag === "Session" && actor.via.impersonatedBy !== undefined) {
      return yield* MissingPermission.make({ permission: spendAds });
    }
    const a = account.state;
    if (a._tag !== "Connected") {
      return yield* AdAccountNotFound.make({ adAccountId: cmd.adAccountId });
    }
    const network = networkOf(ceiling.id);
    if (!traits[network].spends || !spends(yield* CurrentModes, network)) {
      return yield* SpendingUnavailable.make({ network });
    }
    if (a.status !== "active") {
      return yield* AccountUnusable.make({ status: a.status });
    }
    if (cmd.currency !== a.currency) {
      return yield* CurrencyMismatch.make({ expected: a.currency, given: cmd.currency });
    }
    const { paused } = yield* CurrentAllowance;
    if (paused !== null) {
      return yield* LimitReached.make(paused);
    }
    if (!isValid(cmd, a.timeZone, now)) {
      return yield* InvalidBoost.make({ violations: violationsOf(cmd, a.timeZone, now) });
    }
    const months = monthsOf(cmd, a.timeZone, now);
    const amount = committedOf(cmd, a.timeZone, now);
    const admitted = admit(ceiling.state, {
      boostId: cmd.commitmentId,
      workspaceId,
      currency: cmd.currency,
      months,
      committed: amount,
    });
    if (admitted._tag !== "SpendCommitted") return yield* admitted;
    return [ceiling.record(admitted)];
  }),
  reply: (_, events) => {
    const committed = events.find((event) => event._tag === "SpendCommitted");
    return {
      committed: committed?.committed ?? 0,
      months: committed?.months ?? [],
    };
  },
  transitions: {
    /** A standalone reservation is counted only within its account's ceiling, in every month its run touches. */
    NeverPastTheCeiling: ({ after, before }) => {
      if (after.ceiling.commitments.length === before.ceiling.commitments.length) return true;
      const added = after.ceiling.commitments[after.ceiling.commitments.length - 1];
      return added !== undefined && withinCeiling(after.ceiling, added);
    },
  },
}) {}
