import type { Client } from "./generated/client/index.ts";
import type { Media } from "./generated/types.gen.ts";
export * from "./generated/index.ts";
/** Where Peal Cloud answers. A self-hosted server passes its own `baseUrl`. */
export declare const defaultBaseUrl = "https://app.peal.social";
export interface PealOptions {
    /** An API key, or an OAuth access token, sent as `Authorization: Bearer <apiKey>`. */
    readonly apiKey: string;
    readonly baseUrl?: string;
    /** The workspace to act in, for a credential that is not bound to one (`Peal-Workspace`). */
    readonly workspace?: string;
    /** The fetch to send requests with: the global one by default. */
    readonly fetch?: typeof globalThis.fetch;
}
/**
 * A client for the generated functions: pass it as `client` to each
 * (`listPosts({ client })`). Errors come back as `error`, in the API's
 * envelope (`_tag`, `code`, `message`, `requestId`), unless the call sets
 * `throwOnError`.
 */
export declare const createPeal: (options: PealOptions) => Client;
export interface WaitForMediaOptions {
    /** The SDK client created by `createPeal`. */
    readonly client: Client;
    /** The media id to poll until it becomes `ready`. */
    readonly mediaId: string;
    /** Delay between polls in milliseconds (default: `1000`). */
    readonly intervalMs?: number;
    /** Maximum total wait time in milliseconds before timing out (default: `60000`). */
    readonly timeoutMs?: number;
    /** Optional `AbortSignal` to cancel polling. */
    readonly signal?: AbortSignal;
}
export type MediaWaitErrorCode = "media_rejected" | "media_failed" | "probe_failed" | "timeout" | "api_error";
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
/**
 * Polls `GET /api/v1/media/{mediaId}` until the file reaches `"ready"` and returns it.
 *
 * Throws `MediaWaitError` immediately if the API returns an error, if the file is
 * `"rejected"` or `"failed"`, if probing reports a `probeFailure`, or if `timeoutMs`
 * elapses before the file becomes ready. Respects `signal` for cancellation.
 */
export declare const waitForMedia: (options: WaitForMediaOptions) => Promise<Media>;
