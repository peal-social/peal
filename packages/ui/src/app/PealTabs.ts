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
 * Effectcn segmented pill tab control built on `effect/ui/kit`'s `Tabs`:
 * provides roving tabindex, ArrowLeft/ArrowRight/Home/End navigation, and calm active pill styling.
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
                  "inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-lg bg-zinc-100/90 p-0.5 dark:bg-zinc-900",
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
                        "inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-[13px] font-medium transition-all cursor-pointer select-none",
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/15 dark:focus-visible:ring-zinc-400/25",
                        selected
                          ? "bg-white text-zinc-950 shadow-2xs dark:bg-zinc-800 dark:text-zinc-50"
                          : "text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100",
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
                          "text-[11px] font-medium tabular-nums",
                          selected
                            ? "text-zinc-600 dark:text-zinc-300"
                            : "text-zinc-500 dark:text-zinc-400",
                        ),
                      )
                      .children(item.badge),
                );
            }),
          ),
      ),
  });
