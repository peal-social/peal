import * as Duration from "effect/Duration";
import * as HttpClientError from "effect/http/HttpClientError";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { NoAnswer } from "./PlatformHttp.ts";
import { noAnswerOf, redirectOf } from "./SdkHttp.ts";

// How a `@distilled.cloud` SDK call failed, as an adapter decides on it:
// no answer (never sent, or maybe landed), an answer with a status and the
// platform's body (where its error's name or number is read, never its
// message), or a 2xx the SDK could not read. Core's status classes carry
// the body; an SDK's `Unknown<Sdk>Error` its status, code and body; its
// `<Sdk>ParseError` a 2xx in another shape.

export type SdkFailure =
  | { readonly _tag: "NoAnswer"; readonly noAnswer: NoAnswer }
  | {
      readonly _tag: "Answered";
      readonly status: number;
      /** The SDK's own code where it read one (Slack's slug, Discord's number); null otherwise. */
      readonly code: string | null;
      readonly body: unknown;
      readonly retryAfterMillis: number | null;
    }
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

// `optional`: the SDKs set a field they have no value for to `undefined`.
const Fields = Schema.Struct({
  status: Schema.optional(Schema.Finite),
  code: Schema.optional(Schema.Union([Schema.Finite, Schema.String])),
  body: Schema.optional(Schema.Unknown),
});

const retryAfterOf = (error: {
  readonly _tag: unknown;
  readonly retryAfter?: unknown;
}): number | null =>
  Predicate.hasProperty(error, "retryAfter") && Duration.isDuration(error.retryAfter)
    ? Duration.toMillis(error.retryAfter)
    : null;

const unsent: SdkFailure = {
  _tag: "NoAnswer",
  noAnswer: { _tag: "NoAnswer", sent: "unsent", reason: null },
};

/** Reads what an SDK call failed with. Anything the SDK raised before a request left is `unsent`. */
export const sdkFailureOf = (cause: unknown): SdkFailure => {
  if (cause instanceof HttpClientError.HttpClientError) {
    // A redirect, never followed: answered with its status.
    const redirect = redirectOf(cause);
    if (redirect !== undefined)
      return {
        _tag: "Answered",
        status: redirect.status,
        code: null,
        body: null,
        retryAfterMillis: null,
      };
    // Anything but the transport's own `NoAnswer` failed before a request was made: nothing left.
    const noAnswer = noAnswerOf(cause);
    return noAnswer === undefined ? unsent : { _tag: "NoAnswer", noAnswer };
  }
  if (!Predicate.hasProperty(cause, "_tag") || !Predicate.isString(cause._tag)) return unsent;
  const tag = cause._tag;
  if (tag.endsWith("ParseError")) return { _tag: "Unreadable" };
  const fields = Option.getOrElse(
    Schema.decodeUnknownOption(Fields)(cause),
    (): typeof Fields.Type => ({}),
  );
  const classStatus = statusOfClass.get(tag);
  const code = fields.code === undefined ? null : String(fields.code);
  if (classStatus !== undefined) {
    return {
      _tag: "Answered",
      status: classStatus,
      code,
      body: fields.body,
      retryAfterMillis: retryAfterOf(cause),
    };
  }
  if (fields.status !== undefined) {
    return {
      _tag: "Answered",
      status: fields.status,
      code,
      body: fields.body,
      retryAfterMillis: retryAfterOf(cause),
    };
  }
  // The SDK's own typed error with a code but no status (Slack's `SlackError`): an answer of 200.
  if (code !== null)
    return {
      _tag: "Answered",
      status: 200,
      code,
      body: fields.body,
      retryAfterMillis: retryAfterOf(cause),
    };
  return unsent;
};
