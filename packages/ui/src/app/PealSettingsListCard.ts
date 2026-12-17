import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";

export interface PealSettingsListHeaderColumn {
  readonly align?: "left" | "right";
  readonly className?: string;
  readonly label: string;
}

export interface PealSettingsListCardOptions<M, C extends View.Children<M> = []> {
  readonly children: C;
  readonly className?: string;
  readonly columns?: readonly PealSettingsListHeaderColumn[];
  readonly footerText?: string;
  readonly headerClassName?: string;
  readonly key?: string;
  readonly listHeader?: string;
  readonly listHeaderMeta?: string;
}

/**
 * Clean bordered table/list container with plain medium-weight title-case column headers,
 * subtle `divide-y` rows, and optional `Viewing 1–N of N` pagination footer bar.
 */
export const PealSettingsListCard = <M, C extends View.Children<M> = []>(
  h: Html.H<M>,
  options: PealSettingsListCardOptions<M, C>,
) => {
  const root = options.key === undefined ? h.section : h.section.key(options.key);
  const hasColumns = options.columns !== undefined && options.columns.length > 0;
  const hasSimpleHeader =
    !hasColumns && (options.listHeader !== undefined || options.listHeaderMeta !== undefined);

  return root.class(cx("rounded-xl border border-border bg-card", options.className)).children(
    hasSimpleHeader &&
      h.div
        .class(
          "flex items-center justify-between gap-3 rounded-t-xl border-b border-border bg-card px-5 py-3 text-[13px] font-medium text-foreground",
        )
        .children(
          h.span.children(options.listHeader ?? ""),
          options.listHeaderMeta !== undefined &&
            h.span
              .class("text-xs font-normal tabular-nums text-muted-foreground")
              .children(options.listHeaderMeta),
        ),
    hasColumns &&
      options.columns !== undefined &&
      h.div
        .class(
          cx(
            "hidden rounded-t-xl border-b border-border bg-card px-5 py-3 text-[13px] font-medium text-foreground md:grid md:items-center md:gap-4",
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
    h.div.class("divide-y divide-border").children(options.children),
    options.footerText !== undefined &&
      h.div
        .class(
          "flex flex-wrap items-center justify-between gap-2 rounded-b-xl border-t border-border bg-card px-5 py-3 text-xs text-muted-foreground",
        )
        .children(h.span.class("tabular-nums").children(options.footerText)),
  );
};
