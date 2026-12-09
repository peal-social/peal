import type { Peal } from "./generated/sdk.gen.ts";
import type { Media } from "./generated/types.gen.ts";
export interface WaitForMediaOptions {
    /** The client `createPeal` returned. */
    readonly peal: Peal;
    /** The media id to poll until it becomes `ready`. */
    readonly mediaId: string;
    /** Delay between polls in milliseconds (default: `1000`). */
    readonly intervalMs?: number;
    /** Maximum total wait time in milliseconds before timing out (default: `60000`). */
    readonly timeoutMs?: number;
    /** Optional `AbortSignal` to cancel polling. */
    readonly signal?: AbortSignal;
}
/**
 * Polls `GET /api/v1/media/{mediaId}` until the file reaches `"ready"` and returns it.
 *
 * Throws `MediaWaitError` immediately if the API returns an error, if the file is
 * `"rejected"`, if probing reports a `probeFailure`, or if `timeoutMs`
 * elapses before the file becomes ready. An abort of `signal`, between polls
 * or during one, rejects with the signal's reason.
 */
export declare const waitForMedia: (options: WaitForMediaOptions) => Promise<Media>;
