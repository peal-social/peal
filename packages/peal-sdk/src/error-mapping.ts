// The error interceptor of `createPeal`'s client: what a failed call gives
// back, on the `{ error }` path and thrown with `throwOnError` alike.
import { PealApiError } from "./peal-api-error.ts";
import type { JsonValue } from "./webhooks.ts";

const isText = (value: unknown): value is string => typeof value === "string";

const isRecord = (
  value: unknown
): value is Readonly<Record<string, JsonValue>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Maps what the generated client caught to the error the call gives back.
 * An `Error` comes back as it is: a `PealError` from the fetch, an abort of
 * the caller's, a body that is not JSON, a hook's error. An error answer,
 * whose body the client has read and parsed into `cause`, becomes a
 * `PealApiError`.
 */
export const toPealError = (
  cause: unknown,
  response: Response | undefined,
  request: Request | undefined
): Error => {
  if (cause instanceof Error) {
    return cause;
  }

  if (response !== undefined && !response.ok) {
    const envelope = isRecord(cause) ? cause : undefined;
    const text = isText(cause) ? cause : (JSON.stringify(cause) ?? "");

    return new PealApiError({ envelope, request, response, text });
  }

  return new Error("The request failed.", { cause });
};
