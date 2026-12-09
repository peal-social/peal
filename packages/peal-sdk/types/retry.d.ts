import type { PealDebugEntry } from "./debug.ts";
/** How one call is attempted. */
export interface AttemptSettings {
    /** Attempts after the first. */
    readonly maxRetries: number;
    /** The limit of one attempt in milliseconds, `Infinity` for none. */
    readonly timeoutMs: number;
    /**
     * Whether the call may be sent again after a failure the server may have
     * acted on: a dropped connection, a timeout, or a 408, 500, 502, 503 or
     * 504 answer; and after a 409 saying the same request still runs under
     * its idempotency key, once its `Retry-After` has passed.
     */
    readonly replaySafe: boolean;
}
/** Records how a call is attempted, for the request the client built. */
export declare const recordSettings: (request: Request, settings: AttemptSettings) => void;
/** Whether a request of this method may be sent again by default. */
export declare const isReplaySafeMethod: (method: string) => boolean;
/**
 * Whether a call may be sent again by default: a GET, HEAD, OPTIONS or
 * DELETE, or a PUT, POST or PATCH carrying a non-empty `idempotency-key`, unless its
 * operation (`operation`, the path template) is one the document says not
 * to send again (`notResent`): the server does not give back its first
 * answer, or its failure can come after work done outside Peal.
 */
export declare const isReplaySafeCall: (request: Request, operation: string) => boolean;
/**
 * The wait before retry `retry` (1 for the first), with no `Retry-After`:
 * 500 ms doubled at each retry, at most 8 s, less up to a quarter at
 * random. `random` is a number from 0 to 1.
 */
export declare const backoffMs: (retry: number, random: number) => number;
/**
 * A `Retry-After` header in milliseconds from `now`: whole seconds, or an
 * HTTP date in GMT (0 when it is past). `undefined` when there is none or
 * it cannot be read.
 */
export declare const retryAfterMs: (header: string | null, now: number) => number | undefined;
/** What `retryingFetch` is built from. */
export interface RetryingFetchOptions {
    /** The fetch each attempt goes through: the global one, looked up on each call, by default. */
    readonly fetch?: typeof globalThis.fetch;
    /** The settings of a request no interceptor recorded; `replaySafe` then follows its method. */
    readonly defaults: Omit<AttemptSettings, "replaySafe">;
    /** Called once per attempt, for `debug`. */
    readonly report?: (entry: PealDebugEntry) => void;
    /** Waits between attempts; tests pass their own. */
    readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
    /** A number from 0 to 1; tests pass their own. */
    readonly random?: () => number;
    /** The time in milliseconds; tests pass their own. */
    readonly now?: () => number;
}
/**
 * A fetch that sends each attempt with its own time limit and sends a
 * call again as `AttemptSettings` allow. The request it is given is never
 * read: each attempt sends a copy, so the caller can still read it. The
 * answer it returns has its body read already, so the limit and the
 * retries cover the body too.
 */
export declare const retryingFetch: (options: RetryingFetchOptions) => typeof globalThis.fetch;
