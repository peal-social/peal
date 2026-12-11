import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import type { CallRefusal } from "../Adapter.ts";
import { retryAfterMillis } from "../Exchange.ts";
import { answered, type Failed } from "../Google/Gcp.ts";
import { untilQuotaReset } from "../Google/Quota.ts";
import type { PlatformAnswer } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
import { RateLimited } from "../Refusal/RateLimited.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";

// What the YouTube Data API's refusals mean (developers.google.com/youtube/v3/docs/errors),
// by status and `errors[].reason`, never the message.

/** A failure as the SDK's, from an answer a hand-written request got (the uploads). */
export const failedOfAnswer = (answer: PlatformAnswer): Failed => {
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(answer.body));
  } catch {
    body = undefined;
  }
  return answered(
    answer.status,
    body,
    retryAfterMillis(answer, DateTime.toEpochMillis(DateTime.nowUnsafe())),
  );
};

type Answered = Extract<Failed, { readonly _tag: "Answered" }>;

/** The daily allowances YouTube counts: the project's quota, and what the channel may upload a day. */
export const dailyLimitCodes = {
  projectQuota: "quotaExceeded",
  accountUploads: "uploadLimitExceeded",
} as const;

const rateReasons: ReadonlySet<string> = new Set(["rateLimitExceeded", "userRateLimitExceeded"]);
const mediaReasons: ReadonlySet<string> = new Set(["invalidFilename", "mediaBodyRequired"]);

/** Whether Google refused the token itself: a 401 in its own error (but a channel missing), or `authError`. */
export const isTokenRefusal = (failed: Answered): boolean =>
  (failed.status === 401 && failed.own && failed.reason !== "youtubeSignupRequired") ||
  failed.reason === "authError";

/** Whether YouTube said the project's quota for the day is spent. */
export const isQuotaSpent = (failed: Failed): boolean =>
  failed._tag === "Answered" && failed.reason === dailyLimitCodes.projectQuota;

/**
 * A call's refusal:
 *
 * - 5xx: YouTube down, for now;
 * - `quotaExceeded`, `uploadLimitExceeded`: a day's allowance, until
 *   Pacific midnight;
 * - 429, `rateLimitExceeded`, `userRateLimitExceeded`: for as long as said;
 * - a 401 in Google's own error, or `authError`: the token. A 401 not in
 *   Google's error came from a server on the way: unavailable. A 403 for a
 *   permission (`insufficientPermissions`, `forbidden`) never marks the
 *   account: it refuses this call;
 * - a file's (`invalidFilename`, `mediaBodyRequired`): the file;
 * - anything else: what was sent (`invalidTitle`, `invalidTags`…), by its reason.
 */
export const refusalOf = (failed: Answered, now: DateTime.Utc): CallRefusal => {
  if (failed.status >= 500) return Unavailable.make({ code: `http${failed.status}` });
  if (
    failed.reason === dailyLimitCodes.projectQuota ||
    failed.reason === dailyLimitCodes.accountUploads
  ) {
    return RateLimited.make({
      code: failed.reason,
      retryAfterMillis: now.pipe(untilQuotaReset, Duration.toMillis),
    });
  }
  if (failed.status === 429 || (failed.reason !== null && rateReasons.has(failed.reason))) {
    return RateLimited.make({ code: null, retryAfterMillis: failed.retryAfterMillis });
  }
  if (isTokenRefusal(failed)) return TokenRefused.make();
  if (failed.status === 401) return Unavailable.make({ code: "http401" });
  const code = failed.reason ?? `http${failed.status}`;
  return failed.reason !== null && mediaReasons.has(failed.reason)
    ? MediaRefused.make({ code })
    : ContentRefused.make({ code });
};

/** A read's refusal: only the token's and the outages; anything else is YouTube unavailable for it, by its code. */
export const readRefusalOf = (
  failed: Failed,
  now: DateTime.Utc,
): Unavailable | RateLimited | TokenRefused => {
  if (failed._tag === "NoAnswer")
    return Unavailable.make({ code: failed.noAnswer.reason ?? "noAnswer" });
  if (failed._tag === "Unreadable") return Unavailable.make({ code: "unreadableAnswer" });
  const refusal = refusalOf(failed, now);
  return refusal._tag === "ContentRefused" || refusal._tag === "MediaRefused"
    ? Unavailable.make({ code: refusal.code })
    : refusal;
};

export const nowUtc = () => DateTime.nowUnsafe();
