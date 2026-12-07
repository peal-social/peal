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

/** HTTP status for a core distilled SDK error class name, if recognized. */
export const sdkClassStatus = (tag: string): number | undefined => statusOfClass[tag];

// `optional`: the SDKs set a field they have no value for to `undefined`.
// `status` accepts string too because some typed SDK errors carry a status name (`NOT_FOUND`).
const Fields = Schema.Struct({
  status: Schema.optional(Schema.Union([Schema.Number, Schema.String])),
  code: Schema.optional(Schema.Union([Schema.Number, Schema.String])),
  body: Schema.optional(Schema.Unknown),
  headers: Schema.optional(Schema.Record(Schema.String, Schema.String)),
});
const decodeFields = Schema.decodeUnknownOption(Fields);

/** Reads the optional `status`, `code`, `body`, and `headers` fields carried by a distilled SDK error. */
export const sdkErrorFieldsOf = (error: unknown): typeof Fields.Type =>
  Option.getOrElse(decodeFields(error), (): typeof Fields.Type => ({}));

/** Reads `retryAfter` duration in milliseconds from a distilled SDK error, if present. */
export const retryAfterOf = (error: object): number | null =>
  Predicate.hasProperty(error, "retryAfter") && Duration.isDuration(error.retryAfter)
    ? Duration.toMillis(error.retryAfter)
    : null;

/** Transport failure meaning nothing left the server. */
export const unsentNoAnswer: NoAnswer = { _tag: "NoAnswer", sent: "unsent", reason: null };

const unsent: SdkFailure = { _tag: "NoAnswer", noAnswer: unsentNoAnswer };

/** Classifies an `HttpClientError` raised by an SDK call into a non-followed redirect or a `NoAnswer`. */
export const matchHttpClientFailure = <A>(
  error: HttpClientError.HttpClientError,
  onRedirect: (status: number) => A,
): A | { readonly _tag: "NoAnswer"; readonly noAnswer: NoAnswer } => {
  const redirect = redirectOf(error);
  if (redirect !== undefined) return onRedirect(redirect.status);
  return { _tag: "NoAnswer", noAnswer: noAnswerOf(error) ?? unsentNoAnswer };
};

/** Reads what an SDK call failed with. Anything the SDK raised before a request left is `unsent`. */
export const sdkFailureOf = (error: unknown): SdkFailure => {
  if (error instanceof HttpClientError.HttpClientError) {
    return matchHttpClientFailure(error, (status) => ({
      _tag: "Answered",
      status,
      code: null,
      body: null,
      retryAfterMillis: null,
    }));
  }
  if (!Predicate.hasProperty(error, "_tag") || typeof error._tag !== "string") return unsent;
  const tag = error._tag;
  if (tag.endsWith("ParseError")) return { _tag: "Unreadable" };
  const fields = sdkErrorFieldsOf(error);
  const code = fields.code === undefined ? null : String(fields.code);
  // Core status class, explicit numeric status, or SDK typed error with a code but no status (200).
  const status =
    sdkClassStatus(tag) ??
    (typeof fields.status === "number" ? fields.status : code !== null ? 200 : undefined);
  if (status === undefined) return unsent;
  return {
    _tag: "Answered",
    status,
    code,
    body: fields.body,
    retryAfterMillis: retryAfterOf(error),
  };
};
