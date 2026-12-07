import * as Duration from "effect/Duration";
import {
  makeNextAfter,
  type RefusalPolicy,
  type RetryContext,
  type RetryNext,
} from "peal-domain-shared/Send";
import type { FailureReason, Outcome, UnconfirmedReason } from "./Call.ts";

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

const busy = { delay: Duration.minutes(1), deadline: Duration.days(1) };

/** What follows a call. */
export type Next = RetryNext<FailureReason, UnconfirmedReason> | { readonly _tag: "Next" };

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

const policy: RefusalPolicy<FailureReason> = {
  mediaRemovedCode: refusalCodes.mediaRemoved,
  unavailableOverride: (refused, context) => {
    if (refused.code !== refusalCodes.siteBusy) return undefined;
    return Duration.isGreaterThan(Duration.sum(context.sinceDue, busy.delay), busy.deadline)
      ? { _tag: "Failed", reason: "unavailable", code: refused.code }
      : { _tag: "Retry", delay: busy.delay };
  },
  badRequestReason,
};

const decideCommon = makeNextAfter<FailureReason, UnconfirmedReason>(policy);

/** What follows a call that ended with `outcome` (see the table above). */
export const nextAfter = (outcome: Outcome, context: RetryContext): Next =>
  outcome._tag === "Absent" ? { _tag: "Next" } : decideCommon(outcome, context);

/** Whether a refused call counts as an outage's attempt (the busy gate's does not). */
export const countsAsUnavailable = (outcome: Outcome | null): boolean =>
  outcome?._tag === "Refused" &&
  outcome.refusal === "PlatformUnavailable" &&
  outcome.code !== refusalCodes.siteBusy;
