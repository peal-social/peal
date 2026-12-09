// `waitForMedia`: polls a media file until it is ready to post.
import { abortErrorOf, sleepWithSignal } from "./abortable.ts";
import type { Peal } from "./generated/sdk.gen.ts";
import type { Media, MediaGetError } from "./generated/types.gen.ts";
import { MediaWaitError } from "./media-wait-error.ts";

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

/** `cause` is the `PealError` (or other `Error`) `media.get` gave back. */
const apiErrorOf = (mediaId: string, error?: MediaGetError): MediaWaitError => {
  const detail = error?.message ?? error?.code ?? "unknown error";

  return new MediaWaitError(`Failed to read media "${mediaId}": ${detail}`, {
    apiCode: error?.code,
    cause: error,
    code: "api_error",
    mediaId,
    requestId: error?.requestId,
  });
};

const terminalErrorOf = (
  mediaId: string,
  media: Media
): MediaWaitError | undefined => {
  if (media.status === "rejected") {
    const reason = media.rejection ?? "unknown reason";

    return new MediaWaitError(
      `Media "${mediaId}" was rejected (${reason}). Upload a file matching the declared content type and byte size.`,
      {
        code: "media_rejected",
        mediaId,
        rejection: media.rejection,
        status: media.status,
      }
    );
  }

  if (media.status === "uploaded" && media.probeFailure !== null) {
    return new MediaWaitError(
      `Media "${mediaId}" failed probing (${media.probeFailure}). Retry completion if transient, or upload a valid file.`,
      {
        code: "probe_failed",
        mediaId,
        probeFailure: media.probeFailure,
        status: media.status,
      }
    );
  }

  return undefined;
};

/**
 * Polls `GET /api/v1/media/{mediaId}` until the file reaches `"ready"` and returns it.
 *
 * Throws `MediaWaitError` immediately if the API returns an error, if the file is
 * `"rejected"`, if probing reports a `probeFailure`, or if `timeoutMs`
 * elapses before the file becomes ready. An abort of `signal`, between polls
 * or during one, rejects with the signal's reason.
 */
export const waitForMedia = async (
  options: WaitForMediaOptions
): Promise<Media> => {
  const intervalMs = options.intervalMs ?? 1000;
  const timeoutMs = options.timeoutMs ?? 60_000;

  if (!Number.isFinite(intervalMs) || intervalMs < 0) {
    throw new RangeError("intervalMs must be a non-negative finite number.");
  }

  if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
    throw new RangeError("timeoutMs must be a non-negative finite number.");
  }

  const deadline = Date.now() + timeoutMs;

  const poll = async (): Promise<Media> => {
    if (options.signal !== undefined && options.signal.aborted) {
      throw abortErrorOf(options.signal);
    }

    const result = await options.peal.media.get({
      path: { mediaId: options.mediaId },
      signal: options.signal,
    });

    if (result.error !== undefined || result.data === undefined) {
      // A call the caller's signal cut short ends the wait as an abort.
      if (options.signal !== undefined && options.signal.aborted) {
        throw abortErrorOf(options.signal);
      }

      throw apiErrorOf(options.mediaId, result.error);
    }

    const media = result.data;

    if (media.status === "ready") {
      return media;
    }

    const terminal = terminalErrorOf(options.mediaId, media);

    if (terminal !== undefined) {
      throw terminal;
    }

    const remainingMs = deadline - Date.now();

    if (remainingMs <= 0) {
      throw new MediaWaitError(
        `Timed out after ${timeoutMs}ms waiting for media "${options.mediaId}" to become ready (last status: "${media.status}").`,
        {
          code: "timeout",
          mediaId: options.mediaId,
          status: media.status,
        }
      );
    }

    await sleepWithSignal(Math.min(intervalMs, remainingMs), options.signal);

    return await poll();
  };

  return await poll();
};
