// The error interceptor of `createPeal`'s client: what a failed call gives
// back, on the `{ error }` path and thrown with `throwOnError` alike.
import { PealApiError } from "./peal-api-error.ts";
import { PealError } from "./peal-error.ts";
import { PealTimeoutError } from "./peal-timeout-error.ts";
import { clientTimeoutOf } from "./retry.ts";
import type { JsonValue } from "./webhooks.ts";

const isText = (value: unknown): value is string => typeof value === "string";

const isRecord = (
  value: unknown
): value is Readonly<Record<string, JsonValue>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Maps what the generated client caught to the error the call gives back.
 * A `PealError` comes back as it is. Another `Error` becomes a
 * `PealTimeoutError` when the client's own timer cut the answer's body
 * short; otherwise (an abort of the caller's, a body that is not JSON) it
 * comes back as it is. An error answer, whose body the client has read and
 * parsed into `cause`, becomes a `PealApiError`.
 */
export const toPealError = (
  cause: unknown,
  response: Response | undefined,
  request: Request | undefined
): Error => {
  if (cause instanceof PealError) {
    return cause;
  }

  if (cause instanceof Error) {
    const timeoutMs = clientTimeoutOf(request);

    return timeoutMs === undefined
      ? cause
      : new PealTimeoutError(request, timeoutMs, cause);
  }

  if (response !== undefined && !response.ok) {
    const envelope = isRecord(cause) ? cause : undefined;
    const text = isText(cause) ? cause : (JSON.stringify(cause) ?? "");

    return new PealApiError({ envelope, request, response, text });
  }

  return new Error("The request failed.", { cause });
};
