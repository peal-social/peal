// Waiting that an `AbortSignal` can cut short, shared by the client's
// retries and `waitForMedia`.

/**
 * What an aborted signal rejects with: its reason when it is an `Error`,
 * otherwise an `AbortError` whose `cause` is the reason.
 */
export const abortErrorOf = (signal: AbortSignal): Error => {
  const reason: unknown = signal.reason;

  if (reason instanceof Error) {
    return reason;
  }

  const error = new DOMException("The operation was aborted.", "AbortError");

  Object.defineProperty(error, "cause", {
    configurable: true,
    value: reason,
    writable: true,
  });

  return error;
};

/** Waits `ms` milliseconds, or rejects as soon as `signal` is aborted. */
export const sleepWithSignal = async (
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
