import { Credentials } from "@distilled.cloud/pinterest/Credentials";
import { Retry } from "@distilled.cloud/pinterest/Retry";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { CallRefusal } from "../Adapter.ts";
import { bodyAs, unanswered } from "../Exchange.ts";
import type { NoAnswer, PlatformAnswer, PlatformHttp } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
import { RateLimited } from "../Refusal/RateLimited.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import { sdkFailureOf } from "../SdkFailure.ts";
import { type Limits, withLimits, withSdk } from "../SdkHttp.ts";
import type { PinterestSettings } from "./PinterestSettings.ts";

// How the Pinterest adapters call the SDK (`@distilled.cloud/pinterest`,
// its REST API v5): under the account's access token, at the origin the
// settings name (Pinterest's, or its Sandbox's with `PINTEREST_SANDBOX`),
// through `withSdk` (the guarded client, no span, no retry of the SDK's,
// each answer checked against Pinterest's API description). Every refusal
// is a JSON object with a numeric `code` and a `message`, which may quote
// what was sent: only the code is kept.

/** How a Pinterest call failed, as the adapters decide on it. */
export type Failed =
  /** No answer came back: never sent, or maybe landed. */
  | { readonly _tag: "NoAnswer"; readonly noAnswer: NoAnswer }
  /**
   * Pinterest answered a failure: its status, its own numeric code (none
   * when the body is not Pinterest's JSON: a page of a server on the way),
   * and how long it asked to wait.
   */
  | {
      readonly _tag: "Answered";
      readonly status: number;
      readonly code: number | null;
      readonly retryAfterMillis: number | null;
    }
  /** A 2xx whose body is not Pinterest's documented shape. */
  | { readonly _tag: "Unreadable" };

const PinterestError = Schema.Struct({ code: Schema.Finite });
const decodePinterestError = Schema.decodeUnknownOption(PinterestError);

// The headers of the answer, which the SDK's errors keep.
const Headers = Schema.Struct({
  headers: Schema.optional(Schema.Record(Schema.String, Schema.String)),
});
const decodeHeaders = Schema.decodeUnknownOption(Headers);

/** How long a 429 asked to wait: `x-ratelimit-reset` (seconds to wait), which the SDK does not read, else `Retry-After`. */
const waitOf = (
  headers: Readonly<Record<string, string>>,
  retryAfterMillis: number | null,
): number | null => {
  const reset = Number(headers["x-ratelimit-reset"] ?? Number.NaN);
  return Number.isFinite(reset) && reset >= 0 ? Math.round(reset * 1000) : retryAfterMillis;
};

/** Reads what an SDK call failed with. */
export const failedOf = (cause: unknown): Failed => {
  const failure = sdkFailureOf(cause);
  if (failure._tag !== "Answered") return failure;
  const headers = Option.getOrUndefined(decodeHeaders(cause))?.headers ?? {};
  return {
    _tag: "Answered",
    status: failure.status,
    code: Option.getOrNull(Option.map(decodePinterestError(failure.body), ({ code }) => code)),
    retryAfterMillis: waitOf(headers, failure.retryAfterMillis),
  };
};

/** An answer to a call written by hand (the token endpoint, a delete) read as a failed SDK call is. */
export const failedOfAnswer = (answer: PlatformAnswer): Failed => {
  const after = Number(answer.headers["retry-after"] ?? Number.NaN);
  return {
    _tag: "Answered",
    status: answer.status,
    code: Option.getOrNull(Option.map(bodyAs(PinterestError)(answer), ({ code }) => code)),
    retryAfterMillis: waitOf(
      answer.headers,
      Number.isFinite(after) && after >= 0 ? Math.round(after * 1000) : null,
    ),
  };
};

/**
 * A Pin's analytics over a window, for these metrics.
 *
 * SDK gap: `getPinAnalytics` sends `metric_types` as one parameter per
 * metric (`metric_types=IMPRESSION&metric_types=SAVE`), where Pinterest's
 * description takes one comma-separated list (`explode: false`). This read
 * stays written by hand.
 */
export const pinAnalytics = (
  http: PlatformHttp["Service"],
  settings: PinterestSettings,
  accessToken: string,
  pinId: string,
  window: {
    readonly start_date: string;
    readonly end_date: string;
    readonly metric_types: ReadonlyArray<string>;
  },
) => {
  const url = new URL(`/v5/pins/${encodeURIComponent(pinId)}/analytics`, settings.api);
  url.search = new URLSearchParams({
    start_date: window.start_date,
    end_date: window.end_date,
    metric_types: window.metric_types.join(","),
  }).toString();
  return http.send({
    url,
    method: "GET",
    headers: { accept: "application/json", authorization: `Bearer ${accessToken}` },
    body: null,
  });
};

/** Runs one SDK call under the account's access token, failing with how it failed. */
export const onPinterest =
  (settings: PinterestSettings, accessToken: string, limits: Partial<Limits> = {}) =>
  <A, E, R>(call: Effect.Effect<A, E, R>) =>
    call.pipe(
      withSdk(
        { credentials: Credentials, retry: Retry },
        { accessToken: Redacted.make(accessToken), baseUrl: settings.api.origin },
      ),
      withLimits(limits),
      Effect.mapError(failedOf),
    );

/** Whether Pinterest itself refused the token: its own 401, not a page of a server on the way. */
export const tokenRefused = (failed: Failed): boolean =>
  failed._tag === "Answered" && failed.status === 401 && failed.code !== null;

/** Whether Pinterest itself said there is no such thing: its own 404. */
export const notFound = (failed: Failed): boolean =>
  failed._tag === "Answered" && failed.status === 404 && failed.code !== null;

/**
 * What a failed call means: no answer, or a 2xx in another shape,
 * unavailable; a 5xx Pinterest down; a 429 a rate limit (per user and per
 * minute with Standard access, per app and per day with Trial access); a
 * 401 in Pinterest's own JSON the token, expired or invalid; a 401 or 403
 * that is not Pinterest's a server on the way (unavailable); anything else
 * Pinterest refused what was sent (a board that is not the account's, a
 * field it does not take), kept as `pinterest<code>`.
 */
export const refusalOf = (failed: Failed, about: "media" | "pin"): CallRefusal => {
  if (failed._tag === "NoAnswer") return unanswered(failed.noAnswer);
  if (failed._tag === "Unreadable") return Unavailable.make({ code: "unreadableAnswer" });
  const { status, code } = failed;
  if (status >= 500) return Unavailable.make({ code: `http${status}` });
  if (status === 429)
    return RateLimited.make({ code: null, retryAfterMillis: failed.retryAfterMillis });
  if (code === null)
    return status === 401 || status === 403
      ? Unavailable.make({ code: `http${status}` })
      : ContentRefused.make({ code: `http${status}` });
  if (status === 401) return TokenRefused.make();
  return about === "media"
    ? MediaRefused.make({ code: `pinterest${code}` })
    : ContentRefused.make({ code: `pinterest${code}` });
};
