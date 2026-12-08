import { PealError } from "./peal-error.ts";
/**
 * An attempt ran past the client's `timeoutMs`. The server may still be
 * working on the request, so read before sending a change again. A signal
 * of your own that fires gives back its own reason instead.
 */
export declare class PealTimeoutError extends PealError {
    readonly _tag: string;
    readonly code: string;
    /** The limit the attempt ran past, in milliseconds. */
    readonly timeoutMs: number;
    constructor(request: Request | undefined, timeoutMs: number, cause: unknown);
}
