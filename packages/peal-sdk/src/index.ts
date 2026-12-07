// Peal's TypeScript SDK: the functions, types and Fetch client hey api
// generates from the public API's document (`src/generated/`, never edited
// by hand), and `createPeal`, which sets a client up with an API key.
import { createClient, createConfig } from "./generated/client/index.ts";
import type { Client } from "./generated/client/index.ts";
import { mediaGet } from "./generated/sdk.gen.ts";
import type { Media, MediaGetError } from "./generated/types.gen.ts";

export * from "./generated/index.ts";

/** Where Peal Cloud answers. A self-hosted server passes its own `baseUrl`. */
export const defaultBaseUrl = "https://app.peal.social";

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
export const createPeal = (options: PealOptions) => {
  const client = createClient(
    createConfig({
      auth: options.apiKey,
      baseUrl: options.baseUrl ?? defaultBaseUrl,
    })
  );

  if (options.workspace !== undefined) {
    client.setConfig({ headers: { "peal-workspace": options.workspace } });
  }

  if (options.fetch !== undefined) {
    client.setConfig({ fetch: options.fetch });
  }

  return client;
};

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

export type MediaWaitErrorCode =
  | "media_rejected"
  | "media_failed"
  | "probe_failed"
  | "timeout"
  | "api_error";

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
export class MediaWaitError extends Error {
  readonly code: MediaWaitErrorCode;
  readonly mediaId: string;
  readonly status?: string;
  readonly rejection?: Media["rejection"];
  readonly probeFailure?: string | null;
  readonly apiCode?: string;
  readonly requestId?: string;

  constructor(message: string, details: MediaWaitErrorDetails) {
    super(
      message,
      details.cause === undefined ? undefined : { cause: details.cause }
    );
    this.name = "MediaWaitError";
    this.code = details.code;
    this.mediaId = details.mediaId;
    this.status = details.status;
    this.rejection = details.rejection;
    this.probeFailure = details.probeFailure;
    this.apiCode = details.apiCode;
    this.requestId = details.requestId;
  }
}

const abortErrorOf = (signal: AbortSignal): Error => {
  if (signal.reason instanceof Error) {
    return signal.reason;
  }

  return new DOMException("The operation was aborted.", "AbortError");
};

const sleepWithSignal = async (
  ms: number,
  signal?: AbortSignal
): Promise<void> => {
  if (signal !== undefined && signal.aborted) {
    throw abortErrorOf(signal);
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;

  const cleanup = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }

    if (signal !== undefined && onAbort !== undefined) {
      signal.removeEventListener("abort", onAbort);
      onAbort = undefined;
    }
  };

  const stream = new ReadableStream<void>({
    cancel: cleanup,
    start(controller) {
      timer = setTimeout(() => {
        cleanup();
        controller.close();
      }, ms);

      if (signal !== undefined) {
        onAbort = () => {
          cleanup();
          controller.error(abortErrorOf(signal));
        };

        signal.addEventListener("abort", onAbort, { once: true });
      }
    },
  });

  await stream.getReader().read();
};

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

  const status: string = media.status;

  if (status === "failed") {
    const reason = media.probeFailure ?? "processing failed";

    return new MediaWaitError(
      `Media "${mediaId}" failed processing (${reason}). Upload the file again.`,
      {
        code: "media_failed",
        mediaId,
        probeFailure: media.probeFailure,
        status,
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
 * `"rejected"` or `"failed"`, if probing reports a `probeFailure`, or if `timeoutMs`
 * elapses before the file becomes ready. Respects `signal` for cancellation.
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

    const result = await mediaGet({
      client: options.client,
      path: { mediaId: options.mediaId },
      signal: options.signal,
    });

    if (result.error !== undefined || result.data === undefined) {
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
