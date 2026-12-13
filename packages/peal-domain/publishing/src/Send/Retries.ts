import * as Duration from "effect/Duration";
import * as Match from "effect/Match";
import type { FailureReason, Outcome, Refused, UnconfirmedReason } from "../Post/Target.ts";
import {
  isDailyLimit,
  isOperatorRefusal,
  ownRefusalCodes,
  platformRefusalCodes,
} from "./RefusalCodes.ts";

// What follows a call, from how it ended: the old server's publication
// policy (packages/peal-server/src/publishing/domain/publication-policy.ts).
//
// | Outcome                     | What follows                                          |
// | --------------------------- | ----------------------------------------------------- |
// | Live                        | the part is live                                      |
// | Unknown                     | unconfirmed, never tried again                        |
// | PlatformUnavailable notSent | again after 1 s: the call never left             |
// | PlatformUnavailable         | again after 1 min, 5 min, 15 min, 1 h, 1 h; then      |
// |                             | failed: unavailable                                   |
// | PlatformUnavailable, a code | again every 30 min until 24 h past the part's time;   |
// | the operator must fix       | then failed: appBillingLimit                          |
// | RateLimited                 | again after the platform's wait (1 min if none),      |
// |                             | 1 s to 6 h; failed after 8 attempts or past 24 h:     |
// |                             | rateLimited, or quotaExceeded for a daily allowance   |
// | TokenExpired                | failed: tokenExpired                                  |
// | MediaRejected               | failed: mediaRejected, or mediaRemoved                |
// | BadRequest                  | failed: contentRejected, or the code's own reason     |
//
// Each kind of refusal counts only the attempts that ended that way. Every
// new attempt is a new call with a new idempotency key: the platform
// refused the one before, so nothing went live.

export const unavailableBackoff: ReadonlyArray<Duration.Duration> = [
  Duration.minutes(1),
  Duration.minutes(5),
  Duration.minutes(15),
  Duration.hours(1),
  Duration.hours(1),
];

export const operatorRefusal = { delay: Duration.minutes(30), deadline: Duration.hours(24) };

export const rateLimit = {
  deadline: Duration.hours(24),
  fallbackDelay: Duration.minutes(1),
  maxAttempts: 8,
  maximumDelay: Duration.hours(6),
  minimumDelay: Duration.seconds(1),
};

/** What follows a call. */
export type Next =
  | { readonly _tag: "Live" }
  | { readonly _tag: "Retry"; readonly delay: Duration.Duration }
  | { readonly _tag: "Failed"; readonly reason: FailureReason; readonly code: string | null }
  | { readonly _tag: "Unconfirmed"; readonly reason: UnconfirmedReason };

/** Where the attempt stands. */
export interface Context {
  /** Earlier attempts at this part, in this round, rate limited. */
  readonly rateLimited: number;
  /** Earlier attempts at this part, in this round, unavailable (not for the operator). */
  readonly unavailable: number;
  /** From the part's due time to the end of the attempt. */
  readonly sinceDue: Duration.Duration;
}

const failed = (reason: FailureReason, code: string | null): Next => ({
  _tag: "Failed",
  reason,
  code,
});

const badRequestReasons: ReadonlyMap<string, FailureReason> = new Map([
  [ownRefusalCodes.socialAccountDisconnected, "socialAccountDisconnected"],
  [ownRefusalCodes.socialAccountDisabled, "socialAccountDisabled"],
  [ownRefusalCodes.planLimit, "planLimit"],
  [ownRefusalCodes.paymentMethodRequired, "paymentMethodRequired"],
  [ownRefusalCodes.xCeilingReached, "xCeilingReached"],
  [ownRefusalCodes.paymentFailed, "paymentFailed"],
  [ownRefusalCodes.perSocialAccountPricingRequired, "perSocialAccountPricingRequired"],
  [ownRefusalCodes.xThreadCut, "xThreadCut"],
  [platformRefusalCodes.appNotAudited, "appNotAudited"],
  [platformRefusalCodes.repliesNotAllowed, "repliesNotAllowed"],
  [platformRefusalCodes.forumThreadNameRequired, "forumThreadNameRequired"],
  [platformRefusalCodes.chatMigrated, "chatMigrated"],
  [platformRefusalCodes.cannotPost, "cannotPost"],
  [ownRefusalCodes.partsNotSupported, "partsNotSent"],
  [ownRefusalCodes.replyTargetUnknown, "partsNotSent"],
  [platformRefusalCodes.replyTargetGone, "partsNotSent"],
]);

const badRequestReason = (code: string | null): FailureReason =>
  (code === null ? undefined : badRequestReasons.get(code)) ?? "contentRejected";

/** How soon a call that never left is tried again. */
export const notSentDelay = Duration.seconds(1);

const afterUnavailable = (refused: Refused, context: Context): Next => {
  if (refused.code === ownRefusalCodes.notSent) return { _tag: "Retry", delay: notSentDelay };
  if (isOperatorRefusal(refused.code)) {
    return Duration.isGreaterThan(
      Duration.sum(context.sinceDue, operatorRefusal.delay),
      operatorRefusal.deadline,
    )
      ? failed("appBillingLimit", refused.code)
      : { _tag: "Retry", delay: operatorRefusal.delay };
  }
  const delay = unavailableBackoff[context.unavailable];
  return delay === undefined ? failed("unavailable", refused.code) : { _tag: "Retry", delay };
};

const afterRateLimit = (refused: Refused, context: Context): Next => {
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
    ? failed(isDailyLimit(refused.code) ? "quotaExceeded" : "rateLimited", refused.code)
    : { _tag: "Retry", delay };
};

/** What follows a call that ended with `outcome` (see the table above). */
export const nextAfter = (outcome: Outcome, context: Context): Next =>
  Match.value(outcome).pipe(
    Match.withReturnType<Next>(),
    Match.tagsExhaustive({
      Live: () => ({ _tag: "Live" }),
      Unknown: (unknown) => ({ _tag: "Unconfirmed", reason: unknown.reason }),
      Refused: (refused) =>
        Match.value(refused.refusal).pipe(
          Match.withReturnType<Next>(),
          Match.literalsExhaustive({
            PlatformUnavailable: () => afterUnavailable(refused, context),
            RateLimited: () => afterRateLimit(refused, context),
            TokenExpired: () => failed("tokenExpired", refused.code),
            MediaRejected: () =>
              failed(
                refused.code === ownRefusalCodes.mediaRemoved ? "mediaRemoved" : "mediaRejected",
                refused.code,
              ),
            BadRequest: () => failed(badRequestReason(refused.code), refused.code),
          }),
        ),
    }),
  );

/** Whether a refused call counts as an outage's attempt (not the operator's). */
export const countsAsUnavailable = (outcome: Outcome | null): boolean =>
  outcome?._tag === "Refused" &&
  outcome.refusal === "PlatformUnavailable" &&
  !isOperatorRefusal(outcome.code) &&
  outcome.code !== ownRefusalCodes.notSent;

/** Whether a refused call counts as a rate limit's attempt. */
export const countsAsRateLimited = (outcome: Outcome | null): boolean =>
  outcome?._tag === "Refused" && outcome.refusal === "RateLimited";
