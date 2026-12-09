// The error of a call whose answer did not come in time.
import { PealError } from "./peal-error.ts";

/**
 * An attempt ran past the client's `timeoutMs`. The server may still be
 * working on the request, so read before sending a change again. A signal
 * of your own that fires gives back its own reason instead.
 */
export class PealTimeoutError extends PealError {
  readonly _tag: string = "TimeoutError";
  readonly code: string = "timeout";
  /** The limit the attempt ran past, in milliseconds. */
  readonly timeoutMs: number;

  constructor(request: Request | undefined, timeoutMs: number, cause: unknown) {
    super(
      `No answer within ${timeoutMs} ms. The server may still be working on the request.`,
      request,
      { cause }
    );
    this.name = "PealTimeoutError";
    this.timeoutMs = timeoutMs;
  }
}
