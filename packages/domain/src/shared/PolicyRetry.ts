import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

/**
 * Bounded exponential backoff for individual idempotent external policy deliveries
 * (50ms, 100ms — 2 retries after initial attempt).
 *
 * Intentionally NOT passed to `Domain.Policy.toLayer({ retry })`: Alchemy's policy retry
 * converts defects into failures and re-runs the entire handler, which duplicates
 * non-idempotent side effects in multi-step policies (ads, billing).
 */
export const policyRetrySchedule = Schedule.exponential("50 millis").pipe(
  Schedule.upTo({ times: 2 }),
);

/**
 * Retries an idempotent external policy delivery with bounded exponential backoff, then logs a
 * warning and gives it up. Only for a delivery that may be lost, like an alert by email: anything
 * the product promises goes through `retryPolicyDeliveryOrDie`.
 */
export const retryPolicyDelivery = <
  A,
  E extends { readonly _tag: string; readonly reason: string },
  R,
>(
  operation: string,
  annotations: Readonly<Record<string, string>>,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<void, never, R> =>
  effect.pipe(
    Effect.asVoid,
    Effect.retryOrElse(policyRetrySchedule, (error) =>
      Effect.logWarning(`${operation} failed after bounded retries`).pipe(
        Effect.annotateLogs({
          ...annotations,
          errorTag: error._tag,
          reason: error.reason,
        }),
      ),
    ),
  );

/**
 * Retries an idempotent external policy delivery with bounded exponential backoff, then
 * propagates exhaustion as a policy defect (`Effect.orDie`) so the domain runtime redelivers
 * instead of dropping critical external side effects: Stripe cancellations, publish jobs, webhooks.
 */
export const retryPolicyDeliveryOrDie = <
  A,
  E extends { readonly _tag: string; readonly reason: string },
  R,
>(
  operation: string,
  annotations: Readonly<Record<string, string>>,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<void, never, R> =>
  effect.pipe(
    Effect.asVoid,
    Effect.retry(policyRetrySchedule),
    Effect.tapError((error) =>
      Effect.logError(`${operation} failed after bounded retries; propagating for redelivery`).pipe(
        Effect.annotateLogs({
          ...annotations,
          errorTag: error._tag,
          reason: error.reason,
        }),
      ),
    ),
    Effect.orDie,
  );
