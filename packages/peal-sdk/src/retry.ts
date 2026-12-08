// The fetch `createPeal`'s client sends each call through: it gives every
// attempt a time limit, and sends a call again after a rate limit, or after
// a dropped connection, a timeout or a 408, 500, 502, 503 or 504 answer
// when sending it again is safe.
import { abortErrorOf, sleepWithSignal } from "./abortable.ts";
import type { PealDebugEntry } from "./debug.ts";
import { PealConnectionError } from "./peal-connection-error.ts";
import { PealTimeoutError } from "./peal-timeout-error.ts";

/** How one call is attempted. */
export interface AttemptSettings {
  /** Attempts after the first. */
  readonly maxRetries: number;
  /** The limit of one attempt in milliseconds, `Infinity` for none. */
  readonly timeoutMs: number;
  /**
   * Whether the call may be sent again after a failure the server may have
   * acted on: a dropped connection, a timeout, or a 408, 500, 502, 503 or
   * 504 answer.
   */
  readonly replaySafe: boolean;
}

/** The settings of each call, recorded by the client's last request interceptor. */
const settingsByRequest = new WeakMap<Request, AttemptSettings>();

/** Records how a call is attempted, for the request the client built. */
export const recordSettings = (
  request: Request,
  settings: AttemptSettings
): void => {
  settingsByRequest.set(request, settings);
};

/**
 * Methods the client sends again by default. HTTP defines PUT as safe to
 * send twice, but some of Peal's PUTs act again when repeated (an ads
 * budget is reserved again, a post edit is announced again), so a PUT is
 * sent again only when its `meta` sets `idempotent`.
 */
const replaySafeMethods = new Set(["GET", "HEAD", "OPTIONS", "DELETE"]);

/** Whether a request of this method may be sent again by default. */
export const isReplaySafeMethod = (method: string): boolean =>
  replaySafeMethods.has(method.toUpperCase());

/** Answers worth sending again, when sending again is safe. */
const retriedStatuses = new Set([408, 500, 502, 503, 504]);

/** The longest `Retry-After` the client waits out. */
const longestWaitMs = 60_000;

/**
 * The wait before retry `retry` (1 for the first), with no `Retry-After`:
 * 500 ms doubled at each retry, at most 8 s, less up to a quarter at
 * random. `random` is a number from 0 to 1.
 */
export const backoffMs = (retry: number, random: number): number =>
  Math.min(8000, 500 * 2 ** (retry - 1)) * (1 - 0.25 * random);

/**
 * A `Retry-After` header in milliseconds from `now`: whole seconds, or an
 * HTTP date in GMT (0 when it is past). `undefined` when there is none or
 * it cannot be read.
 */
export const retryAfterMs = (
  header: string | null,
  now: number
): number | undefined => {
  const text = header?.trim() ?? "";

  if (/^\d+$/u.test(text)) {
    return Number(text) * 1000;
  }

  // Engines read some bare numbers, such as `1.5`, as dates.
  const date = text.endsWith("GMT") ? Date.parse(text) : Number.NaN;

  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
};

/** What `retryingFetch` is built from. */
export interface RetryingFetchOptions {
  /** The fetch each attempt goes through: the global one, looked up on each call, by default. */
  readonly fetch?: typeof globalThis.fetch;
  /** The settings of a request no interceptor recorded; `replaySafe` then follows its method. */
  readonly defaults: Omit<AttemptSettings, "replaySafe">;
  /** Called once per attempt, for `debug`. */
  readonly report?: (entry: PealDebugEntry) => void;
  /** Waits between attempts; tests pass their own. */
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** A number from 0 to 1; tests pass their own. */
  readonly random?: () => number;
  /** The time in milliseconds; tests pass their own. */
  readonly now?: () => number;
}

/** The wait before sending again after this answer, or `undefined` to return it. */
const waitAfter = (
  response: Response,
  settings: AttemptSettings,
  retry: number,
  clock: { readonly now: number; readonly random: number }
): number | undefined => {
  const header = retryAfterMs(response.headers.get("retry-after"), clock.now);

  // A rate limiter answers before anything runs, so its 429 is safe to
  // send again whatever the method, when it says how long to wait.
  if (response.status === 429) {
    return header !== undefined && header <= longestWaitMs ? header : undefined;
  }

  if (!(settings.replaySafe && retriedStatuses.has(response.status))) {
    return undefined;
  }

  if (header === undefined) {
    return backoffMs(retry, clock.random);
  }

  return header <= longestWaitMs ? header : undefined;
};

/** Frees the connection of an answer that will not be read. */
const discard = async (response: Response): Promise<void> => {
  try {
    await response.body?.cancel();
  } catch {
    // Nothing to free.
  }
};

/** Statuses whose answer cannot carry a body. */
const nullBodyStatuses = new Set([101, 204, 205, 304]);

/** An attempt's outcome: an answer, or what failed. */
type Outcome = { readonly response: Response } | { readonly error: Error };

/**
 * The answer with its body read, so a connection that drops or a limit
 * that fires while the body comes in fails the attempt itself.
 */
const readWhole = async (response: Response): Promise<Outcome> => {
  try {
    const body = nullBodyStatuses.has(response.status)
      ? null
      : await response.arrayBuffer();

    return {
      response: new Response(body, {
        headers: response.headers,
        status: response.status,
        statusText: response.statusText,
      }),
    };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error
          : new Error("The body could not be read.", { cause: error }),
    };
  }
};

/**
 * A fetch that sends each attempt with its own time limit and sends a
 * call again as `AttemptSettings` allow. The request it is given is never
 * read: each attempt sends a copy, so the caller can still read it. The
 * answer it returns has its body read already, so the limit and the
 * retries cover the body too.
 */
export const retryingFetch = (
  options: RetryingFetchOptions
): typeof globalThis.fetch => {
  const sleep = options.sleep ?? sleepWithSignal;
  const random = options.random ?? Math.random;
  const now = options.now ?? Date.now;

  /** One attempt's answer, or what its fetch rejected with. */
  const sendOnce = async (request: Request): Promise<Outcome> => {
    try {
      return { response: await (options.fetch ?? globalThis.fetch)(request) };
    } catch (error) {
      return {
        error:
          error instanceof Error
            ? error
            : new Error("The fetch failed.", { cause: error }),
      };
    }
  };

  const attempt = async (
    original: Request,
    settings: AttemptSettings,
    retry: number
  ): Promise<Response> => {
    const caller = original.signal;

    const timer = Number.isFinite(settings.timeoutMs)
      ? new AbortController()
      : undefined;

    const clock =
      timer === undefined
        ? undefined
        : setTimeout(() => {
            timer.abort(
              new DOMException("The attempt timed out.", "TimeoutError")
            );
          }, settings.timeoutMs);

    const signal =
      timer === undefined ? caller : AbortSignal.any([caller, timer.signal]);

    const last = retry >= settings.maxRetries;
    const started = now();

    /** Tells `debug` about this attempt, and when the next one goes. */
    const reported = (
      outcome: Pick<PealDebugEntry, "error" | "requestId" | "status">,
      retryInMs: number | undefined
    ): void => {
      options.report?.({
        attempt: retry + 1,
        durationMs: Math.max(0, now() - started),
        method: original.method,
        path: new URL(original.url).pathname,
        ...outcome,
        retryInMs,
      });
    };

    let sent = await sendOnce(new Request(original.clone(), { signal }));

    if ("response" in sent) {
      const wait = last
        ? undefined
        : waitAfter(sent.response, settings, retry + 1, {
            now: now(),
            random: random(),
          });

      if (wait !== undefined) {
        clearTimeout(clock);
        reported(
          {
            requestId: sent.response.headers.get("x-request-id") ?? undefined,
            status: sent.response.status,
          },
          wait
        );
        await discard(sent.response);
        await sleep(wait, caller);

        return await attempt(original, settings, retry + 1);
      }

      sent = await readWhole(sent.response);
    }

    clearTimeout(clock);

    if ("response" in sent) {
      reported(
        {
          requestId: sent.response.headers.get("x-request-id") ?? undefined,
          status: sent.response.status,
        },
        undefined
      );

      return sent.response;
    }

    // The caller's own signal: no retry, and its reason.
    if (caller.aborted) {
      reported({ error: sent.error.name }, undefined);

      throw abortErrorOf(caller);
    }

    const failure =
      timer?.signal.aborted === true
        ? new PealTimeoutError(original, settings.timeoutMs, sent.error)
        : new PealConnectionError(original, sent.error);

    const wait =
      last || !settings.replaySafe ? undefined : backoffMs(retry + 1, random());

    reported({ error: sent.error.name }, wait);

    if (wait === undefined) {
      throw failure;
    }

    await sleep(wait, caller);

    return await attempt(original, settings, retry + 1);
  };

  const send = async (
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> => {
    const original =
      input instanceof Request && init === undefined
        ? input
        : new Request(input, init);

    const settings = settingsByRequest.get(original) ?? {
      ...options.defaults,
      replaySafe: isReplaySafeMethod(original.method),
    };

    return await attempt(original, settings, 0);
  };

  // The wrapped fetch's own properties, such as Bun's `preconnect`.
  return Object.assign(send, options.fetch ?? globalThis.fetch);
};
