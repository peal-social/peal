// The error of a call the server answered with an error status.
import { PealError } from "./peal-error.ts";
import type { JsonValue } from "./webhooks.ts";

/** What `PealApiError` is built from. */
export interface PealApiErrorDetails {
  readonly response: Response;
  readonly request: Request | undefined;
  /** The answer's body, when it was a JSON object. */
  readonly envelope: Readonly<Record<string, JsonValue>> | undefined;
  /** The answer's body as text: `""` when it had none. */
  readonly text: string;
}

/**
 * Names never copied from an envelope onto the error: the error's own
 * properties, and the names that would reach its prototype. `_tag`, `code`
 * and `requestId` are set apart, from the envelope when they are text.
 */
const reserved = new Set([
  "name",
  "message",
  "stack",
  "cause",
  "httpStatus",
  "request",
  "response",
  "headers",
  "text",
  "body",
  "constructor",
  "__proto__",
  "prototype",
  "_tag",
  "code",
  "requestId",
]);

const isText = (value: JsonValue | undefined): value is string =>
  typeof value === "string";

const textOf = (value: JsonValue | undefined): string | undefined =>
  isText(value) ? value : undefined;

/** Sets one of the error's own properties that logging leaves out. */
const hide = (
  error: PealApiError,
  key: "response" | "headers" | "text" | "body",
  value:
    | Response
    | Headers
    | string
    | Readonly<Record<string, JsonValue>>
    | undefined
) => {
  Object.defineProperty(error, key, {
    configurable: true,
    enumerable: false,
    value,
    writable: false,
  });
};

/**
 * The server answered with an error status. Each field of its error
 * envelope (`_tag`, `code`, `requestId`, `retryAfterSeconds`…) is an own
 * property, beside `httpStatus`. The envelope's `message` is the error's
 * message. A field called `name` is read from `body`, since `name` is the
 * class's name.
 */
export class PealApiError extends PealError {
  /** The envelope's `_tag`, else `ServiceUnavailable` for a 503, else `HttpError`. */
  readonly _tag: string;
  /** The envelope's `code`, else `service_unavailable` for a 503, else `http_<status>`. */
  readonly code: string;
  /** The answer's HTTP status. */
  readonly httpStatus: number;
  /** The envelope's `requestId`, else the answer's `x-request-id`. */
  declare readonly requestId?: string;
  /** The answer, its body already read. Not enumerable. */
  declare readonly response: Response;
  /** The answer's headers. Not enumerable. */
  declare readonly headers: Headers;
  /** The answer's body as text, `""` when it had none. Not enumerable. */
  declare readonly text: string;
  /** The answer's body as parsed, when it was a JSON object. Not enumerable. */
  declare readonly body: Readonly<Record<string, JsonValue>> | undefined;

  constructor(details: PealApiErrorDetails) {
    const { envelope, response } = details;
    const { status } = response;
    const unavailable = status === 503;

    super(
      textOf(envelope?.message) ?? `HTTP ${status}`,
      details.request,
      undefined
    );
    this.name = "PealApiError";
    this._tag =
      textOf(envelope?._tag) ??
      (unavailable ? "ServiceUnavailable" : "HttpError");
    this.code =
      textOf(envelope?.code) ??
      (unavailable ? "service_unavailable" : `http_${status}`);
    this.httpStatus = status;

    const requestId =
      textOf(envelope?.requestId) ??
      response.headers.get("x-request-id") ??
      undefined;

    if (requestId !== undefined) {
      Object.defineProperty(this, "requestId", {
        configurable: true,
        enumerable: true,
        value: requestId,
        writable: false,
      });
    }

    for (const [key, value] of Object.entries(envelope ?? {})) {
      // A name `Error` or `Object` already gives the error, such as
      // `toString`, stays in `body` only, so the error still prints.
      if (!reserved.has(key) && !(key in Error.prototype)) {
        Object.defineProperty(this, key, {
          configurable: true,
          enumerable: true,
          value,
          writable: false,
        });
      }
    }

    hide(this, "response", response);
    hide(this, "headers", response.headers);
    hide(this, "text", details.text);
    hide(this, "body", envelope);
  }
}
