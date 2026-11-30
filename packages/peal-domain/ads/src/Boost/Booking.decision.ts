import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { AdAccount } from "../AdAccount/AdAccount.aggregate.ts";
import { networkAccountOf, workspaceOf } from "../AdAccount/AdAccount.id.ts";
import { AdAccountNotFound } from "../AdAccount/AdAccountNotFound.rejection.ts";
import { HeldElsewhere } from "../Ceiling/AllowSpending.command.ts";
import { Ceiling } from "../Ceiling/Ceiling.aggregate.ts";
import { committedIn, withinCeiling } from "../Ceiling/CeilingState.ts";
import { CurrencyMismatch } from "../CurrencyMismatch.rejection.ts";
import { CurrentModes } from "../CurrentModes.context.ts";
import { spends } from "../Mode.ts";
import { networkOf, traits } from "../Network.ts";
import { spendAds } from "../Permissions.ts";
import { SpendingUnavailable } from "../SpendingUnavailable.rejection.ts";
import { single } from "../Single.ts";
import { Boost } from "./Boost.aggregate.ts";
import type { Order } from "./BoostState.ts";
import { committedOf, isValid, monthsOf, startOf, violationsOf } from "./Plan.ts";
import {
  AccountUnusable,
  BoostExists,
  BoostRequested,
  CeilingExceeded,
  InvalidBoost,
  RequestBoost,
  SpendCommitted,
  SpendingOff,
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
  keyOf: (cmd) => ({ boost: cmd.boostId, account: cmd.adAccountId, ceiling: networkAccountOf(cmd.adAccountId) }),
  decide: Effect.fn(function* ({ boost, account, ceiling }, cmd, { now }) {
    const workspaceId = workspaceOf(cmd.adAccountId);
    const actor = yield* memberWith(spendAds, workspaceId);
    // Staff acting as a member only read.
    if (actor.via?._tag === "Session" && actor.via.impersonatedBy !== undefined) {
      return yield* new MissingPermission({ permission: spendAds });
    }
    if (boost.state._tag === "Asked") {
      if (sameAsk(boost.state.order, cmd)) return [];
      return yield* new BoostExists({ boostId: cmd.boostId });
    }
    const a = account.state;
    if (a._tag !== "Connected") return yield* new AdAccountNotFound({ adAccountId: cmd.adAccountId });
    const network = networkOf(ceiling.id);
    if (!traits[network].spends || !spends(yield* CurrentModes, network)) {
      return yield* new SpendingUnavailable({ network });
    }
    if (a.status !== "active") return yield* new AccountUnusable({ status: a.status });
    if (cmd.currency !== a.currency) return yield* new CurrencyMismatch({ expected: a.currency, given: cmd.currency });
    if (!isValid(cmd, a.timeZone, now)) return yield* new InvalidBoost({ violations: violationsOf(cmd, a.timeZone, now) });
    const months = monthsOf(cmd, a.timeZone, now);
    const amount = committedOf(cmd, a.timeZone, now);
    const startsAt = startOf(cmd, now);
    const spending = ceiling.state.spending;
    if (spending._tag === "Off") return yield* new SpendingOff();
    if (spending.workspaceId !== workspaceId) return yield* new HeldElsewhere();
    if (spending.ceiling.currency !== cmd.currency) {
      return yield* new CurrencyMismatch({ expected: spending.ceiling.currency, given: cmd.currency });
    }
    for (const month of months) {
      const committed = committedIn(ceiling.state, month, null);
      if (committed + amount > spending.ceiling.amount) {
        return yield* new CeilingExceeded({ ceiling: spending.ceiling, month, committed, requested: amount });
      }
    }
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
      boost.record(new BoostRequested({ order, committed: amount })),
      ceiling.record(
        new SpendCommitted({ boostId: cmd.boostId, workspaceId, months, committed: amount }),
      ),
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
