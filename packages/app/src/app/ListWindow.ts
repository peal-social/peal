import { formatViewingCount } from "@peal/ui/app";

/** Default bounded initial window size for large workspace lists and grids. */
export const DEFAULT_LIST_PAGE_SIZE = 50;

/**
 * Memoizes a pure derivation by shallow `Object.is` comparison against its last call's arguments.
 * Keeps derived arrays referentially stable across unrelated renders so `h.lazy` can skip subtrees.
 */
export const memoizeLast = <const A extends readonly unknown[], R>(
  compute: (...args: A) => R,
): ((...args: A) => R) => {
  let hasLast = false;
  let lastArgs: A | undefined;
  let lastResult: R;

  return (...args: A): R => {
    if (
      !hasLast ||
      lastArgs === undefined ||
      lastArgs.length !== args.length ||
      args.some((arg, idx) => !Object.is(arg, lastArgs?.[idx]))
    ) {
      lastResult = compute(...args);
      lastArgs = args;
      hasLast = true;
    }

    return lastResult;
  };
};

/**
 * Slices `items` to at most `visibleCount` entries while keeping `pinnedId` visible when a newly
 * created or edited item sorts past the active window.
 */
export const selectListWindow = <T extends { readonly id: string }>(
  items: readonly T[],
  visibleCount: number,
  pinnedId?: string | null,
): readonly T[] => {
  if (items.length <= visibleCount) {
    return items;
  }

  const slice = items.slice(0, visibleCount);
  if (pinnedId === null || pinnedId === undefined) {
    return slice;
  }

  const pinnedIdx = items.findIndex((item) => item.id === pinnedId);
  if (pinnedIdx < visibleCount) {
    return slice;
  }

  const pinned = items[pinnedIdx];

  return pinned !== undefined ? [...slice, pinned] : slice;
};

/** Formats the viewing-count footer, preserving total context when filters narrow the list. */
export const formatWindowedFooterText = (input: {
  readonly matched: number;
  readonly noun: string;
  readonly shown: number;
  readonly suffix?: string;
  readonly total: number;
}): string => {
  const base =
    input.shown < input.matched
      ? `${formatViewingCount(input.shown, input.matched, input.noun)}${input.matched < input.total ? ` (${String(input.total)} total)` : ""}`
      : formatViewingCount(input.matched, input.total, input.noun);

  return input.suffix !== undefined ? `${base}${input.suffix}` : base;
};

/** Accessible label for incremental pagination buttons. */
export const showMoreLabel = (shown: number, matched: number): string =>
  `Show more (showing ${String(shown)} of ${String(matched)})`;
