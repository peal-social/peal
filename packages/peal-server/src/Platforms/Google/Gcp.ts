import { Credentials } from "@distilled.cloud/gcp/Credentials";
import { Retry } from "@distilled.cloud/gcp/Retry";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { NoAnswer } from "../PlatformHttp.ts";
import { type Limits, noAnswerOf, redirectOf, withLimits, withSdk } from "../SdkHttp.ts";

// How the Google adapters (YouTube, Business Profile, Google Ads) call
// `@distilled.cloud/gcp`, one service by path: with the access token Peal
// holds for the account (never the SDK's own providers, which would keep a
// token of their own), through `withSdk` (the guarded client, no span, no
// retry of the SDK's, each answer checked against the service's shape).
// What failed is read as a status and Google's own names for it, never
// its message, which may quote what was sent.

/** How a Google call failed, as the adapters decide on it. */
export type Failed =
  /** No answer came back: never sent, or maybe landed. */
  | { readonly _tag: "NoAnswer"; readonly noAnswer: NoAnswer }
  /**
   * Google answered a failure: its HTTP status, the envelope's `status`
   * (`UNAUTHENTICATED`, `NOT_FOUND`…), the first `errors[].reason`
   * (`quotaExceeded`, `commentsDisabled`…), the `details`' reasons and
   * validation codes, and how long it asked to wait.
   */
  | {
      readonly _tag: "Answered";
      readonly status: number;
      readonly name: string | null;
      readonly reason: string | null;
      readonly reasons: ReadonlyArray<string>;
      readonly codes: ReadonlyArray<number>;
      readonly fields: ReadonlyArray<string>;
      readonly retryAfterMillis: number | null;
      /** Whether the body was Google's JSON error, not a page of a server on the way. */
      readonly own: boolean;
      readonly body: unknown;
    }
  /** A 2xx whose body is not the documented shape. */
  | { readonly _tag: "Unreadable" };

// The status of each of core's classes for a failed response.
const statusOfClass: ReadonlyMap<string, number> = new Map([
  ["BadRequest", 400],
  ["Unauthorized", 401],
  ["Forbidden", 403],
  ["NotFound", 404],
  ["Conflict", 409],
  ["UnprocessableEntity", 422],
  ["Locked", 423],
  ["TooManyRequests", 429],
  ["InternalServerError", 500],
  ["BadGateway", 502],
  ["ServiceUnavailable", 503],
  ["GatewayTimeout", 504],
]);

/**
 * Google's error envelope (`{ error: { code, status, errors, details } }`),
 * as its APIs write it: `errors[].reason` names the Data API's errors,
 * `details[]` an `ErrorInfo`'s `reason` or a validation error's numeric
 * codes and the request field they are about. Never the message.
 */
const Envelope = Schema.Struct({
  error: Schema.Struct({
    status: Schema.optional(Schema.String),
    errors: Schema.Struct({ reason: Schema.optional(Schema.String) }).pipe(
      Schema.Array,
      Schema.optional,
    ),
    details: Schema.Struct({
      reason: Schema.optional(Schema.String),
      errorDetails: Schema.Struct({
        code: Schema.optional(Schema.Finite),
        field: Schema.optional(Schema.String),
      }).pipe(Schema.Array, Schema.optional),
    }).pipe(Schema.Array, Schema.optional),
  }),
});
const envelopeOf = Schema.decodeUnknownOption(Envelope);

// The fields the SDK's failures carry: core's status classes the body, the
// unknown error its status and code.
// A typed error's `status` is the envelope's name (`NOT_FOUND`), the unknown error's the HTTP status.
const Fields = Schema.Struct({
  status: Schema.optional(Schema.Union([Schema.Finite, Schema.String])),
  body: Schema.optional(Schema.Unknown),
});

const retryAfterOf = (error: {
  readonly _tag: unknown;
  readonly retryAfter?: unknown;
}): number | null =>
  Predicate.hasProperty(error, "retryAfter") && Duration.isDuration(error.retryAfter)
    ? Duration.toMillis(error.retryAfter)
    : null;

/** What Google said in a failed answer's body: its names, never its words. */
export const answered = (
  status: number,
  body: unknown,
  retryAfterMillis: number | null,
): Failed => {
  const envelope = envelopeOf(body);
  const error = Option.getOrUndefined(envelope)?.error;
  const details = error?.details ?? [];
  const invalid = details.flatMap((detail) => detail.errorDetails ?? []);
  return {
    _tag: "Answered",
    status,
    name: error?.status ?? null,
    reason: error?.errors?.find((each) => each.reason !== undefined)?.reason ?? null,
    reasons: details.flatMap((detail) => (detail.reason === undefined ? [] : [detail.reason])),
    codes: invalid.flatMap((each) => (each.code === undefined ? [] : [each.code])),
    fields: invalid.flatMap((each) => (each.field === undefined ? [] : [each.field])),
    retryAfterMillis,
    own: Option.isSome(envelope),
    body,
  };
};

/** Reads what a GCP SDK call failed with. */
export const failedOf = (error: { readonly _tag: string }): Failed => {
  if (error instanceof HttpClientError.HttpClientError) {
    // A redirect, never followed (`SdkHttp`): answered with its status.
    const redirect = redirectOf(error);
    if (redirect !== undefined) return answered(redirect.status, undefined, null);
    // Anything but the transport's own `NoAnswer` failed before a request was made: nothing left.
    const noAnswer: NoAnswer = noAnswerOf(error) ?? {
      _tag: "NoAnswer",
      sent: "unsent",
      reason: null,
    };
    return { _tag: "NoAnswer", noAnswer };
  }
  if (error._tag === "GCPParseError") return { _tag: "Unreadable" };
  const none: typeof Fields.Type = {};
  const fields = Option.getOrElse(Schema.decodeUnknownOption(Fields)(error), () => none);
  const classStatus = statusOfClass.get(error._tag);
  if (classStatus !== undefined) return answered(classStatus, fields.body, retryAfterOf(error));
  if (error._tag === "UnknownGCPError")
    return answered(typeof fields.status === "number" ? fields.status : 0, fields.body, null);
  // The SDK could not make the request (its input, the credentials): nothing left.
  return { _tag: "NoAnswer", noAnswer: { _tag: "NoAnswer", sent: "unsent", reason: null } };
};

/**
 * Runs one GCP SDK call with `accessToken`, failing with how it failed.
 * `headers` adds what the service takes besides its declared input (Google
 * Ads' `developer-token`), on this call only.
 */
export const google =
  (
    accessToken: string,
    limits: Partial<Limits> = {},
    headers: Readonly<Record<string, string>> = {},
  ) =>
  <A, E extends { readonly _tag: string }, R>(call: Effect.Effect<A, E, R>) =>
    call.pipe(
      // Inside `withSdk`, so the client it gives is the one changed.
      Object.keys(headers).length === 0
        ? (same) => same
        : Effect.updateService(HttpClient.HttpClient, (client) =>
            HttpClient.mapRequest(client, HttpClientRequest.setHeaders(headers)),
          ),
      withSdk(
        { credentials: Credentials, retry: Retry },
        { accessToken: Redacted.make(accessToken) },
      ),
      withLimits(limits),
      Effect.mapError(failedOf),
    );
