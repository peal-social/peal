import type { Peal } from "./generated/sdk.gen.ts";
import type { Media } from "./generated/types.gen.ts";
/** The bytes `uploadMedia` sends: a Blob or a File, a Uint8Array (a Node.js Buffer), or an ArrayBuffer. */
export type UploadMediaSource = Blob | Uint8Array | ArrayBuffer;
/** How much of a file has reached the bucket. */
export interface UploadProgress {
    readonly sentBytes: number;
    readonly totalBytes: number;
}
export interface UploadMediaOptions {
    /** The client `createPeal` returned. */
    readonly peal: Peal;
    /** The file's bytes. On Node.js, `await openAsBlob(path, { type })` from `node:fs` reads it from disk part by part. */
    readonly file: UploadMediaSource;
    /** The content type, such as `image/png`. Defaults to the Blob's `type`; needed when that is empty or `file` is not a Blob. */
    readonly contentType?: string;
    /** The file's name. Defaults to a File's `name`. */
    readonly fileName?: string;
    /** What the file shows, for people who cannot see it (2000 characters at most). */
    readonly altText?: string;
    /** Called after each request to the bucket succeeds. A file of 16 MiB or less reports once. */
    readonly onProgress?: (progress: UploadProgress) => void;
    /** Cancels the upload. The SDK asks to delete the media if completion was not sent yet. */
    readonly signal?: AbortSignal;
    /** The fetch that sends the bytes to the bucket (default: the global one). It never sees your API key. */
    readonly fetch?: typeof globalThis.fetch;
    /** How long to wait for the file to become `ready` after completing it, in milliseconds (default: `120000`). */
    readonly readyTimeoutMs?: number;
    /** Delay between reads while waiting, in milliseconds (default: `1000`). */
    readonly pollIntervalMs?: number;
}
/** What the tests replace: the waits, the random draw, the clock and the time limits. */
export interface UploadSeams {
    readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
    readonly random: () => number;
    readonly now: () => number;
    /** The limit of one request to the bucket, in milliseconds. */
    readonly storeTimeoutMs: number;
    /** The limit of the delete that cleans up after a failure, in milliseconds. */
    readonly cleanupTimeoutMs: number;
}
/** `uploadMedia`, with the waits, the clock and the time limits replaceable for tests. */
export declare const uploadMediaWith: (replaced: Partial<UploadSeams>) => (options: UploadMediaOptions) => Promise<Media>;
/**
 * Uploads a file and returns it once it is `ready`. It declares the file
 * (`media.create`), sends its bytes straight to the bucket with the signed
 * requests, four at a time, trying each again and signing it again as
 * needed, completes it (`media.complete`), then waits as `waitForMedia`
 * does. The requests to the bucket go through a plain fetch and never
 * carry your key.
 *
 * Throws an `UploadMediaError` whose `code` says what failed. When the
 * signal aborts, it rejects with the signal's reason when it is an `Error`,
 * otherwise with an `AbortError` whose `cause` is the reason. On a failure
 * or an abort before completion was sent, it asks the API once to delete
 * the media; a pending file it could not delete expires at the end of its
 * upload window (7 hours) and counts against storage until then. After
 * completion was sent, the media is kept, since it may have gone through.
 *
 * The key needs `media:upload` and `media:read`, and `media:delete` for
 * that cleanup. Each request to the bucket has 10 minutes, and four go at
 * once, so a file over 16 MiB needs about 0.5 Mbit/s of upload speed, and
 * a smaller one about 0.25 Mbit/s.
 */
export declare const uploadMedia: (options: UploadMediaOptions) => Promise<Media>;
