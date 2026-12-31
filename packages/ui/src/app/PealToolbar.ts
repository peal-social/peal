import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { pealIcon, pealIcons } from "./PealIcon.ts";
import type { PealSelectOption } from "./PealSelect.ts";
import { pealSelect } from "./PealSelect.ts";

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
export const pealToolbar = <M, L extends View.Children<M> = []>(
  h: Html.H<M>,
  options: PealToolbarOptions<M, L>,
) => {
  const { filters = [], leading, search } = options;

  return h.div.class("flex flex-wrap items-center justify-between gap-2").children(
    leading !== undefined && h.div.class("max-w-full max-sm:w-full").children(leading),
    (search !== undefined || filters.length > 0) &&
      h.div.class("flex flex-wrap items-center gap-2 max-sm:w-full").children(
        search !== undefined &&
          h.div.class("relative max-sm:w-full sm:w-64").children(
            pealIcon(
              h,
              pealIcons.search,
              "pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-ui-fg-muted",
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
                "h-8 w-full rounded-md bg-ui-bg-field pr-2.5 pl-8 txt-compact-small text-ui-fg-base placeholder:text-ui-fg-muted shadow-borders-base transition-fg hover:bg-ui-bg-field-hover focus-visible:shadow-borders-interactive-with-active focus:outline-none sm:w-64",
              )
              .value(search.value)
              .on("input", ({ value }) => search.onChange(value)),
          ),
        filters.map((filter) =>
          pealSelect(h, {
            className: "max-sm:min-w-32 max-sm:flex-1",
            hideLabel: true,
            id: filter.id,
            label: filter.label,
            onChange: filter.onChange,
            options: filter.options,
            size: "md",
            value: filter.value,
          }),
        ),
      ),
  );
};
