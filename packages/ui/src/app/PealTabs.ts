import type { Html } from "effect/ui/html";
import { Tabs } from "effect/ui/kit";
import { cx } from "../tokens/cx.ts";
import { segmentedItemClass, segmentedTrackClass } from "./segmentedTrack.ts";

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
export const pealTabs = <T extends string, M>(h: Html.H<M>, options: PealTabsOptions<T, M>) =>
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
              .class(cx(segmentedTrackClass, options.className)),
          )
          .children(
            options.items.map((item) => {
              const selected = item.id === options.active;

              return tabs
                .tab({
                  element: h.button
                    .attr("data-slot", "tab")
                    .class(segmentedItemClass(selected))
                    .on("click", options.onSelect(item.id)),
                  value: item.id,
                })
                .children(
                  item.label,
                  item.badge !== undefined &&
                    h.span
                      .class("tabular-nums text-gray-500 dark:text-obsidian-400")
                      .children(item.badge),
                );
            }),
          ),
      ),
  });
