import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import { bodyAs, json, retryAfterMillis } from "../Exchange.ts";
import type { NoAnswer, PlatformAnswer, PlatformHttp } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
import { RateLimited } from "../Refusal/RateLimited.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";

// TikTok's API v2 (open.tiktokapis.com), as the sign-in, publishing, the
// creator read and the metrics speak to it. No SDK exists for it: these
// requests are Peal's, over `PlatformHttp`. Every answer but OAuth's
// carries an `error` object whose `code` is "ok" on success, whatever the
// HTTP status; its `message` may quote what was sent, so only the code is
// read. From the old server's `tiktok-api.ts` and `tiktok-refusal.ts`, and
// TikTok's "API v2 Error Handling" and each endpoint's reference.

/** The app the operator registered on TikTok for Developers, and where TikTok is. */
export interface TikTokSettings {
  readonly clientKey: string;
  readonly clientSecret: Redacted.Redacted<string>;
  /** The API's origin, which also issues tokens: `https://open.tiktokapis.com`. */
  readonly api: URL;
  /** The page the creator signs in and agrees on. */
  readonly authorization: URL;
  /**
   * The URL prefix the operator verified for the app at TikTok
   * (`TIKTOK_MEDIA_URL_PREFIX`): a file whose download address starts with
   * it is pulled by TikTok (videos, and photos, which TikTok only pulls).
   * None: videos go up in chunks, photo posts are refused.
   */
  readonly pullFrom: Option.Option<URL>;
  /** How long publishing waits on TikTok's processing; TikTok's guidance unless a test says. */
  readonly timing?: Partial<TikTokTiming>;
}

/** How long publishing waits on TikTok. */
export interface TikTokTiming {
  /** The first wait before reading a post's status, doubled each time up to `longestPoll`. */
  readonly firstPoll: Duration.Duration;
  readonly longestPoll: Duration.Duration;
  /** How long a post's processing is waited for before its outcome is left unknown. */
  readonly processingLimit: Duration.Duration;
  /** How long a public post's id is waited for once TikTok says it is published. */
  readonly idWait: Duration.Duration;
  /** The pause before a chunk TikTok did not answer is sent again. */
  readonly chunkPause: Duration.Duration;
}

export const defaultTiming: TikTokTiming = {
  firstPoll: Duration.seconds(3),
  longestPoll: Duration.minutes(1),
  // Inside the account's turn, which lasts 15 minutes at most.
  processingLimit: Duration.minutes(10),
  idWait: Duration.minutes(2),
  chunkPause: Duration.seconds(1),
};

export const tiktokHosts = {
  api: new URL("https://open.tiktokapis.com"),
  authorization: new URL("https://www.tiktok.com/v2/auth/authorize/"),
};

/** The error object of a v2 answer, read for its code only. */
const Envelope = Schema.Struct({
  error: Schema.optionalKey(Schema.Struct({ code: Schema.String })),
});

/** A v2 answer: its data, and its error object. */
export const tiktokAnswer = <A>(data: Schema.Codec<A, unknown>) =>
  Schema.Struct({
    data: Schema.optionalKey(data),
    error: Schema.optionalKey(Schema.Struct({ code: Schema.String })),
  });

// A code such as `access_token_invalid`, kept only when it is a plain identifier.
const identifier = /^[A-Za-z][\w.:-]{0,63}$/u;

/** The answer's error code, "ok" included, when the body is TikTok's and names a plain identifier. */
export const codeOf = (answer: PlatformAnswer): Option.Option<string> =>
  bodyAs(Envelope)(answer).pipe(
    Option.flatMap(({ error }) => Option.fromUndefinedOr(error?.code)),
    Option.filter((code) => identifier.test(code)),
  );

/** Whether an answer is a success: a 2xx whose error code is "ok". */
export const isOk = (answer: PlatformAnswer) =>
  answer.status >= 200 && answer.status < 300 && Option.contains(codeOf(answer), "ok");

/** The codes that say the access token is no good. */
const tokenRefusalCodes: ReadonlySet<string> = new Set(["access_token_invalid"]);

/** The codes that say the token lacks a scope the call needs: only reconnecting grants it. */
export const scopeRefusalCodes: ReadonlySet<string> = new Set([
  "scope_not_authorized",
  "scope_permission_missed",
]);

/** Whether an answer is TikTok refusing the token (its error name, or a 401 that names nothing). */
export const refusesToken = (answer: PlatformAnswer) => {
  const code = codeOf(answer);
  return (
    Option.exists(code, (named) => tokenRefusalCodes.has(named) || scopeRefusalCodes.has(named)) ||
    (answer.status === 401 && Option.isNone(code))
  );
};

// TikTok's posting caps last a day: the creator's posts, its count of
// creators who post through the app, a creator's pending uploads. Tried
// again an hour later.
const dailyCaps: ReadonlySet<string> = new Set([
  "reached_active_user_cap",
  "spam_risk_too_many_pending_share",
  "spam_risk_too_many_posts",
]);

/** A day's cap reached: try again in an hour. */
export const capped = () =>
  RateLimited.make({ code: null, retryAfterMillis: Duration.toMillis(Duration.hours(1)) });

/** How TikTok refuses a call, nothing having gone live. */
export type TikTokRefusal = TokenRefused | RateLimited | Unavailable | ContentRefused;

/**
 * What TikTok's refusal of a call means, by status and error name: the
 * token's; a rate limit or a cap of the day; TikTok down; an app not
 * audited yet (`appNotAudited`, which only its operator can change); else
 * the post refused under TikTok's code or `http<status>`. A 5xx on the call
 * that makes the post live is not decided here: it may have gone through.
 */
export const refusalOf = (answer: PlatformAnswer, now: number): TikTokRefusal => {
  const code = codeOf(answer);
  const named = Option.getOrElse(code, () => "");
  if (refusesToken(answer)) return TokenRefused.make();
  if (answer.status === 429 || named === "rate_limit_exceeded") {
    return RateLimited.make({ code: null, retryAfterMillis: retryAfterMillis(answer, now) });
  }
  if (answer.status >= 500) return Unavailable.make({ code: `http${answer.status}` });
  if (dailyCaps.has(named)) return capped();
  if (named === "unaudited_client_can_only_post_to_private_accounts")
    return ContentRefused.make({ code: "appNotAudited" });
  return ContentRefused.make({
    code: named === "" || named === "ok" ? `http${answer.status}` : named,
  });
};

// The media checks TikTok's processing fails on (`fail_reason`).
const mediaReasons: ReadonlySet<string> = new Set([
  "duration_check_failed",
  "file_format_check_failed",
  "frame_rate_check_failed",
  "picture_size_check_failed",
]);

// Failures TikTok says may pass if tried again: its own trouble, or a
// download of the media that did not finish within its hour.
const passingReasons: ReadonlySet<string> = new Set([
  "internal",
  "photo_pull_failed",
  "video_pull_failed",
]);

/**
 * Why a post TikTok processed failed, from its status's `fail_reason`
 * ("Get Post Status"). Nothing went live: each is a refusal.
 */
export const processingFailure = (reason: string | undefined) => {
  const named = reason !== undefined && identifier.test(reason) ? reason : "";
  if (mediaReasons.has(named)) return MediaRefused.make({ code: named });
  if (passingReasons.has(named)) return Unavailable.make({ code: named });
  // The creator removed Peal's access while TikTok processed the post.
  if (named === "auth_removed") return TokenRefused.make();
  if (named === "spam_risk_too_many_posts") return capped();
  return ContentRefused.make({ code: named === "" ? "publishFailed" : named });
};

/** A JSON POST to TikTok's API with the account's token. */
export const postJson = (
  http: typeof PlatformHttp.Service,
  settings: TikTokSettings,
  secret: Secret,
  path: string,
  body: unknown,
  options: { readonly query?: Readonly<Record<string, string>>; readonly maxBytes?: number } = {},
): Effect.Effect<PlatformAnswer, NoAnswer> => {
  const url = new URL(path, settings.api);
  if (options.query !== undefined) url.search = new URLSearchParams(options.query).toString();
  const sent = json(body);
  return http.send({
    url,
    method: "POST",
    headers: { ...sent.headers, authorization: `Bearer ${secret.accessToken}` },
    body: sent.body,
    ...(options.maxBytes === undefined ? {} : { maxBytes: options.maxBytes }),
  });
};
