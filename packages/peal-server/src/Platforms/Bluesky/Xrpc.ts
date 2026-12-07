import { Credentials, type Session } from "@distilled.cloud/bluesky/Credentials";
import { Retry } from "@distilled.cloud/bluesky/Retry";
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

const XrpcBody = Schema.Struct({ error: Schema.String });

const nameInBody = (body: unknown): string | null =>
  Option.getOrNull(Option.map(Schema.decodeUnknownOption(XrpcBody)(body), ({ error }) => error));

/** Reads what an SDK call failed with. */
const failedOf = (error: { readonly _tag: string }): Failed => {
  if (error instanceof HttpClientError.HttpClientError) {
    return matchHttpClientFailure(error, (status) => ({
      _tag: "Answered",
      status,
      name: null,
      retryAfterMillis: null,
    }));
  }
  if (error._tag === "BlueskyParseError") return { _tag: "Unreadable" };
  const fields = sdkErrorFieldsOf(error);
  const classStatus = sdkClassStatus(error._tag);
  if (classStatus !== undefined) {
    return {
      _tag: "Answered",
      status: classStatus,
      name: nameInBody(fields.body),
      retryAfterMillis: retryAfterOf(error),
    };
  }
  if (error._tag === "UnknownBlueskyError") {
    return {
      _tag: "Answered",
      status: typeof fields.status === "number" ? fields.status : 0,
      name: typeof fields.code === "string" ? fields.code : nameInBody(fields.body),
      retryAfterMillis: null,
    };
  }
  if (typeof fields.code === "number") {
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
  return { _tag: "NoAnswer", noAnswer: unsentNoAnswer };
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
  typeof value === "string" ? value : Redacted.value(value);
