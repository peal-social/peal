import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { CurrentTerms } from "../CurrentTerms.context.ts";
import { Customer } from "../Customer/Customer.aggregate.ts";
import { billedAsOf, billsMeter } from "../Customer/Entitlements.ts";
import { Period } from "./Period.aggregate.ts";
import { periodId } from "./Period.id.ts";
import { countAfter } from "./Report.ts";
import { ReturnUsage, UsageReturned } from "./ReturnUsage.command.ts";

/**
 * Give units back on the book they were claimed on, reading the customer to
 * know whether per-social-account pricing still bills it, so a give-back after the
 * subscription ended reports nothing back. A closed month gives nothing
 * back: its charge was carried and reported.
 */
export class Return extends Domain.Decision(ReturnUsage, {
  reads: { customer: Customer, period: Period },
  keyOf: (cmd) => ({ customer: cmd.customerId, period: periodId(cmd.customerId, cmd.month) }),
  decide: Effect.fn(function* ({ customer, period }, cmd) {
    const terms = yield* CurrentTerms;

    // A closed month was carried and reported: what it billed stands.
    if (terms._tag === "Unmetered" || period.state.closed) return [];
    const count = period.state.meters[cmd.meter];
    const units = Math.min(cmd.units, count.used);
    if (units === 0) return [];
    return [
      period.record(
        UsageReturned.make({
          workspaceId: cmd.workspaceId,
          meter: cmd.meter,
          units,
          ...countAfter(
            terms.card,
            cmd.meter,
            count,
            count.used - units,
            billsMeter(customer.state, cmd.meter),
            billedAsOf(customer.state),
            cmd.customerId,
            cmd.month,
          ),
        }),
      ),
    ];
  }),
}) {}
