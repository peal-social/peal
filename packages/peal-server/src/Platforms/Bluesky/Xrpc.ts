import { Credentials, type Session } from "@distilled.cloud/bluesky/Credentials";
import * as Retry from "@distilled.cloud/bluesky/Retry";
import * as ResponseValidation from "@distilled.cloud/core/response-validation";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClientError from "effect/http/HttpClientError";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { NoAnswer } from "../PlatformHttp.ts";
import { type ClientLimits, noAnswerOf, onPlatform } from "../PlatformClient.ts";

// How the Bluesky adapter calls the SDK (`@distilled.cloud/bluesky`): with
// the session Peal holds for the account (its PDS and the token in force,
// never the SDK's own sign-in, since Peal keeps and renews the tokens), on
// the platform client (the outbound guard, no span), with no retry of the
// SDK's (a write that lost its answer is the adapter's to look up), and
// with each answer checked against the Lexicon's shape. What failed is read
// as a status and an XRPC error name, never the platform's message.

/** How an XRPC call failed, as the adapter decides on it. */
export type Failed =
  /** No answer came back: never sent, or maybe landed. */
  | { readonly _tag: "NoAnswer"; readonly noAnswer: NoAnswer }
  /** The PDS answered a failure: its status and its XRPC error name. */
  | { readonly _tag: "Answered"; readonly status: number; readonly name: string | null; readonly retryAfterMillis: number | null }
  /** A 2xx whose body is not the Lexicon's shape. */
  | { readonly _tag: "Unreadable" };

// The status of each of core's classes for a failed response.
const statusOfClass: Readonly<Record<string, number>> = {
  BadRequest: 400,
  Unauthorized: 401,
  Forbidden: 403,
  NotFound: 404,
  Conflict: 409,
  UnprocessableEntity: 422,
  Locked: 423,
  TooManyRequests: 429,
  InternalServerError: 500,
  BadGateway: 502,
  ServiceUnavailable: 503,
  GatewayTimeout: 504,
};

const XrpcBody = Schema.Struct({ error: Schema.String });

// The fields the SDK's failures carry: core's status classes the raw body,
// a Lexicon's typed error its status as `code`, the unknown error both.
const Fields = Schema.Struct({
  status: Schema.optionalKey(Schema.Number),
  code: Schema.optionalKey(Schema.Union([Schema.Number, Schema.String])),
  body: Schema.optionalKey(Schema.Unknown),
});

const nameInBody = (body: unknown): string | null =>
  Option.getOrNull(Option.map(Schema.decodeUnknownOption(XrpcBody)(body), ({ error }) => error));

const retryAfterOf = (error: object): number | null =>
  Predicate.hasProperty(error, "retryAfter") && Duration.isDuration(error.retryAfter)
    ? Duration.toMillis(error.retryAfter)
    : null;

/** Reads what an SDK call failed with. */
export const failedOf = (error: { readonly _tag: string }): Failed => {
  if (error instanceof HttpClientError.HttpClientError) return { _tag: "NoAnswer", noAnswer: noAnswerOf(error) };
  if (error._tag === "BlueskyParseError") return { _tag: "Unreadable" };
  const none: typeof Fields.Type = {};
  const fields = Option.getOrElse(Schema.decodeUnknownOption(Fields)(error), () => none);
  const classStatus = statusOfClass[error._tag];
  if (classStatus !== undefined) {
    return { _tag: "Answered", status: classStatus, name: nameInBody(fields.body), retryAfterMillis: retryAfterOf(error) };
  }
  if (error._tag === "UnknownBlueskyError") {
    return {
      _tag: "Answered",
      status: fields.status ?? 0,
      name: typeof fields.code === "string" ? fields.code : nameInBody(fields.body),
      retryAfterMillis: null,
    };
  }
  if (typeof fields.code === "number") {
    // A Lexicon's typed error: its class is the XRPC name (`XrpcNotFound` for `NotFound`).
    return { _tag: "Answered", status: fields.code, name: error._tag.replace(/^Xrpc/u, ""), retryAfterMillis: null };
  }
  // The SDK could not make the request (its input, its configuration): nothing left.
  return { _tag: "NoAnswer", noAnswer: { _tag: "NoAnswer", sent: "unsent", reason: null } };
};

/** The session a call is made under: the account's PDS and a token, or none (a sign-in). */
export const sessionOf = (service: string, token: string | null): Session =>
  token === null ? { service } : { service, accessJwt: Redacted.make(token) };

/** Runs one SDK call under `session`, failing with how it failed. */
export const xrpc =
  (session: Session, limits: ClientLimits = {}) =>
  <A, E extends { readonly _tag: string }, R>(call: Effect.Effect<A, E, R>) =>
    call.pipe(
      Effect.provideService(Credentials, Effect.succeed(session)),
      Retry.none,
      Effect.provide(ResponseValidation.additionalProperties),
      onPlatform(limits),
      Effect.mapError(failedOf),
    );

/** A token the SDK may give as `Redacted`, as Peal seals it. */
export const reveal = (value: string | Redacted.Redacted<string>): string =>
  typeof value === "string" ? value : Redacted.value(value);
