import * as Effect from "effect/Effect";
import { Payments } from "peal-domain-billing/Payments.external";

/**
 * The payment provider in memory: every usage report and every ending is
 * taken, and nothing leaves the process. What the server runs until the
 * adapter over Stripe exists (the next wave's), and what a server that
 * does not bill would never call anyway, since its claims report nothing.
 */
export const MemoryPayments = Payments.toLayer(
  Effect.sync(() => {
    const reported = new Set<string>();
    return {
      reportUsage: ({ identifier }) =>
        Effect.sync(() => void reported.add(identifier)).pipe(Effect.as({})),
      reportAccountDays: ({ identifier }) =>
        Effect.sync(() => void reported.add(identifier)).pipe(Effect.as({})),
      endSubscription: () => Effect.succeed({}),
    };
  }),
);
