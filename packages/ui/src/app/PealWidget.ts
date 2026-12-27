import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import { pealIcon, pealIcons } from "./PealIcon.ts";

/** Three widgets side by side, split by hairlines inside one bordered box. */
export const pealWidgetRow = <M, C extends View.Children<M> = []>(
  h: Html.H<M>,
  options: { readonly children: C; readonly key?: string },
) => {
  const root = options.key === undefined ? h.div : h.div.key(options.key);

  return root
    .class(
      "overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-obsidian-700 dark:bg-obsidian-900",
    )
    .children(
      h.div.class("-mr-px -mb-px grid grid-cols-1 xl:grid-cols-3").children(options.children),
    );
};

export interface PealWidgetContainerOptions<
  M,
  C extends View.Children<M> = [],
  H extends View.Children<M> = [],
  A extends View.Children<M> = [],
> {
  readonly action?: A;
  readonly children: C;
  readonly headline?: H;
  readonly key?: string;
  readonly title: string;
}

/** One cell of a `pealWidgetRow`: a title, one large figure, and a few hairline-divided rows. */
export const pealWidgetContainer = <
  M,
  C extends View.Children<M> = [],
  H extends View.Children<M> = [],
  A extends View.Children<M> = [],
>(
  h: Html.H<M>,
  options: PealWidgetContainerOptions<M, C, H, A>,
) => {
  const root = options.key === undefined ? h.section : h.section.key(options.key);

  return root
    .class(
      "flex flex-col gap-6 xl:h-82 overflow-hidden border-r border-b border-gray-200 dark:border-obsidian-700",
    )
    .children(
      h.div
        .class("flex shrink-0 flex-col gap-2 px-6 pt-6")
        .children(
          h.div
            .class("flex items-center justify-between gap-3")
            .children(
              h.h2
                .class("min-w-0 truncate text-sm text-gray-950 dark:text-white")
                .children(options.title),
              options.action !== undefined && h.div.class("shrink-0").children(options.action),
            ),
          options.headline !== undefined && h.div.children(options.headline),
        ),
      h.div.class("flex flex-1 flex-col overflow-y-auto px-6 pb-3").children(options.children),
    );
};

/** "View all" link at the top right of a widget. `target` names the page for screen readers. */
export const pealWidgetLink = <M>(
  h: Html.H<M>,
  options: { readonly onPress: M; readonly target: string },
) =>
  h.button
    .attr("type", "button")
    .class(
      "inline-flex cursor-pointer items-center gap-1 rounded-sm text-sm text-gray-500 transition-colors hover:text-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:-my-3 pointer-coarse:min-h-11 dark:text-obsidian-400 dark:hover:text-white",
    )
    .on("click", options.onPress)
    .children(
      "View all",
      h.span.class("sr-only").children(` in ${options.target}`),
      pealIcon(h, pealIcons.arrowRight, "h-3.5 w-3.5"),
    );

export interface PealListRowOptions<
  M,
  C extends View.Children<M> = [],
  T extends View.Children<M> = [],
> {
  readonly children: C;
  readonly key?: string;
  readonly onPress: M;
  readonly trailing?: T;
}

/** One-line row inside a widget. The whole row opens its item. */
export const pealListRow = <M, C extends View.Children<M> = [], T extends View.Children<M> = []>(
  h: Html.H<M>,
  options: PealListRowOptions<M, C, T>,
) => {
  const row = options.key === undefined ? h.button : h.button.key(options.key);

  return row
    .attr("type", "button")
    .class(
      "flex w-full shrink-0 cursor-pointer items-center justify-between gap-3 border-t border-gray-100 py-2 text-left text-sm text-gray-950 transition-opacity hover:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:min-h-11 dark:border-obsidian-800 dark:text-white",
    )
    .on("click", options.onPress)
    .children(
      h.span.class("flex min-w-0 items-center gap-2").children(options.children),
      options.trailing !== undefined &&
        h.span
          .class("max-w-3/5 shrink-0 truncate tabular-nums text-gray-500 dark:text-obsidian-400")
          .children(options.trailing),
    );
};

export interface PealBarItem<M> {
  readonly formatted: string;
  readonly highlighted?: boolean;
  readonly icon?: View.Content<M, never>;
  readonly key: string;
  readonly label: string;
  readonly onPress?: M;
  readonly value: number;
}

/** Rows of a label, a thin bar, and its value. The highlighted row is ink, the others are muted. */
export const pealBars = <M>(
  h: Html.H<M>,
  options: {
    readonly bars: readonly PealBarItem<M>[];
    readonly max?: number;
  },
) => {
  const high = Math.max(1, options.max ?? Math.max(0, ...options.bars.map((bar) => bar.value)));

  return h.div.class("grid grid-cols-[minmax(0,auto)_minmax(3rem,1fr)_auto]").children(
    options.bars.map((bar, index) => {
      const share = Math.max(0, Math.min(1, bar.value / high));
      const highlighted = bar.highlighted === true;
      const labelColor = highlighted
        ? "text-gray-950 dark:text-white"
        : "text-gray-500 dark:text-obsidian-400";
      const barPct = `${(share * 100).toFixed(1)}%`;

      const cells = [
        h.div
          .class(
            "flex min-w-0 max-w-[45vw] items-center border-t border-gray-100 py-2 text-sm sm:max-w-48 dark:border-obsidian-800",
          )
          .children(
            h.span
              .class(cx("inline-flex min-w-0 items-center gap-2", labelColor))
              .children(
                bar.icon !== undefined && bar.icon,
                h.span.class("truncate").children(bar.label),
              ),
          ),
        h.div
          .class(
            "flex min-w-12 items-center border-t border-gray-100 px-4 py-2 dark:border-obsidian-800",
          )
          .children(
            h.div
              .class("h-1 w-full bg-gray-100 dark:bg-obsidian-800")
              .children(
                bar.value > 0 &&
                  h.div
                    .attr(
                      "style",
                      `width:${barPct};min-width:3px;animation-delay:${String(index * 40)}ms;`,
                    )
                    .class(
                      cx(
                        "h-full origin-left bg-black motion-safe:animate-bar-grow-x dark:bg-white",
                        !highlighted && "opacity-40",
                      ),
                    ),
              ),
          ),
        h.div
          .class(
            "flex items-center justify-end border-t border-gray-100 py-2 text-sm tabular-nums dark:border-obsidian-800",
          )
          .children(h.span.class(labelColor).children(bar.formatted)),
      ];

      if (bar.onPress !== undefined) {
        return h.button
          .key(bar.key)
          .attrs({ type: "button" })
          .class(
            "col-span-3 grid grid-cols-subgrid text-left transition-opacity hover:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:min-h-11 cursor-pointer",
          )
          .on("click", bar.onPress)
          .children(...cells);
      }

      return h.div
        .key(bar.key)
        .class("col-span-3 grid grid-cols-subgrid")
        .children(...cells);
    }),
  );
};
