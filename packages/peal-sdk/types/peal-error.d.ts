/**
 * What every error that came from sending a call extends: `PealApiError`
 * when the server answered with an error status, `PealConnectionError`
 * when no answer came, and `PealTimeoutError` when none came in time. A
 * call that fails before anything is sent (no API key, a refused path
 * value), a caller's own abort and an error thrown by a hook come back as
 * they are.
 */
export declare abstract class PealError extends Error {
    #private;
    /** The kind of error, as the API's envelope names it. */
    abstract readonly _tag: string;
    /** A stable code to branch on, such as `post_not_found`. */
    abstract readonly code: string;
    protected constructor(message: string, request: Request | undefined, options?: {
        readonly cause?: unknown;
    });
    /**
     * The request as the client built it, with its `idempotency-key`.
     * Logging the error does not print it, so your API key stays out of logs.
     */
    get request(): Request | undefined;
}
