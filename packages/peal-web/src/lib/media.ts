import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { Subscription } from "effect/ui";

export const DESKTOP_SPLIT_QUERY = "(width > 1024px)";

/**
 * Synchronously reads whether a CSS media query currently matches.
 * Defaults to `fallback` (`true` for desktop) when `window.matchMedia` is
 * unavailable (e.g. non-browser test hosts).
 */
export const readMediaQuery = (query: string, fallback = true): boolean => {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return fallback;
  }
  return window.matchMedia(query).matches;
};

/**
 * Reactive Effect UI subscription tracking `window.matchMedia(query)` changes
 * cleanly with automatic scoped listener cleanup on unmount.
 */
export const matchMediaSubscription = <Msg>(
  query: string,
  toMessage: (matches: boolean) => Msg,
  fallback = true,
): Subscription.Subscription<Msg> =>
  Subscription.make("peal/media-query", [query], () =>
    Stream.callback<boolean>((queue) =>
      Effect.gen(function* () {
        if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
          Queue.offerUnsafe(queue, fallback);
          return;
        }
        const mql = window.matchMedia(query);
        Queue.offerUnsafe(queue, mql.matches);
        const onChange = (event: MediaQueryListEvent) => {
          Queue.offerUnsafe(queue, event.matches);
        };
        mql.addEventListener("change", onChange);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            mql.removeEventListener("change", onChange);
          }),
        );
      }),
    ).pipe(Stream.map(toMessage)),
  );
