import { Credentials } from "@distilled.cloud/x/Credentials";
import { Retry } from "@distilled.cloud/x/Retry";
import * as Effect from "effect/Effect";
import * as HttpClientError from "effect/http/HttpClientError";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { NoAnswer } from "../PlatformHttp.ts";
import {
  matchHttpClientFailure,
  retryAfterOf,
  sdkClassStatus,
  sdkErrorFieldsOf,
  unsentNoAnswer,
} from "../SdkFailure.ts";
import { type Limits, withLimits, withSdk } from "../SdkHttp.ts";

// How the X adapters call the SDK (`@distilled.cloud/x`): under the
// account's access token, through `withSdk` (the guarded client, no span,
// no retry of the SDK's, each answer checked against X's OpenAPI shape).
// What failed is read as a status, X's problem kind and its rate limit
// headers, never X's words, which may quote the post.

/**
 * X's problem (`application/problem+json`): `type` names it under
 * `https://api.x.com/2/problems/`; `detail`, `title` and the errors'
 * messages may quote the post, so they are only searched for the few
 * refusals X names no other way, never kept. A problem may name the
 * parameter or field at fault, or the resource it is about.
 */
export const XProblem = Schema.Struct({
  type: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  detail: Schema.optional(Schema.String),
  parameter: Schema.optional(Schema.String),
  field: Schema.optional(Schema.String),
  resource_type: Schema.optional(Schema.String),
  errors: Schema.Struct({
    type: Schema.optional(Schema.String),
    message: Schema.optional(Schema.String),
    parameters: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  }).pipe(Schema.Array, Schema.optional),
});
export type XProblem = typeof XProblem.Type;

/** How an SDK call failed, as the adapters decide on it. */
export type Failed =
  /** No answer came back: never sent, or maybe landed. */
  | { readonly _tag: "NoAnswer"; readonly noAnswer: NoAnswer }
  /** X answered a failure: its status, its problem, the response's headers. */
  | {
      readonly _tag: "Answered";
      readonly status: number;
      readonly problem: XProblem;
      readonly headers: Readonly<Record<string, string>>;
    }
  /** A 2xx whose body is not X's documented shape. */
  | { readonly _tag: "Unreadable" };

const problemIn = (body: unknown): XProblem =>
  Option.getOrElse(Schema.decodeUnknownOption(XProblem)(body), () => ({}));

/** Reads what an SDK call failed with. */
const failedOf = (error: { readonly _tag: string }): Failed => {
  if (error instanceof HttpClientError.HttpClientError) {
    return matchHttpClientFailure(error, (status) => ({
      _tag: "Answered",
      status,
      problem: {},
      headers: {},
    }));
  }
  if (error._tag === "XParseError" || error._tag === "AnswerParseError")
    return { _tag: "Unreadable" };
  const fields = sdkErrorFieldsOf(error);
  const status =
    sdkClassStatus(error._tag) ??
    (error._tag === "UnknownXError" && typeof fields.status === "number"
      ? fields.status
      : undefined);
  if (status === undefined) {
    // The SDK could not make the request (its input, its configuration): nothing left.
    return { _tag: "NoAnswer", noAnswer: unsentNoAnswer };
  }
  const headers = { ...fields.headers };
  // Core reads `Retry-After` into `retryAfter`: kept as the header it came from.
  const retryMillis = retryAfterOf(error);
  if (retryMillis !== null && headers["retry-after"] === undefined) {
    headers["retry-after"] = String(Math.ceil(retryMillis / 1000));
  }
  return { _tag: "Answered", status, problem: problemIn(fields.body), headers };
};

/** The last part of the problem's type (`usage-capped`, `resource-not-found`), or none. */
export const kindOf = (problem: XProblem): string | null => {
  const kind = problem.type?.split("/").at(-1);
  return kind === undefined || kind === "" || kind === "about:blank" ? null : kind;
};

/** Whether X's own words say this (lower case): read to decide, never kept. */
export const says = (problem: XProblem, words: string): boolean =>
  [problem.detail, problem.title, ...(problem.errors ?? []).map(({ message }) => message)].some(
    (text) => (text ?? "").toLowerCase().includes(words),
  );

// X's rate limit windows: the endpoint's 15 minutes, and the 24-hour caps
// on posting per user and per app. Each says what is left and when it
// resets, in epoch seconds.
const windows = ["x-user-limit-24hour", "x-app-limit-24hour", "x-rate-limit"] as const;

/**
 * How long X asked to wait, in milliseconds: until the latest reset among
 * the windows it says are spent, then the endpoint's own reset, then
 * `Retry-After`.
 */
export const xRetryAfter = (
  headers: Readonly<Record<string, string>>,
  now: number,
): number | null => {
  const resetOf = (window: string) => {
    const value = headers[`${window}-reset`]?.trim();
    return value === undefined || !/^\d+$/u.test(value)
      ? null
      : Math.max(0, Number(value) * 1000 - now);
  };
  const spent = windows
    .filter((window) => headers[`${window}-remaining`]?.trim() === "0")
    .map(resetOf)
    .filter((wait): wait is number => wait !== null);
  if (spent.length > 0) return Math.max(...spent);
  const endpoint = resetOf("x-rate-limit");
  if (endpoint !== null) return endpoint;
  const after = Number(headers["retry-after"]);
  return Number.isFinite(after) && after >= 0 ? Math.round(after * 1000) : null;
};

/** Runs one SDK call under the account's access token, failing with how it failed. */
export const onX =
  (baseUrl: string, accessToken: string, limits: Partial<Limits> = {}) =>
  <A, E extends { readonly _tag: string }, R>(call: Effect.Effect<A, E, R>) =>
    call.pipe(
      withSdk(
        { credentials: Credentials, retry: Retry },
        { bearerToken: Redacted.make(accessToken), baseUrl },
      ),
      withLimits(limits),
      Effect.mapError(failedOf),
    );
