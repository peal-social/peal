/** What the interceptor reads of a call: the path template of its operation. */
export interface RequestTarget {
    readonly url: string;
}
/**
 * Adds a random `idempotency-key` to a POST, PUT, PATCH or DELETE request
 * that has none, except a bulk import. A key the caller set is kept as it
 * is, however its header's name is spelt. Where the runtime cannot draw a
 * random key, the request goes out without one.
 */
export declare const addIdempotencyKey: (request: Request, target: RequestTarget) => Request;
