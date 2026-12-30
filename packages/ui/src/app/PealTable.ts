import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";

export interface PealTableColumn {
  readonly align?: "left" | "right";
  readonly className?: string;
  readonly label: string;
}

export interface PealTableOptions<
  M,
  C extends View.Children<M> = [],
  F extends View.Children<M> = [],
> {
  readonly children: C;
  readonly className?: string;
  readonly columns?: readonly PealTableColumn[];
  /** Shown only while more rows wait to be loaded. */
  readonly footer?: F;
  /** Grid template shared by the header and the rows from `md` up. */
  readonly gridClassName?: string;
  readonly key?: string;
}

/** Class of one table row. Pass the table's `gridClassName` so the cells line up with the header. */
export const pealTableRowClass = (gridClassName: string): string =>
  cx(
    "flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-ui-border-base last:border-b-0 bg-ui-bg-base px-4 py-3 txt-compact-small text-ui-fg-base transition-fg hover:bg-ui-bg-base-hover md:grid md:min-h-12 md:items-center md:gap-4 md:px-6 md:py-2.5",
    gridClassName,
  );

/**
 * Class of the wrapper around a row that has more under it, such as an open log or a post waiting
 * for a decision. The wrapper draws the hairline, so the row and its details read as one.
 */
export const pealTableRowGroupClass =
  "border-b border-ui-border-base last:border-b-0 [&>:first-child]:border-b-0";

/** Elevated table container: a subtle header row from `md` up, then hairline-divided rows. */
export const pealTable = <M, C extends View.Children<M> = [], F extends View.Children<M> = []>(
  h: Html.H<M>,
  options: PealTableOptions<M, C, F>,
) => {
  const root = options.key === undefined ? h.section : h.section.key(options.key);
  const { columns = [], footer } = options;

  return root
    .class(
      cx("overflow-hidden rounded-lg bg-ui-bg-base shadow-elevation-card-rest", options.className),
    )
    .children(
      columns.length > 0 &&
        h.div
          .class(
            cx(
              "hidden h-10 items-center border-b border-ui-border-base bg-ui-bg-subtle px-6 txt-compact-small-plus text-ui-fg-subtle md:grid md:gap-4",
              options.gridClassName,
            ),
          )
          .children(
            columns.map((column, index) =>
              h.span
                .key(`${String(index)}-${column.label}`)
                .class(cx("truncate", column.align === "right" && "text-right", column.className))
                .children(column.label),
            ),
          ),
      h.div.children(options.children),
      footer !== undefined &&
        footer.length > 0 &&
        h.div
          .class(
            "flex items-center justify-center border-t border-ui-border-base px-6 py-3 txt-compact-small text-ui-fg-subtle",
          )
          .children(footer),
    );
};
