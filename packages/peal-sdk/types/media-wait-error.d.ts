import type { Media } from "./generated/types.gen.ts";
export type MediaWaitErrorCode = "media_rejected" | "probe_failed" | "timeout" | "api_error";
export interface MediaWaitErrorDetails {
    readonly code: MediaWaitErrorCode;
    readonly mediaId: string;
    readonly status?: string;
    readonly rejection?: Media["rejection"];
    readonly probeFailure?: string | null;
    readonly apiCode?: string;
    readonly requestId?: string;
    readonly cause?: unknown;
}
/** Error thrown by `waitForMedia` when media processing fails, is rejected, or times out. */
export declare class MediaWaitError extends Error {
    readonly code: MediaWaitErrorCode;
    readonly mediaId: string;
    readonly status?: string;
    readonly rejection?: Media["rejection"];
    readonly probeFailure?: string | null;
    readonly apiCode?: string;
    readonly requestId?: string;
    constructor(message: string, details: MediaWaitErrorDetails);
}
