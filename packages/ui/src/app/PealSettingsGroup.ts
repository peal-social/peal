import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";

export interface PealSettingsGroupOptions<
  M,
  C extends View.Children<M> = [],
  A extends View.Children<M> = [],
> {
  /** Sits at the end of the title line, for something that acts on the whole group. */
  readonly action?: A;
  readonly children: C;
  readonly className?: string;
  readonly description?: string;
  readonly key?: string;
  readonly title?: string;
}

/** Titled section container whose header and rows share one card, divided by hairlines. */
export const pealSettingsGroup = <
  M,
  C extends View.Children<M> = [],
  A extends View.Children<M> = [],
>(
  h: Html.H<M>,
  options: PealSettingsGroupOptions<M, C, A>,
) => {
  const hasHeader =
    options.title !== undefined ||
    options.description !== undefined ||
    (options.action !== undefined && options.action.length > 0);
  const root = options.key === undefined ? h.section : h.section.key(options.key);

  return root
    .class(
      cx(
        "w-full overflow-hidden rounded-lg bg-ui-bg-base shadow-elevation-card-rest divide-y divide-ui-border-base",
        options.className,
      ),
    )
    .children(
      hasHeader &&
        h.div
          .class("flex flex-wrap items-center justify-between gap-3 px-6 py-4")
          .children(
            h.div
              .class("min-w-0")
              .children(
                options.title !== undefined &&
                  h.h2.class("h2-core text-ui-fg-base").children(options.title),
                options.description !== undefined &&
                  h.p
                    .class("mt-0.5 max-w-prose txt-small text-ui-fg-subtle")
                    .children(options.description),
              ),
            options.action !== undefined &&
              h.div.class("flex shrink-0 items-center gap-2").children(options.action),
          ),
      options.children,
    );
};

/** Plain padded row of a `pealSettingsGroup`, for content that isn't a title and a control. */
export const pealSettingsGroupRow = <M, C extends View.Children<M> = []>(
  h: Html.H<M>,
  options: { readonly children: C; readonly className?: string; readonly key?: string },
) => {
  const row = options.key === undefined ? h.div : h.div.key(options.key);

  return row
    .class(cx("flex flex-col gap-4 px-6 py-4", options.className))
    .children(options.children);
};

export interface PealSettingsGroupItemOptions<
  M,
  C extends View.Children<M> = [],
  L extends View.Children<M> = [],
> {
  readonly children?: C;
  readonly description?: string;
  readonly key?: string;
  readonly layout?: "split" | "stacked" | "inline";
  /** An icon or avatar ahead of the title. */
  readonly leading?: L;
  readonly title: string;
}

const itemLayouts = {
  inline: {
    control: "ml-auto flex shrink-0 flex-wrap items-center justify-end gap-2",
    label: "min-w-0 flex-1 basis-44",
    row: "flex flex-wrap items-center justify-between gap-x-4 gap-y-3 md:gap-x-12",
  },
  split: {
    control: "flex w-full flex-col gap-2 md:max-w-1/2",
    label: "w-full md:max-w-1/2",
    row: "flex flex-col gap-4 md:flex-row md:justify-between md:gap-x-12",
  },
  stacked: {
    control: "flex w-full flex-col gap-4",
    label: "w-full md:max-w-prose",
    row: "flex flex-col gap-4",
  },
} as const;

/** Row of a `pealSettingsGroup`: what the setting is on the left, its control on the right. */
export const pealSettingsGroupItem = <
  M,
  C extends View.Children<M> = [],
  L extends View.Children<M> = [],
>(
  h: Html.H<M>,
  options: PealSettingsGroupItemOptions<M, C, L>,
) => {
  const layout = itemLayouts[options.layout ?? "split"];
  const row = options.key === undefined ? h.div : h.div.key(options.key);
  // A title on its own lines up with its field. One with help text starts at the top.
  const splitAlign = options.description === undefined ? "md:items-center" : "md:items-start";

  return row
    .class(cx("px-6 py-4", layout.row, layout === itemLayouts.split && splitAlign))
    .children(
      h.div
        .class(cx("flex items-center gap-3", layout.label))
        .children(
          options.leading !== undefined && h.div.class("shrink-0").children(options.leading),
          h.div
            .class("min-w-0")
            .children(
              h.h3
                .class("txt-compact-small-plus break-words text-ui-fg-base")
                .children(options.title),
              options.description !== undefined &&
                h.p
                  .class("mt-0.5 txt-small break-words text-ui-fg-subtle")
                  .children(options.description),
            ),
        ),
      options.children !== undefined && h.div.class(layout.control).children(options.children),
    );
};
