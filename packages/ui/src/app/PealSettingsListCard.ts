import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";

export interface PealSettingsListHeaderColumn {
  readonly align?: "left" | "right";
  readonly className?: string;
  readonly label: string;
}

export interface PealSettingsListCardOptions<
  M,
  C extends View.Children<M> = [],
  F extends View.Children<M> = [],
> {
  readonly children: C;
  readonly className?: string;
  readonly columns?: readonly PealSettingsListHeaderColumn[];
  readonly footerAction?: F;
  readonly footerText?: string;
  readonly headerClassName?: string;
  readonly key?: string;
  readonly listHeader?: string;
  readonly listHeaderMeta?: string;
}

/**
 * List / DataTable card with rounded-2xl border, hairline `divide-y` rows,
 * clean column headers, and optional pagination footer strip.
 */
export const PealSettingsListCard = <
  M,
  C extends View.Children<M> = [],
  F extends View.Children<M> = [],
>(
  h: Html.H<M>,
  options: PealSettingsListCardOptions<M, C, F>,
) => {
  const root = options.key === undefined ? h.section : h.section.key(options.key);
  const hasColumns = options.columns !== undefined && options.columns.length > 0;
  const hasSimpleHeader =
    !hasColumns && (options.listHeader !== undefined || options.listHeaderMeta !== undefined);

  return root
    .class(
      cx(
        "overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-obsidian-700 dark:bg-obsidian-900",
        options.className,
      ),
    )
    .children(
      hasSimpleHeader &&
        h.div
          .class(
            "flex items-center justify-between gap-3 border-b border-gray-200 bg-gray-50/70 px-5 py-3 text-xs font-medium text-gray-700 dark:border-obsidian-800 dark:bg-obsidian-950/40 dark:text-obsidian-200",
          )
          .children(
            h.span.children(options.listHeader ?? ""),
            options.listHeaderMeta !== undefined &&
              h.span
                .class("text-xs font-normal tabular-nums text-gray-500 dark:text-obsidian-400")
                .children(options.listHeaderMeta),
          ),
      hasColumns &&
        options.columns !== undefined &&
        h.div
          .class(
            cx(
              "hidden border-b border-gray-200 bg-gray-50/70 px-5 py-3 text-xs font-medium text-gray-500 md:grid md:items-center md:gap-4 dark:border-obsidian-800 dark:bg-obsidian-950/40 dark:text-obsidian-400",
              options.headerClassName,
            ),
          )
          .children(
            options.columns.map((column) =>
              h.span
                .key(column.label)
                .class(cx(column.align === "right" && "text-right", column.className))
                .children(column.label),
            ),
          ),
      h.div.class("divide-y divide-gray-200 dark:divide-obsidian-800").children(options.children),
      (options.footerText !== undefined ||
        (options.footerAction !== undefined && options.footerAction.length > 0)) &&
        h.div
          .class(
            "flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 bg-gray-50/50 px-5 py-3 text-xs text-gray-500 dark:border-obsidian-800 dark:bg-obsidian-950/30 dark:text-obsidian-400",
          )
          .children(
            options.footerText !== undefined &&
              h.span.class("tabular-nums").children(options.footerText),
            options.footerAction !== undefined &&
              options.footerAction.length > 0 &&
              h.div.class("flex shrink-0 items-center gap-2").children(options.footerAction),
          ),
    );
};
