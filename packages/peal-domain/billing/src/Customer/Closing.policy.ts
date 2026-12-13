import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Payments } from "../Payments.external.ts";
import { CustomerClosed } from "./CloseCustomer.command.ts";
import { Customer } from "./Customer.aggregate.ts";

/**
 * Whenever a customer is closed, end each subscription it named at the
 * payment provider at once, without a charge. The key names the
 * subscription, so a run again ends it once; one the provider ended
 * already is done.
 */
export class Closing extends Domain.Policy(
  "Closing",
  { from: Customer, on: [CustomerClosed] },
  { description: "Ends a closed customer's subscriptions at the payment provider." },
) {}

export const ClosingLive = Closing.toLayer(
  Effect.gen(function* () {
    const payments = yield* Payments;

    return Effect.fn(function* ({ event }) {
      yield* Effect.forEach(
        event.subscriptions,
        (subscriptionId) =>
          payments.endSubscription({ subscriptionId, idempotencyKey: `close-${subscriptionId}` }),
        { concurrency: 1, discard: true },
      );
    });
  }),
);
