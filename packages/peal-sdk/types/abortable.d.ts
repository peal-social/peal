/** What an aborted signal rejects with: its reason when it is an `Error`. */
export declare const abortErrorOf: (signal: AbortSignal) => Error;
/** Waits `ms` milliseconds, or rejects as soon as `signal` is aborted. */
export declare const sleepWithSignal: (ms: number, signal?: AbortSignal) => Promise<void>;
