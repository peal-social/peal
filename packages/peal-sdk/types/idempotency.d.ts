/** What the interceptor reads of a call: the path template of its operation. */
export interface RequestTarget {
    readonly url: string;
}
/**
 * A random version 4 UUID: `crypto.randomUUID` where the runtime has it
 * (a secure context, Node.js 19 and later), else one built from
 * `crypto.getRandomValues`, else `undefined` where there is no `crypto`.
 */
export declare const randomKey: () => string | undefined;
/**
 * Adds a random `idempotency-key` to a POST, PUT or PATCH that has none,
 * except a bulk import. A key the caller set is kept as it is, however its header's name
 * is spelt. Where the runtime cannot draw a
 * random key, the request goes out without one.
 */
export declare const addIdempotencyKey: (request: Request, target: RequestTarget) => Request;
