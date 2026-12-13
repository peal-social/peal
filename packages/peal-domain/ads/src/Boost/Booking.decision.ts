import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { AdAccount } from "../AdAccount/AdAccount.aggregate.ts";
import { networkAccountOf, workspaceOf } from "../AdAccount/AdAccount.id.ts";
import { AdAccountNotFound } from "../AdAccount/AdAccountNotFound.rejection.ts";
import { admit } from "../Ceiling/Admission.ts";
import { Ceiling } from "../Ceiling/Ceiling.aggregate.ts";
import { withinCeiling } from "../Ceiling/CeilingState.ts";
import { CurrencyMismatch } from "../CurrencyMismatch.rejection.ts";
import { CurrentModes } from "../CurrentModes.context.ts";
import { spends } from "../Mode.ts";
import { networkOf, traits } from "../Network.ts";
import { spendAds } from "../Permissions.ts";
import { single } from "../Single.ts";
import { SpendingUnavailable } from "../SpendingUnavailable.rejection.ts";
import { Boost } from "./Boost.aggregate.ts";
import type { Order } from "./BoostState.ts";
import { CurrentAllowance } from "./CurrentAllowance.context.ts";
import { LimitReached } from "./LimitReached.rejection.ts";
import { committedOf, isValid, monthsOf, startOf, violationsOf } from "./Plan.ts";
import {
  AccountUnusable,
  BoostExists,
  BoostRequested,
  InvalidBoost,
  RequestBoost,
} from "./RequestBoost.command.ts";

const subjectOf = (actor: { readonly userId: string; readonly via?: { readonly _tag: string } }) =>
  actor.via?._tag === "ApiKey" ? `key:${actor.userId}` : `user:${actor.userId}`;

// The same ask, field by field, as what was recorded: an id answers one boost.
const sameAsk = (order: Order, cmd: RequestBoost) =>
  order.adAccountId === cmd.adAccountId &&
  order.postId === cmd.postId &&
  order.targetId === cmd.targetId &&
  order.budget._tag === cmd.budget._tag &&
  order.budget.amount === cmd.budget.amount &&
  order.currency === cmd.currency &&
  order.endsAt.epochMilliseconds === cmd.endsAt.epochMilliseconds;

/**
 * Asking for a boost, decided at once with its account and the network
 * account's ceiling. The boost is recorded and its commitment added to the
 * ceiling together, or neither: the ceiling's instance takes one decision
 * at a time, so two boosts asked together are counted one after the other
 * and never both pass a ceiling only one of them fits. The old server held
 * a lock per ad account for the same rule.
 */
export class Booking extends Domain.Decision(RequestBoost, {
  reads: { boost: Boost, account: AdAccount, ceiling: Ceiling },
  keyOf: (cmd) => ({
    boost: cmd.boostId,
    account: cmd.adAccountId,
    ceiling: networkAccountOf(cmd.adAccountId),
  }),
  decide: Effect.fn(function* ({ boost, account, ceiling }, cmd, { now }) {
    const workspaceId = workspaceOf(cmd.adAccountId);
    const actor = yield* memberWith(spendAds, workspaceId);
    // Staff acting as a member only read.
    if (actor.via?._tag === "Session" && actor.via.impersonatedBy !== undefined) {
      return yield* MissingPermission.make({ permission: spendAds });
    }
    if (boost.state._tag === "Asked") {
      if (sameAsk(boost.state.order, cmd)) return [];
      return yield* BoostExists.make({ boostId: cmd.boostId });
    }
    const a = account.state;
    if (a._tag !== "Connected")
      return yield* AdAccountNotFound.make({ adAccountId: cmd.adAccountId });
    const network = networkOf(ceiling.id);
    if (!traits[network].spends) {
      return yield* SpendingUnavailable.make({ network });
    }
    const modes = yield* CurrentModes;
    if (!spends(modes, network)) {
      return yield* SpendingUnavailable.make({ network });
    }
    if (a.status !== "active") return yield* AccountUnusable.make({ status: a.status });
    if (cmd.currency !== a.currency)
      return yield* CurrencyMismatch.make({ expected: a.currency, given: cmd.currency });
    // Billing would count no more of the workspace's ads this month: nothing is reserved.
    const { paused } = yield* CurrentAllowance;
    if (paused !== null) return yield* LimitReached.make(paused);
    if (!isValid(cmd, a.timeZone, now))
      return yield* InvalidBoost.make({ violations: violationsOf(cmd, a.timeZone, now) });
    const months = monthsOf(cmd, a.timeZone, now);
    const amount = committedOf(cmd, a.timeZone, now);
    const startsAt = startOf(cmd, now);
    const admitted = admit(ceiling.state, {
      boostId: cmd.boostId,
      workspaceId,
      currency: cmd.currency,
      months,
      committed: amount,
    });
    if (admitted._tag !== "SpendCommitted") return yield* admitted;

    const order: Order = {
      workspaceId,
      adAccountId: cmd.adAccountId,
      postId: cmd.postId,
      targetId: cmd.targetId,
      budget: cmd.budget,
      currency: cmd.currency,
      startsAt,
      endsAt: cmd.endsAt,
      months,
      targeting: cmd.targeting,
      beneficiary: cmd.beneficiary,
      payer: cmd.payer,
      requestedBy: subjectOf(actor),
      timeZone: a.timeZone,
    };
    return [
      boost.record(BoostRequested.make({ order, committed: amount })),
      ceiling.record(admitted),
    ];
  }),
  reply: (states) => {
    const boost = single(states.boost);
    return boost._tag === "Asked"
      ? { committed: boost.committed, months: boost.order.months, status: boost.status._tag }
      : { committed: 0, months: [], status: "Requested" as const };
  },
  transitions: {
    /** A boost is counted only within its account's ceiling, in every month its run touches. */
    NeverPastTheCeiling: ({ after, before }) => {
      if (after.ceiling.commitments.length === before.ceiling.commitments.length) return true;
      const added = after.ceiling.commitments[after.ceiling.commitments.length - 1];
      return added !== undefined && withinCeiling(after.ceiling, added);
    },
  },
}) {}
