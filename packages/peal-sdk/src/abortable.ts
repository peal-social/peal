// Waiting that an `AbortSignal` can cut short, shared by the client's
// retries and `waitForMedia`.

/** What an aborted signal rejects with: its reason when it is an `Error`. */
export const abortErrorOf = (signal: AbortSignal): Error => {
  if (signal.reason instanceof Error) {
    return signal.reason;
  }

  return new DOMException("The operation was aborted.", "AbortError");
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
