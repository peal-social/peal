import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { CurrentTerms } from "../CurrentTerms.context.ts";
import { Customer } from "../Customer/Customer.aggregate.ts";
import { billedAsOf, billsMeter, includedFor } from "../Customer/Entitlements.ts";
import { ForgiveUsage, UsageForgiven } from "./ForgiveUsage.command.ts";
import { Period } from "./Period.aggregate.ts";
import { periodId } from "./Period.id.ts";
import { countAfterReturn } from "./Report.ts";

/** Forgive failed units against what the meter includes for the customer's standing, on the claim's book. */
export class Forgiveness extends Domain.Decision(ForgiveUsage, {
  reads: { customer: Customer, period: Period },
  keyOf: (cmd) => ({ customer: cmd.customerId, period: periodId(cmd.customerId, cmd.month) }),
  decide: Effect.fn(function* ({ customer, period }, cmd) {
    const terms = yield* CurrentTerms;
    // A closed month was carried and reported: what it billed stands.
    if (terms._tag === "Unmetered" || period.state.closed) return [];
    const count = period.state.meters[cmd.meter];
    const units = Math.min(cmd.units, count.used);
    const free = includedFor(terms.card, customer.state, cmd.month, cmd.meter);
    if (units === 0 || count.forgiven + units > free) return [];
    return [
      period.record(
        UsageForgiven.make({
          workspaceId: cmd.workspaceId,
          meter: cmd.meter,
          units,
          forgivenAfter: count.forgiven + units,
          ...countAfterReturn(
            terms.card,
            cmd.meter,
            count,
            units,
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
