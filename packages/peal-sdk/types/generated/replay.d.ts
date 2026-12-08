/**
 * The operations, as `METHOD /path/{template}`, that the server runs again
 * rather than answer from the first answer when they are sent again under
 * the same idempotency key, or that keep nothing for the key.
 */
export declare const notReplayed: ReadonlySet<string>;
