// The error a Peal call gives back when sending it failed.

/**
 * What every error that came from sending a call extends: `PealApiError`
 * when the server answered with an error status, `PealConnectionError`
 * when no answer came, and `PealTimeoutError` when none came in time. A
 * call that fails before anything is sent (no API key, a refused path
 * value), a caller's own abort and an error thrown by a hook come back as
 * they are.
 */
export abstract class PealError extends Error {
  /** The kind of error, as the API's envelope names it. */
  abstract readonly _tag: string;
  /** A stable code to branch on, such as `post_not_found`. */
  abstract readonly code: string;

  // Held in a private field and read through a getter, so no way of
  // logging the error, `util.inspect` with hidden fields included, prints
  // the request's `authorization` header.
  readonly #request: Request | undefined;

  protected constructor(
    message: string,
    request: Request | undefined,
    options?: { readonly cause?: unknown }
  ) {
    super(message, options);
    this.name = "PealError";
    // As on any `Error`, the name is not listed among the error's fields;
    // a subclass setting its own keeps it so.
    Object.defineProperty(this, "name", { enumerable: false });
    this.#request = request;
  }

  /**
   * The request as the client built it, with its `idempotency-key`.
   * Logging the error does not print it, so your API key stays out of logs.
   */
  get request(): Request | undefined {
    return this.#request;
  }
}
