import type { ApiKey } from "./api-key.ts";
import type { PealDebugEntry } from "./debug.ts";
import { Peal } from "./generated/sdk.gen.ts";
/** Where Peal Cloud answers. A self-hosted server passes its own `baseUrl`. */
export declare const defaultBaseUrl = "https://app.peal.social";
/** Attempts after the first one, for a call that fails in a way worth retrying. */
export declare const defaultMaxRetries = 2;
/** How long one attempt may take, answer body included, in milliseconds. */
export declare const defaultTimeoutMs = 60000;
declare module "./generated/core/types.gen.ts" {
    /**
     * Settings one call can override:
     * `peal.posts.list({ meta: { timeoutMs: 5_000 } })`.
     */
    interface ClientMeta {
        /** Attempts after the first, for this call. */
        readonly maxRetries?: number;
        /** How long one attempt of this call may take, in milliseconds. */
        readonly timeoutMs?: number;
        /**
         * `true` lets the client send this call again after a dropped
         * connection, a timeout, or a 408, 500, 502, 503 or 504 answer,
         * whatever its method and operation; `false` stops that for any call.
         * Set `true` only for an operation you know is harmless to run twice.
         * A 429 that says when to come back is waited out either way.
         */
        readonly idempotent?: boolean;
    }
}
export interface PealOptions {
    /**
     * An API key, or an OAuth access token, sent as `Authorization: Bearer <apiKey>`.
     * A function is called before each call (its retries reuse the key).
     * Left out, the client reads `PEAL_API_KEY` when it is created. With no
     * key, or an empty one, each call fails before anything is sent. The
     * key replaces any `authorization` header a call sets.
     */
    readonly apiKey?: ApiKey;
    readonly baseUrl?: string;
    /** The workspace to act in, for a credential that is not bound to one (`Peal-Workspace`). */
    readonly workspace?: string;
    /** The fetch each attempt is sent with: the global one by default. */
    readonly fetch?: typeof globalThis.fetch;
    /**
     * Headers sent with every call, such as a `user-agent`. They replace the
     * client's own `peal-version` and `peal-sdk`; a call's own headers
     * replace them in turn.
     */
    readonly headers?: Readonly<Record<string, string>>;
    /** Attempts after the first, for failures worth retrying: `2` by default, `0` to never retry. */
    readonly maxRetries?: number;
    /** How long one attempt may take, in milliseconds: `60_000` by default, `Infinity` for no limit. */
    readonly timeoutMs?: number;
    /**
     * Runs once per call, after the idempotency key is set and before the
     * first attempt. A header it sets goes with every attempt. To read the
     * body, read `request.clone()`: reading `request` itself breaks the call.
     */
    readonly onRequest?: (request: Request) => Promise<void> | void;
    /**
     * Runs once per call that got an answer, with the last attempt's answer,
     * before the client reads its body. To read the body, read
     * `response.clone()`: reading `response` itself breaks the call.
     */
    readonly onResponse?: (response: Response, request: Request) => Promise<void> | void;
    /**
     * Runs once per failed call, with the error the call gives back.
     * `request` is undefined when the call failed before a request was
     * built. An error it throws makes the call reject, even without
     * `throwOnError`.
     */
    readonly onError?: (error: Error, request: Request | undefined) => Promise<void> | void;
    /**
     * `true` writes one `console.debug` line per attempt; a function gets
     * each attempt's entry instead. An entry holds no header, body or query
     * string.
     */
    readonly debug?: boolean | ((entry: PealDebugEntry) => void);
}
/**
 * A client with one method per operation, grouped as in the API: the
 * operation `posts.create` is `peal.posts.create({ body })`. It sends
 * `apiKey`, else `PEAL_API_KEY`; with neither, each call fails before
 * anything is sent. Errors come
 * back as `error`, unless the call sets `throwOnError`: a `PealApiError`
 * carrying the fields of the API's envelope (`_tag`, `code`, `message`,
 * `requestId`) and `httpStatus`, a `PealConnectionError` when no answer
 * came, or a `PealTimeoutError` when it did not come in time.
 *
 * Each attempt may take `timeoutMs`, the answer's body included. A call
 * is sent again, up to `maxRetries` times, after a 429 that says when to
 * come back (60 seconds at most). A GET, HEAD, OPTIONS or DELETE, and a
 * PUT, POST or PATCH that carries an `idempotency-key`, are also sent
 * again after a dropped connection, a timeout, or a 408, 500, 502, 503 or
 * 504 answer, with the same key and body. Once the first attempt
 * succeeded, the server gives its answer back to the same request under
 * the same key; after a failure it runs the request again. The few
 * operations the server always runs again, such as creating a webhook
 * endpoint or rotating its secret, and the writes that may have acted
 * outside Peal before failing (ads writes, a mention reply, a workflow
 * trigger, a playlist or board create) are not sent again unless their
 * `meta` sets `idempotent`. A call that may be sent again, refused with `409
 * idempotency_key_in_use` because the first attempt still runs, is sent
 * again once its `Retry-After` has passed. A call's `meta` overrides
 * `maxRetries` and `timeoutMs`, and `idempotent` whether it is sent again.
 * A call made with its own `fetch` is sent once, with no time limit, and a
 * failure to reach the server comes back as the error that fetch threw. A
 * call made with its own `client` is that client's call in every respect:
 * no key, no idempotency key, no hooks, no path check, no error classes.
 *
 * A POST, PUT or PATCH sent without an `idempotency-key`, or with an
 * empty one, gets a random one (a bulk import excepted, whose `importKey` is its key), and every
 * attempt sends the same key. Read it from the result's or the error's `request`.
 *
 * Give a call's own `headers` as a plain object: a call that sends a body
 * keeps nothing of a `Headers` instance or of an array of pairs.
 */
export declare const createPeal: (options?: PealOptions) => Peal;
