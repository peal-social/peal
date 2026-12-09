// `createPeal`: the generated `Peal` class, set up with an API key, a base
// URL, the workspace to act in, and the fetch, retries and time limit each
// call is sent with.
import { hasHeaders, keyCallback, refuseMissingKey } from "./api-key.ts";
import type { ApiKey } from "./api-key.ts";
import { consoleReport } from "./debug.ts";
import type { PealDebugEntry } from "./debug.ts";
import { toPealError } from "./error-mapping.ts";
import { createClient, createConfig } from "./generated/client/index.ts";
import type { ResolvedRequestOptions } from "./generated/client/index.ts";
import type { ClientMeta } from "./generated/core/types.gen.ts";
import { Peal } from "./generated/sdk.gen.ts";
import { apiVersion } from "./generated/version.ts";
import { addIdempotencyKey } from "./idempotency.ts";
import { hasPathValues, refuseDotSegments } from "./path-guard.ts";
import { isReplaySafeCall, recordSettings, retryingFetch } from "./retry.ts";
import { sdkVersion } from "./version.ts";

/** Where Peal Cloud answers. A self-hosted server passes its own `baseUrl`. */
export const defaultBaseUrl = "https://app.peal.social";

/** Attempts after the first one, for a call that fails in a way worth retrying. */
export const defaultMaxRetries = 2;

/** How long one attempt may take, answer body included, in milliseconds. */
export const defaultTimeoutMs = 60_000;

/** The longest limit a timer can hold, in milliseconds. */
const longestTimeoutMs = 2_147_483_647;

declare module "./generated/core/types.gen.ts" {
  /**
   * Settings one call can override:
   * `peal.posts.list({ meta: { timeoutMs: 5_000 } })`.
   */
  interface ClientMeta {
    /** Attempts after the first, for this call. */
    readonly maxRetries?: number;
    /** How long one attempt of this call may take, in milliseconds. */
    readonly timeoutMs?: number;
    /**
     * `true` lets the client send this call again after a dropped
     * connection, a timeout, or a 408, 500, 502, 503 or 504 answer,
     * whatever its method and operation; `false` stops that for any call.
     * Set `true` only for an operation you know is harmless to run twice.
     * A 429 that says when to come back is waited out either way.
     */
    readonly idempotent?: boolean;
  }
}

export interface PealOptions {
  /**
   * An API key, or an OAuth access token, sent as `Authorization: Bearer <apiKey>`.
   * A function is called before each call (its retries reuse the key).
   * Left out, the client reads `PEAL_API_KEY` when it is created. With no
   * key, or an empty one, each call fails before anything is sent. The
   * key replaces any `authorization` header a call sets.
   */
  readonly apiKey?: ApiKey;
  readonly baseUrl?: string;
  /** The workspace to act in, for a credential that is not bound to one (`Peal-Workspace`). */
  readonly workspace?: string;
  /** The fetch each attempt is sent with: the global one by default. */
  readonly fetch?: typeof globalThis.fetch;
  /**
   * Headers sent with every call, such as a `user-agent`. They replace the
   * client's own `peal-version` and `peal-sdk`; a call's own headers
   * replace them in turn.
   */
  readonly headers?: Readonly<Record<string, string>>;
  /** Attempts after the first, for failures worth retrying: `2` by default, `0` to never retry. */
  readonly maxRetries?: number;
  /** How long one attempt may take, in milliseconds: `60_000` by default, `Infinity` for no limit. */
  readonly timeoutMs?: number;
  /**
   * Runs once per call, after the idempotency key is set and before the
   * first attempt. A header it sets goes with every attempt. To read the
   * body, read `request.clone()`: reading `request` itself breaks the call.
   */
  readonly onRequest?: (request: Request) => Promise<void> | void;
  /**
   * Runs once per call that got an answer, with the last attempt's answer,
   * before the client reads its body. To read the body, read
   * `response.clone()`: reading `response` itself breaks the call.
   */
  readonly onResponse?: (
    response: Response,
    request: Request
  ) => Promise<void> | void;
  /**
   * Runs once per failed call, with the error the call gives back.
   * `request` is undefined when the call failed before a request was
   * built. An error it throws makes the call reject, even without
   * `throwOnError`.
   */
  readonly onError?: (
    error: Error,
    request: Request | undefined
  ) => Promise<void> | void;
  /**
   * `true` writes one `console.debug` line per attempt; a function gets
   * each attempt's entry instead. An entry holds no header, body or query
   * string.
   */
  readonly debug?: boolean | ((entry: PealDebugEntry) => void);
}

/**
 * What every call says about the client: the API version it was generated
 * for, and the SDK's own version. `/api/v1` sends no CORS headers today;
 * if it ever lets other origins call it, its `Access-Control-Allow-Headers`
 * must list `authorization, content-type, idempotency-key, peal-workspace,
 * peal-version, peal-sdk`, and its `Access-Control-Expose-Headers` must
 * list `x-request-id, retry-after, ratelimit-limit, ratelimit-remaining,
 * ratelimit-reset, peal-version`, or a page cannot call it or read them.
 */
const identity = {
  "peal-sdk": `typescript/${sdkVersion}`,
  "peal-version": apiVersion,
} as const;

/** A `maxRetries` value, refused unless it is a whole number of 0 or more. */
const checkedRetries = (value: number, where: string): number => {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${where} must be a whole number of 0 or more.`);
  }

  return value;
};

/** A `timeoutMs` value, refused unless it is a whole number a timer can hold, or `Infinity`. */
const checkedTimeout = (value: number, where: string): number => {
  if (
    value !== Number.POSITIVE_INFINITY &&
    (!Number.isSafeInteger(value) || value < 1 || value > longestTimeoutMs)
  ) {
    throw new RangeError(
      `${where} must be a whole number from 1 to ${longestTimeoutMs}, or Infinity.`
    );
  }

  return value;
};

/** The request interceptor that runs `onRequest`. */
const beforeSending =
  (hook: NonNullable<PealOptions["onRequest"]>) =>
  async (request: Request): Promise<Request> => {
    await hook(request);

    return request;
  };

/** The response interceptor that runs `onResponse`. */
const onAnswer =
  (hook: NonNullable<PealOptions["onResponse"]>) =>
  async (answer: Response, sent: Request): Promise<Response> => {
    await hook(answer, sent);

    return answer;
  };

/** The error interceptor that runs `onError`, after `toPealError`. */
const onFailure =
  (hook: NonNullable<PealOptions["onError"]>) =>
  async (
    cause: unknown,
    _answer: Response | undefined,
    sent: Request | undefined
  ): Promise<Error> => {
    const failure =
      cause instanceof Error
        ? cause
        : new Error("The request failed.", { cause });

    await hook(failure, sent);

    return failure;
  };

/** Where `debug` sends each attempt's entry, if anywhere. */
const reporterOf = (
  debug: PealOptions["debug"]
): ((entry: PealDebugEntry) => void) | undefined => {
  if (debug === true) {
    return consoleReport;
  }

  return debug === undefined || debug === false ? undefined : debug;
};

/** A call's `meta`, which the generated options carry untyped to interceptors. */
const isMeta = (value: unknown): value is ClientMeta =>
  typeof value === "object" && value !== null;

/**
 * A client with one method per operation, grouped as in the API: the
 * operation `posts.create` is `peal.posts.create({ body })`. It sends
 * `apiKey`, else `PEAL_API_KEY`; with neither, each call fails before
 * anything is sent. Errors come
 * back as `error`, unless the call sets `throwOnError`: a `PealApiError`
 * carrying the fields of the API's envelope (`_tag`, `code`, `message`,
 * `requestId`) and `httpStatus`, a `PealConnectionError` when no answer
 * came, or a `PealTimeoutError` when it did not come in time.
 *
 * Each attempt may take `timeoutMs`, the answer's body included. A call
 * is sent again, up to `maxRetries` times, after a 429 that says when to
 * come back (60 seconds at most). A GET, HEAD, OPTIONS or DELETE, and a
 * PUT, POST or PATCH that carries an `idempotency-key`, are also sent
 * again after a dropped connection, a timeout, or a 408, 500, 502, 503 or
 * 504 answer, with the same key and body. Once the first attempt
 * succeeded, the server gives its answer back to the same request under
 * the same key; after a failure it runs the request again. The few
 * operations the server always runs again, such as creating a webhook
 * endpoint or rotating its secret, and the writes that may have acted
 * outside Peal before failing (ads writes, a mention reply, a workflow
 * trigger, a playlist or board create) are not sent again unless their
 * `meta` sets `idempotent`. A call that may be sent again, refused with `409
 * idempotency_key_in_use` because the first attempt still runs, is sent
 * again once its `Retry-After` has passed. A call's `meta` overrides
 * `maxRetries` and `timeoutMs`, and `idempotent` whether it is sent again.
 * A call made with its own `fetch` is sent once, with no time limit, and a
 * failure to reach the server comes back as the error that fetch threw. A
 * call made with its own `client` is that client's call in every respect:
 * no key, no idempotency key, no hooks, no path check, no error classes.
 *
 * A POST, PUT or PATCH sent without an `idempotency-key`, or with an
 * empty one, gets a random one (a bulk import excepted, whose `importKey` is its key), and every
 * attempt sends the same key. Read it from the result's or the error's `request`.
 *
 * Give a call's own `headers` as a plain object: a call that sends a body
 * keeps nothing of a `Headers` instance or of an array of pairs.
 */
export const createPeal = (options: PealOptions = {}): Peal => {
  const maxRetries = checkedRetries(
    options.maxRetries ?? defaultMaxRetries,
    "maxRetries"
  );

  const timeoutMs = checkedTimeout(
    options.timeoutMs ?? defaultTimeoutMs,
    "timeoutMs"
  );

  const client = createClient(
    createConfig({
      auth: keyCallback(options.apiKey),
      baseUrl: options.baseUrl ?? defaultBaseUrl,
      headers: identity,
    })
  );

  // `setConfig` merges headers, so the default `Content-Type` stays.
  if (options.headers !== undefined) {
    client.setConfig({ headers: options.headers });
  }

  if (options.workspace !== undefined) {
    client.setConfig({ headers: { "peal-workspace": options.workspace } });
  }

  client.setConfig({
    // A call with no key, or with a path value that is empty, `.` or `..`,
    // is refused before sending.
    requestValidator: async (resolved) => {
      refuseMissingKey(hasHeaders(resolved) ? resolved.headers : undefined);

      if (hasPathValues(resolved)) {
        refuseDotSegments(resolved.path);
      }

      return await Promise.resolve(resolved);
    },
    fetch: retryingFetch({
      defaults: { maxRetries, timeoutMs },
      fetch: options.fetch,
      report: reporterOf(options.debug),
    }),
  });

  /** Records how the call is attempted. It runs last, so it sees the key. */
  const recordAttempts = (
    request: Request,
    opts: ResolvedRequestOptions
  ): Request => {
    const meta: ClientMeta =
      "meta" in opts && isMeta(opts.meta) ? opts.meta : {};

    recordSettings(request, {
      maxRetries:
        meta.maxRetries === undefined
          ? maxRetries
          : checkedRetries(meta.maxRetries, "meta.maxRetries"),
      replaySafe: meta.idempotent ?? isReplaySafeCall(request, opts.url),
      timeoutMs:
        meta.timeoutMs === undefined
          ? timeoutMs
          : checkedTimeout(meta.timeoutMs, "meta.timeoutMs"),
    });

    return request;
  };

  const { onError, onRequest, onResponse } = options;

  // In this order: the key, then the caller's hook, which sees the key and
  // may set headers, then the settings, so a header the hook set counts.
  client.interceptors.request.use(addIdempotencyKey);

  if (onRequest !== undefined) {
    client.interceptors.request.use(beforeSending(onRequest));
  }

  client.interceptors.request.use(recordAttempts);

  if (onResponse !== undefined) {
    client.interceptors.response.use(onAnswer(onResponse));
  }

  client.interceptors.error.use(toPealError);

  if (onError !== undefined) {
    client.interceptors.error.use(onFailure(onError));
  }

  return new Peal({ client });
};
