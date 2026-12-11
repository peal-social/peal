import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { CurrentTerms } from "../CurrentTerms.context.ts";
import { Customer } from "../Customer/Customer.aggregate.ts";
import {
  billedAsOf,
  billsMeter,
  isClosed,
  payingIncludedOf,
  standingOf,
} from "../Customer/Entitlements.ts";
import { isBilled } from "../Meter.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { AllowanceReached } from "./AllowanceReached.event.ts";
import { boundOf, reasonOf } from "./Bound.ts";
import {
  ClaimUsage,
  NotBilledTo,
  NotCurrentPeriod,
  PeriodOpened,
  UsageClaimed,
} from "./ClaimUsage.command.ts";
import { LimitReached } from "./LimitReached.rejection.ts";
import { Period } from "./Period.aggregate.ts";
import { endOf, monthOf, periodId } from "./Period.id.ts";
import { countAfter } from "./Report.ts";
import { SpendCapUsed } from "./SpendCapUsed.event.ts";
import { allowanceReached, capCrossings } from "./Thresholds.ts";

/**
 * Claim usage against the customer's terms and its book of the month, at
 * once: the workspace says who pays, the customer what its meters allow,
 * the book what was used. Claims of one customer take turns on its book,
 * so none passes what is paid for.
 */
export class Claim extends Domain.Decision(ClaimUsage, {
  reads: { workspace: Workspace, customer: Customer, period: Period },
  keyOf: (cmd) => ({
    workspace: cmd.workspaceId,
    customer: cmd.customerId,
    period: periodId(cmd.customerId, cmd.month),
  }),
  decide: Effect.fn(function* ({ workspace, customer, period }, cmd, { now }) {
    const terms = yield* CurrentTerms;
    if (terms._tag === "Unmetered") return [];
    if (workspace.state.customerId !== cmd.customerId) {
      return yield* NotBilledTo.make({ customerId: workspace.state.customerId });
    }
    const month = monthOf(now);
    // Units are spent now, so they count in the current month; a post counts
    // in the month it goes out, which may be a later one.
    const counts = isBilled(cmd.meter) ? cmd.month === month : cmd.month >= month;
    if (!counts || period.state.closed) return yield* NotCurrentPeriod.make({ month });
    const standing = standingOf(customer.state);
    const count = period.state.meters[cmd.meter];
    // A customer closed with its paying workspace grants nothing more to
    // a workspace it still pays for, which needs a payer of its own.
    if (isClosed(customer.state)) {
      return yield* LimitReached.make({
        meter: cmd.meter,
        allowed: 0,
        used: count.used,
        reason: "paymentMethodRequired",
        resetsAt: endOf(cmd.month),
      });
    }
    const payingIncluded = payingIncludedOf(terms.card, customer.state, cmd.month, cmd.meter);
    const bound = boundOf(
      terms.card,
      cmd.meter,
      standing,
      customer.state,
      period.state,
      payingIncluded,
    );
    if (bound !== undefined && count.used + cmd.units > bound.most) {
      return yield* LimitReached.make({
        meter: cmd.meter,
        allowed: bound.most,
        used: count.used,
        reason: reasonOf(bound, standing),
        resetsAt: endOf(cmd.month),
      });
    }
    const after = countAfter(
      terms.card,
      cmd.meter,
      count,
      count.used + cmd.units,
      billsMeter(customer.state, cmd.meter),
      billedAsOf(customer.state),
      cmd.customerId,
      cmd.month,
      payingIncluded,
    );
    const claimed = period.record(
      UsageClaimed.make({
        workspaceId: cmd.workspaceId,
        meter: cmd.meter,
        units: cmd.units,
        ...after,
      }),
    );
    const resetsAt = endOf(cmd.month);
    const allowed = allowanceReached(
      terms.card,
      cmd.meter,
      standing,
      customer.state,
      count.used,
      after.usedAfter,
    );
    const crossed = capCrossings(
      terms.card,
      cmd.meter,
      standing,
      customer.state,
      period.state,
      after.chargeAfter,
    );
    const told = [
      ...(allowed === undefined
        ? []
        : [period.record(AllowanceReached.make({ meter: cmd.meter, allowed, resetsAt }))]),
      ...(crossed === undefined
        ? []
        : crossed.shares.map((percent) =>
            period.record(
              SpendCapUsed.make({ group: crossed.group, percent, cap: crossed.cap, resetsAt }),
            ),
          )),
    ];
    return [...(period.state.opened ? [] : [period.record(PeriodOpened.make())]), claimed, ...told];
  }),
  transitions: {
    /**
     * A claim never counts past what the terms allow: a meter whose count
     * grows ends within the bound the rate card, the customer and the book
     * gave before the claim.
     */
    NeverPastTheBound: Effect.fn(function* ({ before, after, command }) {
      const terms = yield* CurrentTerms;
      if (terms._tag === "Unmetered") return true;
      const used = after.period.meters[command.meter].used;
      if (used <= before.period.meters[command.meter].used) return true;
      const bound = boundOf(
        terms.card,
        command.meter,
        standingOf(before.customer),
        before.customer,
        before.period,
        payingIncludedOf(terms.card, before.customer, command.month, command.meter),
      );
      return bound === undefined || used <= bound.most;
    }),
  },
  reply: (_, events) => {
    const claimed = events.find((e) => e._tag === "UsageClaimed");
    return claimed?._tag === "UsageClaimed"
      ? { metered: true, used: claimed.usedAfter }
      : { metered: false, used: 0 };
  },
}) {}
