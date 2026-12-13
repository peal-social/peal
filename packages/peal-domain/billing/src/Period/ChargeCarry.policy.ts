import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { CarryCharge } from "../Customer/CarryCharge.command.ts";
import { Customer } from "../Customer/Customer.aggregate.ts";
import { PeriodClosed } from "./ClosePeriod.command.ts";
import { Period } from "./Period.aggregate.ts";
import { periodOf } from "./Period.id.ts";

/**
 * Whenever a book closes with a charge, carry it to the customer, which
 * counts it against the threshold until a first invoice is paid: the
 * closing of the books, with what the next period must know.
 */
export class ChargeCarry extends Domain.Policy(
  "ChargeCarry",
  { from: Period, on: [PeriodClosed] },
  {
    description:
      "Carries a closed month's charge to its customer, for the threshold until a first invoice is paid.",
  },
) {}

export const ChargeCarryLive = ChargeCarry.toLayer(
  Effect.gen(function* () {
    const customers = yield* Customer;

    return Effect.fn(function* ({ source, event }) {
      if (event.charge <= 0) return;
      const { customerId, month } = periodOf(source.id);
      yield* customers.send(CarryCharge.make({ customerId, month, cents: event.charge }));
    });
  }),
);
