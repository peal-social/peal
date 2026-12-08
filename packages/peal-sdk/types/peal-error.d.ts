/**
 * What every error of a Peal call extends: `PealApiError` when the server
 * answered with an error status, `PealConnectionError` when no answer came,
 * and `PealTimeoutError` when none came in time.
 */
export declare abstract class PealError extends Error {
    /** The kind of error, as the API's envelope names it. */
    abstract readonly _tag: string;
    /** A stable code to branch on, such as `post_not_found`. */
    abstract readonly code: string;
    /**
     * The request as the client built it, with its `idempotency-key`. It is
     * not enumerable, so logging the error does not print your API key.
     */
    readonly request: Request | undefined;
    protected constructor(message: string, request: Request | undefined, options?: ErrorOptions);
}
