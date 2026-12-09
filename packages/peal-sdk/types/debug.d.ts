/** What `debug` reports about one attempt. Never headers, bodies or query strings. */
export interface PealDebugEntry {
    readonly method: string;
    /** The URL's path only, such as `/api/v1/posts/p_1`. */
    readonly path: string;
    /** 1 for the first attempt. */
    readonly attempt: number;
    readonly durationMs: number;
    /** The answer's status, when an answer came. */
    readonly status?: number;
    /** The answer's `x-request-id`, when an answer came with one. */
    readonly requestId?: string;
    /** The name of the failure (`TimeoutError`, `TypeError`…), when no answer came. */
    readonly error?: string;
    /** The wait before the next attempt, when the client sends the call again. */
    readonly retryInMs?: number;
}
/** Writes one line per attempt with `console.debug`. */
export declare const consoleReport: (entry: PealDebugEntry) => void;
