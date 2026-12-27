import { cx } from "../tokens/cx.ts";

/** @internal The pill track and its items, shared by `PealTabs` and `PealSegmented`. */
export const segmentedTrackClass =
  "inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-full bg-gray-100 p-1 dark:bg-obsidian-950";

/** @internal */
export const segmentedItemClass = (selected: boolean): string =>
  cx(
    "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors select-none",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
    selected
      ? "bg-white text-black shadow-lg dark:bg-obsidian-700 dark:text-white"
      : "text-gray-500 hover:text-gray-900 dark:text-obsidian-400 dark:hover:text-white",
  );
