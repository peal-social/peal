import * as Duration from "effect/Duration";
import {
  makeNextAfter,
  type RefusalPolicy,
  type RetryContext,
  type RetryNext,
} from "peal-domain-shared/Send";
import type { FailureReason, Outcome, UnconfirmedReason } from "../Post/Target.ts";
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

const operatorRefusal = { delay: Duration.minutes(30), deadline: Duration.hours(24) };

/** What follows a call. */
export type Next = RetryNext<FailureReason, UnconfirmedReason>;

const badRequestReason = (code: string | null): FailureReason => {
  switch (code) {
    case ownRefusalCodes.socialAccountDisconnected:
      return "socialAccountDisconnected";
    case ownRefusalCodes.socialAccountDisabled:
      return "socialAccountDisabled";
    case ownRefusalCodes.planLimit:
      return "planLimit";
    case ownRefusalCodes.paymentMethodRequired:
      return "paymentMethodRequired";
    case ownRefusalCodes.xCeilingReached:
      return "xCeilingReached";
    case ownRefusalCodes.paymentFailed:
      return "paymentFailed";
    case ownRefusalCodes.perSocialAccountPricingRequired:
      return "perSocialAccountPricingRequired";
    case ownRefusalCodes.xThreadCut:
      return "xThreadCut";
    case platformRefusalCodes.appNotAudited:
      return "appNotAudited";
    case platformRefusalCodes.repliesNotAllowed:
      return "repliesNotAllowed";
    case platformRefusalCodes.forumThreadNameRequired:
      return "forumThreadNameRequired";
    case platformRefusalCodes.chatMigrated:
      return "chatMigrated";
    case platformRefusalCodes.cannotPost:
      return "cannotPost";
    case ownRefusalCodes.partsNotSupported:
    case ownRefusalCodes.replyTargetUnknown:
    case platformRefusalCodes.replyTargetGone:
      return "partsNotSent";
    default:
      return "contentRejected";
  }
};

/** How soon a call that never left is tried again. */
const notSentDelay = Duration.seconds(1);

const policy: RefusalPolicy<FailureReason> = {
  mediaRemovedCode: ownRefusalCodes.mediaRemoved,
  unavailableOverride: (refused, context) => {
    if (refused.code === ownRefusalCodes.notSent) return { _tag: "Retry", delay: notSentDelay };
    if (!isOperatorRefusal(refused.code)) return undefined;
    return Duration.isGreaterThan(
      Duration.sum(context.sinceDue, operatorRefusal.delay),
      operatorRefusal.deadline,
    )
      ? { _tag: "Failed", reason: "appBillingLimit", code: refused.code }
      : { _tag: "Retry", delay: operatorRefusal.delay };
  },
  rateLimitReason: (code) => (isDailyLimit(code) ? "quotaExceeded" : "rateLimited"),
  badRequestReason,
};

/** What follows a call that ended with `outcome` (see the table above). */
export const nextAfter: (outcome: Outcome, context: RetryContext) => Next = makeNextAfter<
  FailureReason,
  UnconfirmedReason
>(policy);

/** Whether a refused call counts as an outage's attempt (not the operator's). */
export const countsAsUnavailable = (outcome: Outcome | null): boolean =>
  outcome?._tag === "Refused" &&
  outcome.refusal === "PlatformUnavailable" &&
  !isOperatorRefusal(outcome.code) &&
  outcome.code !== ownRefusalCodes.notSent;
