/**
 * The operations, as `METHOD /path/{template}`, the client does not send
 * again by itself: the server runs them again rather than give back the
 * first answer, or keeps nothing for their key, or their failure can come
 * after work done outside Peal, such as on an ad network.
 */
export declare const notResent: ReadonlySet<string>;
