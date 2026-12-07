import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";

/** The ways a platform or site refuses a call, nothing having gone live. */
export const RefusalKind = Schema.Literals([
  "PlatformUnavailable",
  "RateLimited",
  "TokenExpired",
  "MediaRejected",
  "BadRequest",
]);
export type RefusalKind = typeof RefusalKind.Type;

/** Reasons a call's outcome is unknown, shared by article and post publishing. */
export const commonUnconfirmedReasons = [
  "noResponse",
  "unreadableResponse",
  "interrupted",
  "adapterFailure",
  "searchRefused",
  "severalOnSite",
] as const;

/** Common fields recorded when a platform or site reports a live post. */
export const livePostFields = {
  platformPostId: Schema.String.check(Schema.isNonEmpty()),
  permalink: Schema.NullOr(Schema.String),
};

/** The platform or site refused the call: nothing went live. `code` never holds content. */
export const Refused = Schema.TaggedStruct("Refused", {
  refusal: RefusalKind,
  code: Schema.NullOr(Schema.String),
  retryAfterMillis: Schema.NullOr(Schema.Int),
});
export type Refused = typeof Refused.Type;

/** Backoff schedule for transient unavailability refusals. */
export const unavailableBackoff: ReadonlyArray<Duration.Duration> = [
  Duration.minutes(1),
  Duration.minutes(5),
  Duration.minutes(15),
  Duration.hours(1),
  Duration.hours(1),
];

/** Retry budget and delay bounds for rate-limited calls. */
export const rateLimit = {
  deadline: Duration.hours(24),
  fallbackDelay: Duration.minutes(1),
  maxAttempts: 8,
  maximumDelay: Duration.hours(6),
  minimumDelay: Duration.seconds(1),
};

/** Counts of earlier transient refusals in the current send round. */
export interface RetryContext {
  readonly rateLimited: number;
  readonly unavailable: number;
  readonly sinceDue: Duration.Duration;
}

/** Common failure reasons shared by every send retry policy. */
type CommonFailureReason =
  | "unavailable"
  | "rateLimited"
  | "tokenExpired"
  | "mediaRemoved"
  | "mediaRejected";

/** What follows a send call (parameterized by bounded-context failure and unconfirmed reasons). */
export type RetryNext<FailureReason extends string, UnconfirmedReason extends string> =
  | { readonly _tag: "Live" }
  | { readonly _tag: "Retry"; readonly delay: Duration.Duration }
  | { readonly _tag: "Failed"; readonly reason: FailureReason; readonly code: string | null }
  | { readonly _tag: "Unconfirmed"; readonly reason: UnconfirmedReason };

export type RefusalResult<FailureReason extends string> =
  | { readonly _tag: "Retry"; readonly delay: Duration.Duration }
  | { readonly _tag: "Failed"; readonly reason: FailureReason; readonly code: string | null };

/** Policy hooks that customize refusal handling per bounded context. */
export interface RefusalPolicy<FailureReason extends string> {
  readonly mediaRemovedCode: string;
  readonly unavailableOverride?: (
    refused: Refused,
    context: RetryContext,
  ) => RefusalResult<FailureReason> | undefined;
  readonly rateLimitReason?: (code: string | null) => FailureReason;
  readonly badRequestReason: (code: string | null) => FailureReason;
}

/** Next retry delay for a rate-limited refusal, or `undefined` once the retry budget is spent. */
const rateLimitRetryDelay = (
  refused: Refused,
  context: RetryContext,
): Duration.Duration | undefined => {
  const asked =
    refused.retryAfterMillis === null
      ? rateLimit.fallbackDelay
      : Duration.millis(refused.retryAfterMillis);
  const delay = Duration.clamp(asked, {
    minimum: rateLimit.minimumDelay,
    maximum: rateLimit.maximumDelay,
  });
  return context.rateLimited + 1 >= rateLimit.maxAttempts ||
    Duration.isGreaterThan(Duration.sum(context.sinceDue, delay), rateLimit.deadline)
    ? undefined
    : delay;
};

const afterUnavailableRefusal = <FailureReason extends string>(
  refused: Refused,
  context: RetryContext,
  policy: RefusalPolicy<FailureReason>,
): RefusalResult<FailureReason | CommonFailureReason> => {
  const override = policy.unavailableOverride?.(refused, context);
  if (override !== undefined) return override;
  const delay = unavailableBackoff[context.unavailable];
  return delay === undefined
    ? { _tag: "Failed", reason: "unavailable", code: refused.code }
    : { _tag: "Retry", delay };
};

const afterRateLimitRefusal = <FailureReason extends string>(
  refused: Refused,
  context: RetryContext,
  policy: RefusalPolicy<FailureReason>,
): RefusalResult<FailureReason | CommonFailureReason> => {
  const delay = rateLimitRetryDelay(refused, context);
  return delay === undefined
    ? {
        _tag: "Failed",
        reason: policy.rateLimitReason?.(refused.code) ?? "rateLimited",
        code: refused.code,
      }
    : { _tag: "Retry", delay };
};

/** Decides what follows a `Refused` call using the shared retry rules and bounded-context hooks. */
const nextAfterRefusal = <FailureReason extends string, UnconfirmedReason extends string>(
  refused: Refused,
  context: RetryContext,
  policy: RefusalPolicy<FailureReason>,
): RetryNext<FailureReason | CommonFailureReason, UnconfirmedReason> => {
  switch (refused.refusal) {
    case "PlatformUnavailable":
      return afterUnavailableRefusal(refused, context, policy);
    case "RateLimited":
      return afterRateLimitRefusal(refused, context, policy);
    case "TokenExpired":
      return { _tag: "Failed", reason: "tokenExpired", code: refused.code };
    case "MediaRejected":
      return {
        _tag: "Failed",
        reason: refused.code === policy.mediaRemovedCode ? "mediaRemoved" : "mediaRejected",
        code: refused.code,
      };
    case "BadRequest":
      return {
        _tag: "Failed",
        reason: policy.badRequestReason(refused.code),
        code: refused.code,
      };
  }
};

/** Builds the outcome transition handler shared by post and article retry policies. */
export const makeNextAfter =
  <FailureReason extends string, UnconfirmedReason extends string>(
    policy: RefusalPolicy<FailureReason>,
  ) =>
  (
    outcome:
      | { readonly _tag: "Live" }
      | { readonly _tag: "Unknown"; readonly reason: UnconfirmedReason }
      | Refused,
    context: RetryContext,
  ): RetryNext<
    | FailureReason
    | "unavailable"
    | "rateLimited"
    | "tokenExpired"
    | "mediaRemoved"
    | "mediaRejected",
    UnconfirmedReason
  > => {
    switch (outcome._tag) {
      case "Live":
        return { _tag: "Live" };
      case "Unknown":
        return { _tag: "Unconfirmed", reason: outcome.reason };
      case "Refused":
        return nextAfterRefusal(outcome, context, policy);
    }
  };

/** Whether a refused call counts as a rate limit's attempt. */
export const countsAsRateLimited = (
  outcome: { readonly _tag: string; readonly refusal?: RefusalKind } | null,
): boolean => outcome?._tag === "Refused" && outcome.refusal === "RateLimited";
