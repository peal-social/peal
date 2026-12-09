// `uploadMedia`: declares a file, sends its bytes straight to the bucket
// with the signed requests the API answers, completes it and waits until
// it is ready.
import { abortErrorOf, sleepWithSignal } from "./abortable.ts";
import type { Peal } from "./generated/sdk.gen.ts";
import type {
  Media,
  MediaCompleteError,
  MediaCreateError,
  MediaUploadError,
  SignedRequest,
  Upload,
} from "./generated/types.gen.ts";
import { MediaWaitError } from "./media-wait-error.ts";
import { waitForMedia } from "./media.ts";
import { backoffMs } from "./retry.ts";
import { UploadMediaError } from "./upload-media-error.ts";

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

const defaultSeams: UploadSeams = {
  cleanupTimeoutMs: 10_000,
  now: Date.now,
  random: Math.random,
  sleep: sleepWithSignal,
  storeTimeoutMs: 10 * 60_000,
};

/** Requests to the bucket in flight at once. */
const concurrency = 4;

/** Attempts of one request to the bucket. */
const attemptsPerPart = 4;

/** Asks for the plan while the parts are not open, and the wait between them. */
const planAsks = 10;
const planWaitMs = 1000;

/** A request this close to its expiry is signed again before it is sent. */
const expiryMarginMs = 60_000;

/** Bucket answers worth sending again. */
const retriedStatuses = new Set([408, 429]);

const coverMessage =
  "The API answered an upload plan that does not cover the file.";

/** One request of the plan, with where its bytes start in the file. */
interface Part {
  readonly partNumber: number | null;
  readonly byteSize: number;
  readonly start: number;
  readonly request: SignedRequest;
}

/** A slice of the file, as a fetch body: nothing is copied. */
type Slicer = (start: number, end: number) => Blob | Uint8Array<ArrayBuffer>;

/**
 * Whether a view's memory is an `ArrayBuffer`, which a fetch can send, and
 * not shared memory. The tag is read, so a buffer made in another realm
 * (a `vm` context, an iframe) counts too.
 */
const isOverArrayBuffer = (view: Uint8Array): view is Uint8Array<ArrayBuffer> =>
  Object.prototype.toString.call(view.buffer) !== "[object SharedArrayBuffer]";

const slicerOf = (file: UploadMediaSource): Slicer => {
  if (file instanceof Blob) {
    return (start, end) => file.slice(start, end);
  }

  // `isView` and the `Uint8Array` constructor see bytes of any realm.
  const view = ArrayBuffer.isView(file)
    ? new Uint8Array(file.buffer, file.byteOffset, file.byteLength)
    : new Uint8Array(file);

  if (!isOverArrayBuffer(view)) {
    throw new TypeError(
      "file is a view over shared memory: copy it into a Uint8Array first."
    );
  }

  return (start, end) => view.subarray(start, end);
};

const sizeOf = (file: UploadMediaSource): number =>
  file instanceof Blob ? file.size : file.byteLength;

const contentTypeOf = (options: UploadMediaOptions): string => {
  const fromBlob = options.file instanceof Blob ? options.file.type : "";
  const contentType = options.contentType ?? fromBlob;

  if (contentType === "") {
    throw new TypeError(
      "Pass contentType: the file has no type to send, such as image/png."
    );
  }

  return contentType;
};

const fileNameOf = (options: UploadMediaOptions): string | undefined => {
  // Some runtimes have no `File`.
  const isFile = "File" in globalThis && options.file instanceof File;

  return options.fileName ?? (isFile ? options.file.name : undefined);
};

const checkedWait = (value: number, where: string): number => {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${where} must be a non-negative finite number.`);
  }

  return value;
};

/** What a refused or failed API call gives: the error and the HTTP answer, if any. */
interface ApiFailure {
  readonly error:
    | MediaCompleteError
    | MediaCreateError
    | MediaUploadError
    | undefined;
  readonly response?: Response;
}

const apiErrorOf = (
  what: string,
  mediaId: string | undefined,
  failure: ApiFailure
): UploadMediaError =>
  new UploadMediaError(
    `${what} failed: ${failure.error?.message ?? "no usable answer"}`,
    {
      apiCode: failure.error?.code,
      cause: failure.error,
      code: "api_error",
      httpStatus: failure.response?.status ?? null,
      mediaId,
      requestId: failure.error?.requestId,
    }
  );

/**
 * The plan's requests in part order: one request without a number, or
 * parts numbered exactly 1 to n. `undefined` for any other plan.
 */
const ordered = (
  requests: Upload["requests"]
): Upload["requests"] | undefined => {
  const [first] = requests;

  if (requests.length === 1 && first?.partNumber === null) {
    return requests;
  }

  const byNumber = new Map(
    requests.map((planned) => [planned.partNumber, planned])
  );

  const inOrder = requests.flatMap((_, index) => {
    const planned = byNumber.get(index + 1);

    return planned === undefined ? [] : [planned];
  });

  return inOrder.length === requests.length ? inOrder : undefined;
};

/** The plan's requests in part order with their offsets, or `undefined` when it does not cover `size` bytes. */
const partsOf = (upload: Upload, size: number): Part[] | undefined => {
  const requests = ordered(upload.requests) ?? [];
  const total = requests.reduce((sum, { byteSize }) => sum + byteSize, 0);

  const usable =
    requests.length > 0 &&
    total === size &&
    requests.every(
      ({ byteSize, request }) =>
        request.method === "PUT" &&
        Number.isSafeInteger(byteSize) &&
        byteSize > 0
    );

  if (!usable) {
    return undefined;
  }

  let start = 0;

  return requests.map(({ byteSize, partNumber, request }) => {
    const part = { byteSize, partNumber, request, start };
    start += byteSize;

    return part;
  });
};

/** The signed headers, without `content-length`: the fetch sets it from the body. */
const headersOf = (request: SignedRequest): Record<string, string> =>
  Object.fromEntries(
    Object.entries(request.headers).filter(
      ([name]) => name.toLowerCase() !== "content-length"
    )
  );

/** Frees the connection of an answer whose body is not read. */
const discard = async (response: Response): Promise<void> => {
  try {
    await response.body?.cancel();
  } catch {
    // Nothing to free.
  }
};

/** One request to the bucket's outcome: its status, or why no answer came. */
type Sent =
  | { readonly status: number }
  | { readonly status: null; readonly failure: unknown };

/** How one upload runs, shared by its parts. */
interface Transfer {
  readonly options: UploadMediaOptions;
  readonly seams: UploadSeams;
  readonly mediaId: string;
  readonly size: number;
  readonly slice: Slicer;
  /** Follows the caller's signal, and stops every part once one fails for good. */
  readonly signal: AbortSignal;
  /** Asks for the plan again; `undefined` when nothing is left to send. */
  readonly freshPlan: () => Promise<Part[] | undefined>;
  /** Called once a request is stored. */
  readonly stored: (part: Part) => void;
}

const transferFailed = (
  transfer: Transfer,
  part: Part,
  sent: Sent
): UploadMediaError =>
  new UploadMediaError(
    `Sending ${part.partNumber === null ? "the file" : `part ${part.partNumber}`} to the bucket failed${sent.status === null ? " with no answer" : ` with HTTP ${sent.status}`}.`,
    {
      cause: "failure" in sent ? sent.failure : undefined,
      code: "transfer_failed",
      httpStatus: sent.status,
      mediaId: transfer.mediaId,
      partNumber: part.partNumber,
    }
  );

/** Sends one request to the bucket, with its own time limit. */
const sendOnce = async (transfer: Transfer, part: Part): Promise<Sent> => {
  const limit = AbortSignal.timeout(transfer.seams.storeTimeoutMs);
  const fetch = transfer.options.fetch ?? globalThis.fetch;

  try {
    const response = await fetch(part.request.url, {
      body: transfer.slice(part.start, part.start + part.byteSize),
      headers: headersOf(part.request),
      method: "PUT",
      signal: AbortSignal.any([transfer.signal, limit]),
    });

    await discard(response);

    return { status: response.status };
  } catch (error) {
    // Stopped from outside: the abort or another part's failure decides.
    if (transfer.signal.aborted) {
      throw abortErrorOf(transfer.signal);
    }

    return { failure: error, status: null };
  }
};

/** The part signed again, `undefined` when nothing is left to send. */
const resigned = async (
  transfer: Transfer,
  part: Part
): Promise<Part | undefined> => {
  const parts = await transfer.freshPlan();

  if (parts === undefined) {
    return undefined;
  }

  const fresh = parts.find(({ partNumber }) => partNumber === part.partNumber);

  if (fresh === undefined) {
    throw new UploadMediaError(coverMessage, {
      code: "api_error",
      mediaId: transfer.mediaId,
    });
  }

  return { ...part, request: fresh.request };
};

const isStored = (part: Part, status: number | null): boolean =>
  status !== null &&
  ((status >= 200 && status < 300) ||
    // A single request carries `if-none-match: *`: an earlier attempt stored it.
    (status === 412 && part.partNumber === null));

const worthAnotherAttempt = (status: number | null): boolean =>
  status === null || status >= 500 || retriedStatuses.has(status);

/**
 * Sends one part: signs it again first when it is about to expire, once
 * more after a 403, and tries it `attemptsPerPart` times after a failure
 * worth another attempt.
 */
const sendPart = async (
  transfer: Transfer,
  given: Part,
  attempt: number,
  refused: boolean
): Promise<void> => {
  const expiresAt = Date.parse(given.request.expiresAt);

  const part =
    expiresAt - transfer.seams.now() < expiryMarginMs
      ? await resigned(transfer, given)
      : given;

  if (part === undefined) {
    return;
  }

  const sent = await sendOnce(transfer, part);

  if (isStored(part, sent.status)) {
    transfer.stored(part);

    return;
  }

  if (sent.status === 403 && !refused) {
    const fresh = await resigned(transfer, part);

    if (fresh !== undefined) {
      await sendPart(transfer, fresh, attempt, true);
    }

    return;
  }

  if (attempt >= attemptsPerPart || !worthAnotherAttempt(sent.status)) {
    throw transferFailed(transfer, part, sent);
  }

  await transfer.seams.sleep(
    backoffMs(attempt, transfer.seams.random()),
    transfer.signal
  );
  await sendPart(transfer, part, attempt + 1, refused);
};

/** Sends every part, `concurrency` at a time; the first failure stops the others. */
const sendParts = async (
  transfer: Transfer,
  parts: readonly Part[],
  stop: AbortController
): Promise<void> => {
  const queue = [...parts];
  const failures: unknown[] = [];

  const worker = async (): Promise<void> => {
    const part = queue.shift();

    if (part === undefined || transfer.signal.aborted) {
      return;
    }

    try {
      await sendPart(transfer, part, 1, false);
    } catch (error) {
      failures.push(error);
      stop.abort();

      return;
    }

    await worker();
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, parts.length) }, worker)
  );

  const [failure] = failures;

  if (failures.length > 0) {
    throw failure;
  }
};

/** What `freshPlan` needs to ask for the plan again. */
interface PlanAsker {
  readonly options: UploadMediaOptions;
  readonly seams: UploadSeams;
  readonly mediaId: string;
  readonly size: number;
  readonly signal: AbortSignal;
  /** Whether every byte of the file was stored already. */
  readonly allStored: () => boolean;
}

/**
 * Asks `media.upload` for the plan, again while the parts are not open
 * (`asks` times at most). An empty plan once every byte was stored means
 * nothing is left to send.
 */
const askPlan = async (
  asker: PlanAsker,
  asks: number
): Promise<Part[] | undefined> => {
  const { mediaId, signal } = asker;

  const result = await asker.options.peal.media.upload({
    path: { mediaId },
    signal,
  });

  if (signal.aborted) {
    throw abortErrorOf(signal);
  }

  const { data, error } = result;

  const notOpen =
    data?.requests.length === 0 || error?.code === "parts_not_open";

  if (notOpen && data !== undefined && asker.allStored()) {
    return undefined;
  }

  if (notOpen && asks < planAsks) {
    await asker.seams.sleep(planWaitMs, signal);

    return await askPlan(asker, asks + 1);
  }

  if (data === undefined || notOpen) {
    throw apiErrorOf("Signing the upload again", mediaId, result);
  }

  const parts = partsOf(data, asker.size);

  if (parts === undefined) {
    throw new UploadMediaError(coverMessage, { code: "api_error", mediaId });
  }

  return parts;
};

/** One ask in flight at a time: parts that need signing at once share it. */
const sharedAsks = (asker: PlanAsker): (() => Promise<Part[] | undefined>) => {
  let pending: Promise<Part[] | undefined> | undefined;

  return async () => {
    pending ??= askPlan(asker, 1).finally(() => {
      pending = undefined;
    });

    return await pending;
  };
};

/** The upload `media.create` started, and the file it is for. */
interface Started {
  readonly mediaId: string;
  readonly upload: Upload;
  readonly size: number;
  readonly slice: Slicer;
}

/** Sends the file's bytes along the plan `media.create` answered. */
const sendBytes = async (
  options: UploadMediaOptions,
  seams: UploadSeams,
  started: Started
): Promise<void> => {
  const stop = new AbortController();
  const { mediaId, size, slice, upload } = started;

  const signal =
    options.signal === undefined
      ? stop.signal
      : AbortSignal.any([options.signal, stop.signal]);

  let sentBytes = 0;

  const freshPlan = sharedAsks({
    allStored: () => sentBytes === size,
    mediaId,
    options,
    seams,
    signal,
    size,
  });

  const transfer: Transfer = {
    freshPlan,
    mediaId,
    options,
    seams,
    signal,
    size,
    slice,
    stored: (part) => {
      sentBytes += part.byteSize;
      options.onProgress?.({ sentBytes, totalBytes: size });
    },
  };

  // An empty plan: the parts are not open yet, so it is asked for again.
  const parts =
    upload.requests.length === 0 ? await freshPlan() : partsOf(upload, size);

  if (parts === undefined) {
    throw new UploadMediaError(coverMessage, { code: "api_error", mediaId });
  }

  await sendParts(transfer, parts, stop);
};

/** Sends the delete once and ignores its outcome. */
const deleteOnce = async (
  options: UploadMediaOptions,
  seams: UploadSeams,
  mediaId: string
): Promise<void> => {
  try {
    await options.peal.media.delete({
      meta: { maxRetries: 0, timeoutMs: seams.cleanupTimeoutMs },
      path: { mediaId },
    });
  } catch {
    // Best effort: a pending file expires at the end of its window anyway.
  }
};

/**
 * Asks once to delete the media after a failure, its outcome ignored. The
 * limit holds whatever the client does first, such as a slow key function.
 */
const cleanUp = async (
  options: UploadMediaOptions,
  seams: UploadSeams,
  mediaId: string
): Promise<void> => {
  const done = new AbortController();

  const bound = async (): Promise<void> => {
    try {
      await sleepWithSignal(seams.cleanupTimeoutMs, done.signal);
    } catch {
      // The delete ended first.
    }
  };

  try {
    await Promise.race([deleteOnce(options, seams, mediaId), bound()]);
  } finally {
    done.abort();
  }
};

/** Whether the caller's signal is aborted, read afresh after an `await`. */
const isAborted = (signal: AbortSignal | undefined): signal is AbortSignal =>
  signal?.aborted === true;

/** The `MediaWaitError` of the wait, as an `UploadMediaError` with the same code. */
const fromWait = (error: MediaWaitError): UploadMediaError =>
  new UploadMediaError(error.message, {
    apiCode: error.apiCode,
    cause: error,
    code: error.code,
    mediaId: error.mediaId,
    probeFailure: error.probeFailure,
    rejection: error.rejection,
    requestId: error.requestId,
    status: error.status,
  });

/** How long to wait for the file to become ready, and between reads. */
interface ReadyWait {
  readonly readyTimeoutMs: number;
  readonly pollIntervalMs: number;
}

/** Waits until the file is ready, its failures given as `UploadMediaError`. */
const waitReady = async (
  options: UploadMediaOptions,
  mediaId: string,
  wait: ReadyWait
): Promise<Media> => {
  try {
    return await waitForMedia({
      intervalMs: wait.pollIntervalMs,
      mediaId,
      peal: options.peal,
      signal: options.signal,
      timeoutMs: wait.readyTimeoutMs,
    });
  } catch (waitError) {
    if (waitError instanceof MediaWaitError) {
      throw fromWait(waitError);
    }

    throw waitError;
  }
};

/** Completes the upload, once, then waits until the file is ready. */
const completeAndWait = async (
  options: UploadMediaOptions,
  mediaId: string,
  wait: ReadyWait
): Promise<Media> => {
  const { peal, signal } = options;

  const completed = await peal.media.complete({
    meta: { idempotent: true },
    path: { mediaId },
    signal,
  });

  if (signal?.aborted === true) {
    throw abortErrorOf(signal);
  }

  const { error } = completed;

  if (error?.code === "media_rejected") {
    throw new UploadMediaError(
      `Media "${mediaId}" was rejected: ${error.message}`,
      {
        apiCode: error.code,
        cause: error,
        code: "media_rejected",
        httpStatus: completed.response?.status ?? null,
        mediaId,
        rejection: error.reason ?? null,
        requestId: error.requestId,
      }
    );
  }

  if (error !== undefined || completed.data === undefined) {
    throw apiErrorOf("Completing the upload", mediaId, completed);
  }

  return await waitReady(options, mediaId, wait);
};

/** `uploadMedia`, with the waits, the clock and the time limits replaceable for tests. */
export const uploadMediaWith =
  (replaced: Partial<UploadSeams>) =>
  async (options: UploadMediaOptions): Promise<Media> => {
    const seams: UploadSeams = { ...defaultSeams, ...replaced };
    const size = sizeOf(options.file);
    const contentType = contentTypeOf(options);
    const slice = slicerOf(options.file);

    if (size === 0) {
      throw new RangeError("file is empty: the API takes no file of 0 bytes.");
    }

    const wait = {
      pollIntervalMs: checkedWait(
        options.pollIntervalMs ?? 1000,
        "pollIntervalMs"
      ),
      readyTimeoutMs: checkedWait(
        options.readyTimeoutMs ?? 120_000,
        "readyTimeoutMs"
      ),
    };

    const { peal, signal } = options;

    if (signal?.aborted === true) {
      throw abortErrorOf(signal);
    }

    const created = await peal.media.create({
      body: {
        altText: options.altText,
        byteSize: size,
        contentType,
        fileName: fileNameOf(options),
      },
      meta: { idempotent: true },
      signal,
    });

    const pending = created.data?.media.status === "pending";

    if (isAborted(signal)) {
      if (created.data !== undefined && pending) {
        await cleanUp(options, seams, created.data.media.id);
      }

      throw abortErrorOf(signal);
    }

    if (created.data === undefined) {
      throw apiErrorOf("Creating the media", undefined, created);
    }

    const mediaId = created.data.media.id;

    // A media no longer pending was made by an earlier call under the same
    // idempotency key: there is nothing to send, and nothing to delete.
    if (!pending) {
      return await waitReady(options, mediaId, wait);
    }

    try {
      await sendBytes(options, seams, {
        mediaId,
        size,
        slice,
        upload: created.data.upload,
      });

      // Aborted after the last request was stored: completion is not sent.
      if (isAborted(signal)) {
        throw abortErrorOf(signal);
      }
    } catch (error) {
      await cleanUp(options, seams, mediaId);

      // A failure seen while the caller's signal is aborted is the abort.
      if (isAborted(signal)) {
        throw abortErrorOf(signal);
      }

      throw error;
    }

    return await completeAndWait(options, mediaId, wait);
  };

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
export const uploadMedia: (options: UploadMediaOptions) => Promise<Media> =
  uploadMediaWith({});
