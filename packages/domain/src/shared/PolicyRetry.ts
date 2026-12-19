import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

/**
 * Bounded exponential backoff for individual idempotent external policy deliveries
 * (50ms, 100ms — 2 retries after initial attempt).
 *
 * Intentionally NOT passed to `Domain.Policy.toLayer({ retry })`: Alchemy's policy retry
 * converts defects into failures and re-runs the entire handler, which duplicates
 * non-idempotent side effects in multi-step policies (ads, billing, publish notifications).
 */
export const policyRetrySchedule = Schedule.exponential("50 millis").pipe(
  Schedule.upTo({ times: 2 }),
);

/**
 * Retries an idempotent external policy delivery with bounded exponential backoff,
 * logging a structured warning when retries are exhausted instead of silently dropping errors.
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
