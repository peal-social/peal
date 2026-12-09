/**
 * Maps what the generated client caught to the error the call gives back.
 * An `Error` comes back as it is: a `PealError` from the fetch, an abort of
 * the caller's, a body that is not JSON, a hook's error. An error answer,
 * whose body the client has read and parsed into `cause`, becomes a
 * `PealApiError`.
 */
export declare const toPealError: (cause: unknown, response: Response | undefined, request: Request | undefined) => Error;
