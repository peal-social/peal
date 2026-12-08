/**
 * Maps what the generated client caught to the error the call gives back.
 * A `PealError` comes back as it is. Another `Error` becomes a
 * `PealTimeoutError` when the client's own timer cut the answer's body
 * short; otherwise (an abort of the caller's, a body that is not JSON) it
 * comes back as it is. An error answer, whose body the client has read and
 * parsed into `cause`, becomes a `PealApiError`.
 */
export declare const toPealError: (cause: unknown, response: Response | undefined, request: Request | undefined) => Error;
