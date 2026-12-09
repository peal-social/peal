/** An API key, or a function that gives one before each call (an OAuth access token that rotates, say). */
export type ApiKey = string | (() => Promise<string> | string);
/**
 * `PEAL_API_KEY` from the runtime's `process` global, where there is one.
 * A runtime that refuses to read the environment gives `undefined`.
 */
export declare const environmentKey: () => string | undefined;
/**
 * The client's `auth` callback, called before each call is built: it gives
 * the key, or throws when there is none, so the call fails before anything
 * is sent. An empty `apiKey` is refused, and does not fall back to
 * `PEAL_API_KEY`. A key holding a line break is refused with a message
 * that does not repeat it.
 */
export declare const keyCallback: (apiKey: ApiKey | undefined) => (() => Promise<string>);
/** Resolved options carrying their headers, as the generated client builds them. */
export declare const hasHeaders: (options: unknown) => options is {
    readonly headers: Headers;
};
/**
 * Refuses a call whose resolved headers carry no `authorization`: a call's
 * own `auth` option can replace the client's key, `undefined` included.
 */
export declare const refuseMissingKey: (headers: Headers | undefined) => void;
