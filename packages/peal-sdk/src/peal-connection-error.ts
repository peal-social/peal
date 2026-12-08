// The error of a call that got no answer.
import { PealError } from "./peal-error.ts";

/**
 * The request got no answer: the name did not resolve, the connection was
 * refused or reset, or TLS failed. `cause` is the runtime's own error.
 */
export class PealConnectionError extends PealError {
  readonly _tag: string = "ConnectionError";
  readonly code: string = "connection_error";

  constructor(request: Request, cause: unknown) {
    super(`Could not reach ${new URL(request.url).origin}.`, request, {
      cause,
    });
    this.name = "PealConnectionError";
  }
}
