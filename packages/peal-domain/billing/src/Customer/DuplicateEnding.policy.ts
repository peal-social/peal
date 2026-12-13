import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Payments } from "../Payments.external.ts";
import { Customer } from "./Customer.aggregate.ts";
import { DuplicateSubscriptionFound } from "./RecordSubscription.command.ts";

/**
 * Whenever a second per-social-account subscription is found, end it at once at
 * the payment provider, without a charge. Its own end comes back as a
 * subscription event. The key names the subscription, so a run again ends
 * it once.
 */
export class DuplicateEnding extends Domain.Policy(
  "DuplicateEnding",
  { from: Customer, on: [DuplicateSubscriptionFound] },
  {
    description:
      "Ends a second per-social-account subscription of one customer at the payment provider.",
  },
) {}

export const DuplicateEndingLive = DuplicateEnding.toLayer(
  Effect.gen(function* () {
    const payments = yield* Payments;

    return Effect.fn(function* ({ event }) {
      yield* Effect.logError(
        "Ending a second per-social-account subscription of one customer",
      ).pipe(Effect.annotateLogs({ subscriptionId: event.subscriptionId, kept: event.kept }));
      yield* payments.endSubscription({
        subscriptionId: event.subscriptionId,
        idempotencyKey: `duplicate-${event.subscriptionId}`,
      });
    });
  }),
);
