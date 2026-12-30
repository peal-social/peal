import { cx } from "../tokens/cx.ts";

/** @internal The segmented track and its items, shared by `pealTabs` and `pealSegmented`. */
export const segmentedTrackClass =
  "inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-lg border border-ui-border-base bg-ui-bg-subtle p-0.5";

/** @internal */
export const segmentedItemClass = (selected: boolean): string =>
  cx(
    "inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2.5 txt-compact-small-plus whitespace-nowrap select-none transition-fg outline-hidden focus-visible:shadow-borders-focus",
    selected
      ? "bg-ui-bg-base text-ui-fg-base shadow-elevation-card-rest"
      : "text-ui-fg-subtle hover:text-ui-fg-base",
  );
