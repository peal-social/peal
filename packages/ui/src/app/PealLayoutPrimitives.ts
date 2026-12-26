import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import { PealIcon, pealIcons } from "./PealIcon.ts";

/**
 * Soft container surface (`rounded-2xl bg-gray-50 dark:bg-obsidian-900`).
 */
export const PealShadowBox = <M, C extends View.Children<M> = []>(
  h: Html.H<M>,
  options: {
    readonly children: C;
    readonly className?: string;
    readonly key?: string;
  },
) => {
  const root = options.key === undefined ? h.div : h.div.key(options.key);

  return root
    .class(
      cx(
        "w-full rounded-2xl border border-transparent bg-gray-50 p-6 dark:border-obsidian-700 dark:bg-obsidian-900",
        options.className,
      ),
    )
    .children(options.children);
};

/**
 * 3-column hairline-divided overview widget strip (`rounded-2xl border`).
 */
export const PealWidgetRow = <M, C extends View.Children<M> = []>(
  h: Html.H<M>,
  options: {
    readonly children: C;
    readonly className?: string;
    readonly columns?: 2 | 3;
    readonly key?: string;
  },
) => {
  const root = options.key === undefined ? h.div : h.div.key(options.key);
  const gridCols = options.columns === 2 ? "lg:grid-cols-2" : "lg:grid-cols-3";

  return root
    .class(
      cx(
        "overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-obsidian-700 dark:bg-obsidian-900",
        options.className,
      ),
    )
    .children(
      h.div.class(cx("-mr-px -mb-px grid grid-cols-1", gridCols)).children(options.children),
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
  readonly className?: string;
  readonly headline?: H;
  readonly key?: string;
  readonly title: string;
}

/**
 * Crisp 296px+ dashboard widget cell with header, large metric headline,
 * top-right link action, and scrollable hairline-divided body.
 */
export const PealWidgetContainer = <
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
      cx(
        "flex min-h-[296px] flex-col gap-5 overflow-hidden border-r border-b border-gray-200 dark:border-obsidian-700",
        options.className,
      ),
    )
    .children(
      h.div
        .class("flex shrink-0 flex-col gap-2 px-6 pt-6")
        .children(
          h.div
            .class("flex items-center justify-between gap-3")
            .children(
              h.h2
                .class("min-w-0 truncate text-sm font-medium text-gray-900 dark:text-white")
                .children(options.title),
              options.action !== undefined && h.div.class("shrink-0").children(options.action),
            ),
          options.headline !== undefined && h.div.children(options.headline),
        ),
      h.div.class("flex flex-1 flex-col overflow-y-auto px-6 pb-5").children(options.children),
    );
};

/** Subtle top-right arrow button inside a `PealWidgetContainer`. */
export const PealWidgetLink = <M>(
  h: Html.H<M>,
  options: {
    readonly ariaLabel: string;
    readonly href?: string;
    readonly onPress: M;
  },
) =>
  h.button
    .attrs({
      "aria-label": options.ariaLabel,
      "data-slot": "icon-button",
      type: "button",
    })
    .class(
      "inline-flex h-7 w-7 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-obsidian-400 dark:hover:bg-obsidian-800 dark:hover:text-white cursor-pointer",
    )
    .on("click", options.onPress)
    .children(PealIcon(h, pealIcons.arrowUpRight, "h-4 w-4"));

export interface PealListRowOptions<
  M,
  C extends View.Children<M> = [],
  T extends View.Children<M> = [],
> {
  readonly children: C;
  readonly key?: string;
  readonly onPress?: M;
  readonly secondary?: string;
  readonly trailing?: T;
}

/** Hairline-divided row inside Overview widgets: one line of content, an optional muted second line. */
export const PealListRow = <M, C extends View.Children<M> = [], T extends View.Children<M> = []>(
  h: Html.H<M>,
  options: PealListRowOptions<M, C, T>,
) => {
  const row = options.key === undefined ? h.div : h.div.key(options.key);
  const lines = [
    h.span.class("flex min-w-0 items-center gap-2").children(options.children),
    options.secondary !== undefined &&
      h.span
        .class("truncate text-xs text-gray-500 dark:text-obsidian-400")
        .children(options.secondary),
  ];
  const content =
    options.onPress !== undefined
      ? h.button
          .attrs({ type: "button" })
          .class(
            "flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5 rounded-md py-2.5 text-left transition-opacity hover:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          )
          .on("click", options.onPress)
          .children(lines)
      : h.div.class("flex min-w-0 flex-1 flex-col gap-0.5 py-2.5").children(lines);

  return row
    .class(
      "flex items-center justify-between gap-3 border-t border-gray-100 dark:border-obsidian-800",
    )
    .children(
      content,
      options.trailing !== undefined && h.div.class("shrink-0").children(options.trailing),
    );
};

export interface PealMonthlyBarItem<M> {
  readonly formatted: string;
  readonly highlighted?: boolean;
  readonly icon?: View.Content<M, never>;
  readonly key: string;
  readonly label: string;
  readonly onPress?: M;
  readonly tone?: "brand" | "lavender" | "neutral" | "danger";
  readonly value: number;
}

const barToneClass = (tone: PealMonthlyBarItem<never>["tone"], highlighted: boolean): string => {
  if (tone === "danger") {
    return "bg-red-500";
  }
  if (tone === "lavender") {
    return highlighted ? "bg-[#9278f5]" : "bg-[#b9a6ff]/65";
  }
  if (tone === "neutral") {
    return highlighted ? "bg-gray-900 dark:bg-white" : "bg-gray-400/50 dark:bg-obsidian-500/60";
  }
  return highlighted ? "bg-blue-500" : "bg-blue-400/45 dark:bg-blue-400/40";
};

/**
 * Horizontal hairline-divided bar breakdown with tabular-nums alignment
 * and smooth `animate-bar-grow-x` entrance animation.
 */
export const PealMonthlyBars = <M>(
  h: Html.H<M>,
  options: {
    readonly bars: readonly PealMonthlyBarItem<M>[];
    readonly max?: number;
  },
) => {
  const high = Math.max(1, options.max ?? Math.max(0, ...options.bars.map((b) => b.value)));

  return h.div.class("grid grid-cols-[minmax(0,auto)_minmax(3rem,1fr)_auto]").children(
    options.bars.map((bar, index) => {
      const share = Math.max(0, Math.min(1, bar.value / high));
      const highlighted = bar.highlighted === true;
      const labelColor = highlighted
        ? "text-gray-950 dark:text-white font-medium"
        : "text-gray-500 dark:text-obsidian-400";
      const barPct = `${(share * 100).toFixed(1)}%`;

      const cells = [
        h.div
          .class(
            "flex min-w-0 max-w-[45vw] items-center border-t border-gray-100 py-2.5 text-xs sm:max-w-48 dark:border-obsidian-800",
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
            "flex min-w-12 items-center border-t border-gray-100 px-3.5 py-2.5 dark:border-obsidian-800",
          )
          .children(
            h.div
              .class("h-1.5 w-full overflow-hidden rounded-full bg-gray-100 dark:bg-obsidian-800")
              .children(
                bar.value > 0 &&
                  h.div
                    .attr(
                      "style",
                      `width:${barPct};min-width:3px;animation-delay:${String(index * 40)}ms;`,
                    )
                    .class(
                      cx(
                        "h-full origin-left rounded-full motion-safe:animate-bar-grow-x",
                        barToneClass(bar.tone, highlighted),
                      ),
                    ),
              ),
          ),
        h.div
          .class(
            "flex items-center justify-end border-t border-gray-100 py-2.5 text-xs tabular-nums dark:border-obsidian-800",
          )
          .children(h.span.class(labelColor).children(bar.formatted)),
      ];

      if (bar.onPress !== undefined) {
        return h.button
          .key(bar.key)
          .attrs({ type: "button" })
          .class(
            "col-span-3 grid grid-cols-subgrid text-left transition-opacity hover:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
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

export interface PealSettingsGroupOptions<M, C extends View.Children<M> = []> {
  readonly children: C;
  readonly className?: string;
  readonly danger?: boolean;
  readonly description?: string;
  readonly key?: string;
  readonly title?: string;
}

/**
 * Settings section title/caption above a rounded-2xl
 * hairline-divided container (`divide-y`) holding `PealSettingsGroupItem` rows.
 */
export const PealSettingsGroup = <M, C extends View.Children<M> = []>(
  h: Html.H<M>,
  options: PealSettingsGroupOptions<M, C>,
) => {
  const root = options.key === undefined ? h.section : h.section.key(options.key);
  const isDanger = options.danger === true;

  return root
    .class(cx("flex w-full flex-col gap-3", options.className))
    .children(
      (options.title !== undefined || options.description !== undefined) &&
        h.div
          .class("flex flex-col gap-1")
          .children(
            options.title !== undefined &&
              h.h2
                .class("text-[15px] font-medium text-gray-950 dark:text-white")
                .children(options.title),
            options.description !== undefined &&
              h.p
                .class("text-xs leading-snug text-gray-500 dark:text-obsidian-400")
                .children(options.description),
          ),
      h.div
        .class(
          cx(
            "flex w-full flex-col divide-y overflow-hidden rounded-2xl border bg-white dark:bg-obsidian-900",
            isDanger
              ? "divide-red-200 border-red-200 dark:divide-red-900/50 dark:border-red-900/60"
              : "divide-gray-200 border-gray-200 dark:divide-obsidian-700 dark:border-obsidian-700",
          ),
        )
        .children(options.children),
    );
};

export interface PealSettingsGroupItemOptions<M, C extends View.Children<M> = []> {
  readonly children?: C;
  readonly description?: string;
  readonly key?: string;
  readonly layout?: "split" | "stacked" | "inline";
  readonly title: string;
}

/**
 * Row inside `PealSettingsGroup` supporting `split`, `stacked`,
 * and `inline` layouts.
 */
export const PealSettingsGroupItem = <M, C extends View.Children<M> = []>(
  h: Html.H<M>,
  options: PealSettingsGroupItemOptions<M, C>,
) => {
  const layout = options.layout ?? "split";
  const row = options.key === undefined ? h.div : h.div.key(options.key);

  let rowClass =
    "flex flex-col gap-4 px-6 py-5 md:flex-row md:items-start md:justify-between md:gap-8";
  let labelClass = "flex w-full flex-col gap-1 md:max-w-[48%]";
  let controlClass = "flex w-full flex-col gap-2 md:max-w-[50%] md:items-end";

  if (layout === "stacked") {
    rowClass = "flex flex-col gap-4 px-6 py-5";
    labelClass = "flex w-full flex-col gap-1";
    controlClass = "flex w-full flex-col gap-2";
  } else if (layout === "inline") {
    rowClass = "flex flex-row flex-wrap items-center justify-between gap-4 px-6 py-4";
    labelClass = "flex min-w-0 flex-1 flex-col gap-0.5";
    controlClass = "flex shrink-0 items-center justify-end gap-2";
  }

  return row
    .class(rowClass)
    .children(
      h.div
        .class(labelClass)
        .children(
          h.h3.class("text-sm font-medium text-gray-950 dark:text-white").children(options.title),
          options.description !== undefined &&
            h.p
              .class("text-xs leading-relaxed text-gray-500 dark:text-obsidian-400")
              .children(options.description),
        ),
      options.children !== undefined && h.div.class(controlClass).children(options.children),
    );
};

/**
 * Rounded bordered stack with subtle `divide-y`.
 */
export const PealList = <M, C extends View.Children<M> = []>(
  h: Html.H<M>,
  options: {
    readonly children: C;
    readonly className?: string;
    readonly key?: string;
    readonly size?: "small" | "default";
  },
) => {
  const root = options.key === undefined ? h.div : h.div.key(options.key);

  return root
    .class(
      cx(
        "flex flex-col divide-y divide-gray-200 overflow-hidden border border-gray-200 bg-white dark:divide-obsidian-700 dark:border-obsidian-700 dark:bg-obsidian-900",
        options.size === "small" ? "rounded-xl" : "rounded-2xl",
        options.className,
      ),
    )
    .children(options.children);
};

/**
 * Interactive list row with subtle hover tint.
 */
export const PealListItem = <M, C extends View.Children<M> = []>(
  h: Html.H<M>,
  options: {
    readonly children: C;
    readonly className?: string;
    readonly key?: string;
    readonly selected?: boolean;
    readonly size?: "small" | "default";
  },
) => {
  const root = options.key === undefined ? h.div : h.div.key(options.key);

  return root
    .class(
      cx(
        "flex flex-row flex-wrap items-center justify-between gap-4 transition-colors",
        options.selected === true
          ? "bg-gray-50 dark:bg-obsidian-800"
          : "hover:bg-gray-50/80 dark:hover:bg-obsidian-800/70",
        options.size === "small" ? "px-4 py-3" : "px-6 py-4",
        options.className,
      ),
    )
    .children(options.children);
};
