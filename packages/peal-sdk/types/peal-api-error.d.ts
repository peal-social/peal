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
 * The server answered with an error status. Each field of its error
 * envelope (`_tag`, `code`, `requestId`, `retryAfterSeconds`…) is an own
 * property, beside `httpStatus`. The envelope's `message` is the error's
 * message. A field called `name` is read from `body`, since `name` is the
 * class's name.
 */
export declare class PealApiError extends PealError {
    /** The envelope's `_tag`, else `ServiceUnavailable` for a 503, else `HttpError`. */
    readonly _tag: string;
    /** The envelope's `code`, else `service_unavailable` for a 503, else `http_<status>`. */
    readonly code: string;
    /** The answer's HTTP status. */
    readonly httpStatus: number;
    /** The envelope's `requestId`, else the answer's `x-request-id`. */
    readonly requestId?: string;
    /** The answer, its body already read. Not enumerable. */
    readonly response: Response;
    /** The answer's headers. Not enumerable. */
    readonly headers: Headers;
    /** The answer's body as text, `""` when it had none. Not enumerable. */
    readonly text: string;
    /** The answer's body as parsed, when it was a JSON object. Not enumerable. */
    readonly body: Readonly<Record<string, JsonValue>> | undefined;
    constructor(details: PealApiErrorDetails);
}
