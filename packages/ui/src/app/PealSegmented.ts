import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";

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
  readonly size?: "sm" | "md";
  readonly value: T | null;
}

/**
 * Pill track of toggle buttons for one setting with a few values, such as a chart range.
 * Use `PealTabs` when the choice swaps the content below it.
 */
export const PealSegmented = <T extends string, M, C extends View.Children<M> = []>(
  h: Html.H<M>,
  options: PealSegmentedOptions<T, M, C>,
) => {
  const root = options.key === undefined ? h.div : h.div.key(options.key);
  const isMedium = options.size === "md";

  return root
    .attrs({ "aria-label": options.ariaLabel, role: "group" })
    .class(
      cx(
        "inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-full bg-gray-100 p-0.5 dark:bg-obsidian-950",
        options.className,
      ),
    )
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
          .class(
            cx(
              "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full text-xs font-medium whitespace-nowrap transition-colors select-none",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              isMedium ? "h-8 px-3.5" : "h-7 px-2.5",
              selected
                ? "bg-white text-black shadow-xs dark:bg-obsidian-700 dark:text-white"
                : "text-gray-500 hover:text-gray-900 dark:text-obsidian-300 dark:hover:text-white",
            ),
          )
          .on("click", options.onSelect(item.id))
          .children(item.children);
      }),
    );
};
