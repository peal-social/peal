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
    "flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-sm transition-colors hover:bg-gray-50 md:grid md:min-h-14 md:gap-4 dark:hover:bg-obsidian-800/50",
    gridClassName,
  );

/** Bordered table: a tinted header row from `md` up, then hairline-divided rows. */
export const PealTable = <M, C extends View.Children<M> = [], F extends View.Children<M> = []>(
  h: Html.H<M>,
  options: PealTableOptions<M, C, F>,
) => {
  const root = options.key === undefined ? h.section : h.section.key(options.key);
  const { columns = [], footer } = options;

  return root
    .class(
      cx(
        "overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-obsidian-700 dark:bg-obsidian-900",
        options.className,
      ),
    )
    .children(
      columns.length > 0 &&
        h.div
          .class(
            cx(
              "hidden h-12 border-b border-gray-200 bg-gray-50 px-4 text-sm font-medium text-gray-500 md:grid md:items-center md:gap-4 dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-obsidian-300",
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
      h.div.class("divide-y divide-gray-200 dark:divide-obsidian-700").children(options.children),
      footer !== undefined &&
        footer.length > 0 &&
        h.div
          .class(
            "flex items-center justify-center border-t border-gray-200 px-4 py-3 dark:border-obsidian-700",
          )
          .children(footer),
    );
};
