import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Customer } from "../Customer/Customer.aggregate.ts";
import { entitlementOf } from "../Customer/Entitlements.ts";
import { CurrentTerms } from "../CurrentTerms.context.ts";
import { isBilled } from "../Meter.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { boundOf, reasonOf } from "./Bound.ts";
import { ClaimUsage, NotBilledTo, NotCurrentPeriod, PeriodOpened, UsageClaimed } from "./ClaimUsage.command.ts";
import { LimitReached } from "./LimitReached.rejection.ts";
import { Period } from "./Period.aggregate.ts";
import { endOf, monthOf, periodId } from "./Period.id.ts";
import { countAfter } from "./Report.ts";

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
      return yield* new NotBilledTo({ customerId: workspace.state.customerId });
    }
    const month = monthOf(now);
    // Units are spent now, so they count in the current month; a post counts
    // in the month it goes out, which may be a later one.
    const counts = isBilled(cmd.meter) ? cmd.month === month : cmd.month >= month;
    if (!counts || period.state.closed) return yield* new NotCurrentPeriod({ month });
    const { standing, billedAs } = entitlementOf(customer.state);
    const count = period.state.meters[cmd.meter];
    const bound = boundOf(terms.card, cmd.meter, standing, customer.state, period.state);
    if (bound !== undefined && count.used + cmd.units > bound.most) {
      return yield* new LimitReached({
        meter: cmd.meter,
        allowed: bound.most,
        used: count.used,
        reason: reasonOf(bound, standing),
        resetsAt: endOf(cmd.month),
      });
    }
    const claimed = period.record(
      new UsageClaimed({
        workspaceId: cmd.workspaceId,
        meter: cmd.meter,
        units: cmd.units,
        ...countAfter(terms.card, cmd.meter, count, count.used + cmd.units, billedAs, cmd.customerId, cmd.month),
      }),
    );
    return period.state.opened ? [claimed] : [period.record(new PeriodOpened()), claimed];
  }),
  reply: (_, events) => {
    const claimed = events.find((e) => e._tag === "UsageClaimed");
    return claimed?._tag === "UsageClaimed"
      ? { metered: true, used: claimed.usedAfter }
      : { metered: false, used: 0 };
  },
}) {}
