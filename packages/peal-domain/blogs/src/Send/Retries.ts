import * as Duration from "effect/Duration";
import type { FailureReason, Outcome, Refused, UnconfirmedReason } from "./Call.ts";

// What follows a call, from how it ended: the old server's
// `articleDecide` (packages/peal-server/src/articles/domain/article-policy.ts),
// on the posts' figures, which the publishing model's `Send/Retries.ts`
// keeps too. Keep the figures equal to publishing's until the owner
// decides articles retry otherwise.
//
// | Outcome                       | What follows                                          |
// | ----------------------------- | ----------------------------------------------------- |
// | Live                          | published                                             |
// | Absent (a find)               | the publish call, at once                             |
// | Unknown                       | unconfirmed, never tried again                        |
// | PlatformUnavailable           | again after 1 min, 5 min, 15 min, 1 h, 1 h; then      |
// |                               | failed: unavailable                                   |
// | PlatformUnavailable, siteBusy | again every minute until a day past the article's     |
// |                               | time (the old wait for the site's turn); then failed  |
// | RateLimited                   | again after the site's wait (1 min if none), 1 s to   |
// |                               | 6 h; failed after 8 attempts or past 24 h             |
// | TokenExpired                  | failed: tokenExpired                                  |
// | MediaRejected                 | failed: mediaRejected, or mediaRemoved                |
// | BadRequest                    | failed: contentRejected, or the code's own reason     |

/** Codes of Peal's own refusals, which decide a failure's reason. Stored in events: never change one. */
export const refusalCodes = {
  // BadRequest: the website is turned off.
  socialAccountDisabled: "socialAccountDisabled",
  // BadRequest: the website is no longer connected to the workspace.
  socialAccountDisconnected: "socialAccountDisconnected",
  // MediaRejected: a file was deleted, or is no longer ready. The posts' own code.
  mediaRemoved: "mediaUnavailable",
  // BadRequest: the workspace's plan has no room when the article is due.
  planLimit: "planLimit",
  // BadRequest: the site's API refuses the social account until its plan is paid
  // for (Hashnode's Pro plan). Failed as contentRejected, with this code.
  sitePlanRequired: "sitePlanRequired",
  // PlatformUnavailable: the social account's gate was busy with another call.
  siteBusy: "siteBusy",
} as const;

export const unavailableBackoff: ReadonlyArray<Duration.Duration> = [
  Duration.minutes(1),
  Duration.minutes(5),
  Duration.minutes(15),
  Duration.hours(1),
  Duration.hours(1),
];

export const busy = { delay: Duration.minutes(1), deadline: Duration.days(1) };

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
  | { readonly _tag: "Next" }
  | { readonly _tag: "Retry"; readonly delay: Duration.Duration }
  | { readonly _tag: "Failed"; readonly reason: FailureReason; readonly code: string | null }
  | { readonly _tag: "Unconfirmed"; readonly reason: UnconfirmedReason };

/** Where the attempt stands. */
export interface Context {
  /** Earlier calls of the round, rate limited. */
  readonly rateLimited: number;
  /** Earlier calls of the round, unavailable (the busy gate's left out). */
  readonly unavailable: number;
  /** From the round's due time to the end of the call. */
  readonly sinceDue: Duration.Duration;
}

const failed = (reason: FailureReason, code: string | null): Next => ({
  _tag: "Failed",
  reason,
  code,
});

const badRequestReason = (code: string | null): FailureReason => {
  switch (code) {
    case refusalCodes.socialAccountDisconnected:
      return "socialAccountDisconnected";
    case refusalCodes.socialAccountDisabled:
      return "socialAccountDisabled";
    case refusalCodes.planLimit:
      return "planLimit";
    default:
      return "contentRejected";
  }
};

const afterUnavailable = (refused: Refused, context: Context): Next => {
  if (refused.code === refusalCodes.siteBusy) {
    return Duration.isGreaterThan(Duration.sum(context.sinceDue, busy.delay), busy.deadline)
      ? failed("unavailable", refused.code)
      : { _tag: "Retry", delay: busy.delay };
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
    ? failed("rateLimited", refused.code)
    : { _tag: "Retry", delay };
};

/** What follows a call that ended with `outcome` (see the table above). */
export const nextAfter = (outcome: Outcome, context: Context): Next => {
  switch (outcome._tag) {
    case "Live":
      return { _tag: "Live" };
    case "Absent":
      return { _tag: "Next" };
    case "Unknown":
      return { _tag: "Unconfirmed", reason: outcome.reason };
    case "Refused":
      switch (outcome.refusal) {
        case "PlatformUnavailable":
          return afterUnavailable(outcome, context);
        case "RateLimited":
          return afterRateLimit(outcome, context);
        case "TokenExpired":
          return failed("tokenExpired", outcome.code);
        case "MediaRejected":
          return failed(
            outcome.code === refusalCodes.mediaRemoved ? "mediaRemoved" : "mediaRejected",
            outcome.code,
          );
        case "BadRequest":
          return failed(badRequestReason(outcome.code), outcome.code);
      }
  }
};

/** Whether a refused call counts as an outage's attempt (the busy gate's does not). */
export const countsAsUnavailable = (outcome: Outcome | null): boolean =>
  outcome?._tag === "Refused" &&
  outcome.refusal === "PlatformUnavailable" &&
  outcome.code !== refusalCodes.siteBusy;

/** Whether a refused call counts as a rate limit's attempt. */
export const countsAsRateLimited = (outcome: Outcome | null): boolean =>
  outcome?._tag === "Refused" && outcome.refusal === "RateLimited";
