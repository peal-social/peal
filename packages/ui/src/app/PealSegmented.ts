import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import { segmentedItemClass, segmentedTrackClass } from "./segmentedTrack.ts";

export interface PealSegmentedItem<T extends string, M, C extends View.Children<M> = []> {
  readonly ariaLabel?: string;
  readonly children: C;
  readonly id: T;
}

export interface PealSegmentedOptions<T extends string, M, C extends View.Children<M> = []> {
  readonly ariaLabel: string;
  readonly className?: string;
  readonly items: readonly PealSegmentedItem<T, M, C>[];
  readonly key?: string;
  readonly onSelect: (id: T) => M;
  readonly value: T | null;
}

/**
 * Segmented track of toggle buttons for one setting with a few values, such as a chart range.
 * Use `pealTabs` when the choice swaps the content below it.
 */
export const pealSegmented = <T extends string, M, C extends View.Children<M> = []>(
  h: Html.H<M>,
  options: PealSegmentedOptions<T, M, C>,
) => {
  const root = options.key === undefined ? h.div : h.div.key(options.key);

  return root
    .attrs({ "aria-label": options.ariaLabel, role: "group" })
    .class(cx(segmentedTrackClass, options.className))
    .children(
      options.items.map((item) => {
        const selected = item.id === options.value;

        return h.button
          .key(item.id)
          .attrs({
            "aria-label": item.ariaLabel,
            "aria-pressed": selected ? "true" : "false",
            "data-slot": "segment",
            title: item.ariaLabel,
            type: "button",
          })
          .class(segmentedItemClass(selected))
          .on("click", options.onSelect(item.id))
          .children(item.children);
      }),
    );
};
