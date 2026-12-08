// What `createPeal`'s `debug` option reports about each attempt of a call.
// An entry never holds a header, a body or a query string: headers carry
// the key, and a query string can carry ids or search text.

/** What `debug` reports about one attempt. Never headers, bodies or query strings. */
export interface PealDebugEntry {
  readonly method: string;
  /** The URL's path only, such as `/api/v1/posts/p_1`. */
  readonly path: string;
  /** 1 for the first attempt. */
  readonly attempt: number;
  readonly durationMs: number;
  /** The answer's status, when an answer came. */
  readonly status?: number;
  /** The answer's `x-request-id`, when an answer came with one. */
  readonly requestId?: string;
  /** The name of the failure (`TimeoutError`, `TypeError`…), when no answer came. */
  readonly error?: string;
  /** The wait before the next attempt, when the client sends the call again. */
  readonly retryInMs?: number;
}

/** Writes one line per attempt with `console.debug`. */
export const consoleReport = (entry: PealDebugEntry): void => {
  const outcome = [
    entry.status === undefined ? entry.error : String(entry.status),
    entry.requestId,
  ].filter((part) => part !== undefined);

  const retry =
    entry.retryInMs === undefined
      ? ""
      : `, sending again in ${Math.round(entry.retryInMs)} ms`;

  console.debug(
    `peal: ${entry.method} ${entry.path} attempt ${entry.attempt}: ${outcome.join(" ")} in ${Math.round(entry.durationMs)} ms${retry}`
  );
};
