/**
 * Maps what the generated client caught to the error the call gives back.
 * A `PealError` and any other `Error` (an abort, a body that is not JSON)
 * come back as they are. An error answer, whose body the client has read
 * and parsed into `cause`, becomes a `PealApiError`.
 */
export declare const toPealError: (cause: unknown, response: Response | undefined, request: Request | undefined) => Error;
