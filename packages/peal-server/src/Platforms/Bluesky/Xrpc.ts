import { Credentials, type Session } from "@distilled.cloud/bluesky/Credentials";
import { Retry } from "@distilled.cloud/bluesky/Retry";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClientError from "effect/http/HttpClientError";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { NoAnswer } from "../PlatformHttp.ts";
import { type Limits, noAnswerOf, redirectOf, withLimits, withSdk } from "../SdkHttp.ts";

// How the Bluesky adapter calls the SDK (`@distilled.cloud/bluesky`): with
// the session Peal holds for the account (its PDS and the token in force,
// never the SDK's own sign-in, since Peal keeps and renews the tokens),
// through `withSdk` (the guarded client, no span, no retry of the SDK's,
// each answer checked against the Lexicon's shape). What failed is read
// as a status and an XRPC error name, never the platform's message.

/** How an XRPC call failed, as the adapter decides on it. */
export type Failed =
  /** No answer came back: never sent, or maybe landed. */
  | { readonly _tag: "NoAnswer"; readonly noAnswer: NoAnswer }
  /** The PDS answered a failure: its status and its XRPC error name. */
  | {
      readonly _tag: "Answered";
      readonly status: number;
      readonly name: string | null;
      readonly retryAfterMillis: number | null;
    }
  /** A 2xx whose body is not the Lexicon's shape. */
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

const XrpcBody = Schema.Struct({ error: Schema.String });

// The fields the SDK's failures carry: core's status classes the raw body,
// a Lexicon's typed error its status as `code`, the unknown error both.
// `optional`, not `optionalKey`: the SDK sets a field it has no value for to
// `undefined` (an unknown error without a code), which must not fail the read.
const Fields = Schema.Struct({
  status: Schema.optional(Schema.Finite),
  code: Schema.optional(Schema.Union([Schema.Finite, Schema.String])),
  body: Schema.optional(Schema.Unknown),
});

const decodeXrpcBody = Schema.decodeUnknownOption(XrpcBody);

const nameInBody = (fields: typeof Fields.Type): string | null =>
  Option.getOrNull(Option.map(decodeXrpcBody(fields.body), ({ error }) => error));

const retryAfterOf = (error: {
  readonly _tag: unknown;
  readonly retryAfter?: unknown;
}): number | null =>
  Predicate.hasProperty(error, "retryAfter") && Duration.isDuration(error.retryAfter)
    ? Duration.toMillis(error.retryAfter)
    : null;

/** Reads what an SDK call failed with. */
export const failedOf = (error: { readonly _tag: string }): Failed => {
  if (error instanceof HttpClientError.HttpClientError) {
    // A redirect, never followed (`SdkHttp`): answered with its status.
    const redirect = redirectOf(error);
    if (redirect !== undefined)
      return { _tag: "Answered", status: redirect.status, name: null, retryAfterMillis: null };
    // Anything but the transport's own `NoAnswer` failed before a request was made: nothing left.
    const noAnswer: NoAnswer = noAnswerOf(error) ?? {
      _tag: "NoAnswer",
      sent: "unsent",
      reason: null,
    };
    return { _tag: "NoAnswer", noAnswer };
  }
  if (error._tag === "BlueskyParseError") return { _tag: "Unreadable" };
  const none: typeof Fields.Type = {};
  const fields = Option.getOrElse(Schema.decodeUnknownOption(Fields)(error), () => none);
  const classStatus = statusOfClass.get(error._tag);
  if (classStatus !== undefined) {
    return {
      _tag: "Answered",
      status: classStatus,
      name: nameInBody(fields),
      retryAfterMillis: retryAfterOf(error),
    };
  }
  if (error._tag === "UnknownBlueskyError") {
    return {
      _tag: "Answered",
      status: fields.status ?? 0,
      name: Predicate.isString(fields.code) ? fields.code : nameInBody(fields),
      retryAfterMillis: null,
    };
  }
  if (Predicate.isNumber(fields.code)) {
    // A Lexicon's typed error: its class is the XRPC name (`XrpcNotFound` for `NotFound`). The SDK
    // leaves its `code` at 0 (at 4a00df6): XRPC answers a named error 400, so 0 reads as 400.
    const status = fields.code === 0 ? 400 : fields.code;
    return {
      _tag: "Answered",
      status,
      name: error._tag.replace(/^Xrpc/u, ""),
      retryAfterMillis: null,
    };
  }
  // The SDK could not make the request (its input, its configuration): nothing left.
  return { _tag: "NoAnswer", noAnswer: { _tag: "NoAnswer", sent: "unsent", reason: null } };
};

/** The session a call is made under: the account's PDS and a token, or none (a sign-in). */
export const sessionOf = (service: string, token: string | null): Session =>
  token === null ? { service } : { service, accessJwt: Redacted.make(token) };

/** Runs one SDK call under `session`, failing with how it failed. */
export const xrpc =
  (session: Session, limits: Partial<Limits> = {}) =>
  <A, E extends { readonly _tag: string }, R>(call: Effect.Effect<A, E, R>) =>
    call.pipe(
      withSdk({ credentials: Credentials, retry: Retry }, session),
      withLimits(limits),
      Effect.mapError(failedOf),
    );

/** A token the SDK may give as `Redacted`, as Peal seals it. */
export const reveal = (value: string | Redacted.Redacted<string>): string =>
  Predicate.isString(value) ? value : Redacted.value(value);
