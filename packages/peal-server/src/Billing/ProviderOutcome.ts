import { isAuthError, isTransientError } from "@distilled.cloud/core/category";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

/**
 * How a call to the payment provider failed, sorted three ways:
 *
 * - `refused`: the provider read the request and refused it for good, with
 *   its code; sending it again would be refused again;
 * - `unavailable`: the provider did not answer, answered that it could not
 *   (a 5xx, a timeout, a rate limit), or refused the key (the operator's
 *   to fix): the same call may go again later;
 * - `unknown`: anything else (an answer the SDK could not read, a refusal
 *   whose code is none the caller knows): it may have been taken, so the
 *   same call goes again under the same idempotency key, and the operator
 *   is told.
 *
 * Only the error's tag and code are kept, never its message: the provider's
 * words may name a customer, an address or an amount.
 */
export const ProviderOutcome = Schema.Union([
  Schema.Struct({ sort: Schema.Literal("refused"), code: Schema.String }),
  Schema.Struct({ sort: Schema.Literal("unavailable"), tag: Schema.String }),
  Schema.Struct({
    sort: Schema.Literal("unknown"),
    tag: Schema.String,
    code: Schema.UndefinedOr(Schema.String),
  }),
]);
export type ProviderOutcome = typeof ProviderOutcome.Type;

const tagOf = (error: unknown): string =>
  Predicate.hasProperty(error, "_tag") && typeof error._tag === "string" ? error._tag : "unknown";

const codeOf = (error: unknown): string | undefined =>
  Predicate.hasProperty(error, "code") && typeof error.code === "string" ? error.code : undefined;

/**
 * Sorts an error of the provider's SDK. `refusals` are the codes of an
 * invalid request the caller takes as refused for good; any other invalid
 * request is `unknown`.
 */
export const outcomeOf = (error: unknown, refusals: ReadonlySet<string>): ProviderOutcome => {
  if (isTransientError(error) || isAuthError(error))
    return { sort: "unavailable", tag: tagOf(error) };
  const code = codeOf(error);
  if (tagOf(error) === "InvalidRequestError" && code !== undefined && refusals.has(code))
    return { sort: "refused", code };
  return { sort: "unknown", tag: tagOf(error), code };
};

/**
 * The codes of a meter event the provider refuses for good: the old
 * server's list (`eventRefusals`), each the event's own fault (its
 * customer, value, time or a field).
 */
export const meterEventRefusals: ReadonlySet<string> = new Set([
  "meter_event_customer_not_found",
  "meter_event_invalid_value",
  "meter_event_no_customer_defined",
  "meter_event_value_not_found",
  "parameter_invalid_empty",
  "parameter_invalid_integer",
  "parameter_invalid_string_empty",
  "parameter_missing",
  "string_length_exceeds_maximum",
  "timestamp_in_future",
  "timestamp_too_far_in_past",
]);
