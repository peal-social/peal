import type { Html } from "effect/ui/html";
import { Tabs } from "effect/ui/kit";
import { cx } from "../tokens/cx.ts";

export interface PealTabItem<T extends string> {
  readonly badge?: string;
  readonly id: T;
  readonly label: string;
}

export interface PealTabsOptions<T extends string, M> {
  readonly active: T;
  readonly ariaLabel: string;
  readonly className?: string;
  readonly items: readonly PealTabItem<T>[];
  readonly key?: string;
  readonly onSelect: (id: T) => M;
}

/**
 * Segmented Pill Tabs built on `effect/ui/kit`'s `Tabs`:
 * roving tabindex, ArrowLeft/ArrowRight/Home/End navigation, and pill track styling.
 */
export const PealTabs = <T extends string, M>(h: Html.H<M>, options: PealTabsOptions<T, M>) =>
  Tabs(h, {
    key: options.key ?? `peal-tabs-${options.ariaLabel}`,
    onEmit: {
      Selected: () => undefined,
    },
    props: {
      activateOnFocus: false,
      loopFocus: true,
      orientation: "horizontal",
      tabs: options.items.map((item) => ({ value: item.id })),
      value: options.active,
    },
    view: (tabs) =>
      tabs.root(h.div.class("inline-flex max-w-full")).children(
        tabs
          .list(
            h.div
              .attrs({ "aria-label": options.ariaLabel, "data-slot": "tabs-list" })
              .class(
                cx(
                  "inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-full bg-gray-100 p-1 dark:bg-obsidian-950",
                  options.className,
                ),
              ),
          )
          .children(
            options.items.map((item) => {
              const selected = item.id === options.active;

              return tabs
                .tab({
                  element: h.button
                    .attr("data-slot", "tab")
                    .class(
                      cx(
                        "inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-xs font-medium transition-colors cursor-pointer select-none",
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/25",
                        selected
                          ? "bg-white text-black shadow-xs dark:bg-obsidian-800 dark:text-white"
                          : "text-gray-500 hover:text-gray-900 dark:text-obsidian-400 dark:hover:text-white",
                      ),
                    )
                    .on("click", options.onSelect(item.id)),
                  value: item.id,
                })
                .children(
                  item.label,
                  item.badge !== undefined &&
                    h.span
                      .class(
                        cx(
                          "rounded-full px-1.5 py-0.5 text-[10.5px] font-medium leading-none tabular-nums",
                          selected
                            ? "bg-gray-100 text-gray-700 dark:bg-obsidian-700 dark:text-obsidian-200"
                            : "text-gray-400 dark:text-obsidian-500",
                        ),
                      )
                      .children(item.badge),
                );
            }),
          ),
      ),
  });
