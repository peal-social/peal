/** What the interceptor reads of a call: the path template of its operation. */
export interface RequestTarget {
    readonly url: string;
}
/**
 * Adds a random `idempotency-key` to a POST, PUT, PATCH or DELETE request
 * that has none, except a bulk import. A key the caller set, in any case,
 * is kept as it is.
 */
export declare const addIdempotencyKey: (request: Request, target: RequestTarget) => Request;
