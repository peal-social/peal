import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { PealIcon, pealIcons } from "./PealIcon.ts";
import type { PealSelectOption } from "./PealSelect.ts";
import { PealSelect } from "./PealSelect.ts";

export interface PealToolbarFilter<M> {
  readonly id: string;
  readonly label: string;
  readonly onChange: (value: string) => M;
  readonly options: readonly PealSelectOption[];
  readonly value: string;
}

export interface PealToolbarOptions<M, L extends View.Children<M> = []> {
  readonly filters?: readonly PealToolbarFilter<M>[];
  /** Tabs that change what the list shows, ahead of the search field. */
  readonly leading?: L;
  readonly search?: {
    readonly label: string;
    readonly onChange: (value: string) => M;
    readonly value: string;
  };
}

/** One row above a list: view tabs, a search field, and one select per filter. */
export const PealToolbar = <M, L extends View.Children<M> = []>(
  h: Html.H<M>,
  options: PealToolbarOptions<M, L>,
) => {
  const { filters = [], leading, search } = options;

  return h.div.class("flex flex-wrap items-center justify-between gap-x-4 gap-y-3").children(
    leading !== undefined && h.div.class("max-w-full max-sm:w-full").children(leading),
    (search !== undefined || filters.length > 0) &&
      h.div.class("flex flex-wrap items-center gap-2 max-sm:w-full lg:gap-4").children(
        search !== undefined &&
          h.div.class("relative w-60 max-sm:w-full").children(
            PealIcon(
              h,
              pealIcons.search,
              "pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-gray-500 dark:text-obsidian-400",
            ),
            h.input
              .attrs({
                "aria-label": search.label,
                "data-slot": "input",
                name: "search",
                placeholder: search.label,
                type: "search",
              })
              .class(
                "block h-10 w-full rounded-xl border border-gray-200 bg-white pr-3 pl-10 text-sm text-gray-950 shadow-xs transition-[border-color,box-shadow] duration-150 placeholder:text-gray-500 focus:border-blue-400 focus:outline-none focus:ring-[3px] focus:ring-blue-500/15 dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-white dark:placeholder:text-obsidian-400",
              )
              .value(search.value)
              .on("input", ({ value }) => search.onChange(value)),
          ),
        filters.map((filter) =>
          PealSelect(h, {
            className: "max-sm:min-w-32 max-sm:flex-1",
            hideLabel: true,
            id: filter.id,
            label: filter.label,
            onChange: filter.onChange,
            options: filter.options,
            value: filter.value,
          }),
        ),
      ),
  );
};
