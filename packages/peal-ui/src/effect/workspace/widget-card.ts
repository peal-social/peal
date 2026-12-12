import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../cx";

/**
 * One piece of a range line: text, and the ISO date it shows when it is one
 * end of the range (drawn in a `time` element with that `datetime`).
 */
export interface WidgetRangePart {
  readonly text: string;
  readonly dateTime?: string;
}

/** The colour of a metric's change: more, fewer or the same. */
export type WidgetMetricTone = "destructive" | "neutral" | "success";

const metricToneClass: Readonly<Record<WidgetMetricTone, string>> = {
  destructive: "text-destructive-text",
  neutral: "text-ink-muted",
  success: "text-success-text",
};

/**
 * An analytics widget (DESIGN.md, Analytics widgets; `analyticsWidgetPx`): a
 * card with the settings card's surface (`10px` corners, `--card`, no border,
 * `--shadow-settings-card`), padding `16px`, a size container named
 * `analytics-widget`. From a `480px` card (`widget-wide:`) the header is one
 * `28px` line: the `h2` title (`small` at weight `500`, truncating), then
 * `8px` after it the `controls` (the selects) and the `menu` (the `⋯`), `4px`
 * apart; the range line sits under them, across the card. Narrower, the `⋯` stays at the
 * end of the title's line and the selects take their own line under the range
 * line, `8px` below it, from the start (a trigger's text `6px` in, as its
 * compact box starts at the card's content edge). The body follows `12px` below.
 */
export const uiWidgetCard = <Msg, RC = never, RM = never, RB = never>(
  h: Html.H<Msg>,
  options: {
    readonly title: string;
    /** Heading level for the card title (defaults to `2`; use `3` inside an `h2` section or `4` inside an `h3` section). */
    readonly headingLevel?: 2 | 3 | 4;
    /** The title is an identifier (an ID, a short code): Geist Mono at weight `450`. */
    readonly titleMono?: boolean;
    /** The range line's parts: text, with each end's ISO date. */
    readonly range?: readonly WidgetRangePart[];
    /** The widget's selects (period, channel). */
    readonly controls?: readonly View.Input<Msg, RC>[];
    /** The widget's `⋯` menu, always on the title's line at its end. */
    readonly menu?: View.Input<Msg, RM>;
    readonly className?: string;
  },
  ...body: readonly View.Input<Msg, RB>[]
) =>
  h.div
    .attr("data-slot", "widget-card")
    .class(
      cx(
        "@container/analytics-widget flex min-w-0 flex-col gap-3 rounded-card bg-card p-4 text-card-foreground shadow-settings-card",
        options.className,
      ),
    )
    .children(
      h.div
        .attr("data-slot", "widget-header")
        .class(
          "grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-1 gap-y-0.5 widget-wide:grid-cols-[minmax(0,1fr)_auto_auto]",
        )
        .children(
          (options.headingLevel === 4 ? h.h4 : options.headingLevel === 3 ? h.h3 : h.h2)
            .attr("data-slot", "widget-title")
            .class(
              cx(
                "col-start-1 row-start-1 flex min-h-7 min-w-0 items-center pe-1 text-ui text-foreground",
                options.titleMono === true ? "font-mono font-normal" : "font-medium",
              ),
            )
            .children(h.span.class("truncate").children(options.title)),
          options.range !== undefined &&
            h.p
              .attr("data-slot", "widget-range")
              .class(
                "col-span-2 col-start-1 row-start-2 truncate text-ui-xs font-normal text-ink-muted tabular-nums widget-wide:col-span-3",
              )
              .children(
                ...options.range.map((part) =>
                  part.dateTime === undefined
                    ? part.text
                    : h.time.attr("datetime", part.dateTime).children(part.text),
                ),
              ),
          options.controls !== undefined &&
            options.controls.length > 0 &&
            h.div
              .attr("data-slot", "widget-controls")
              .class(
                "col-span-2 col-start-1 row-start-3 mt-1.5 flex min-w-0 flex-nowrap items-center gap-1 widget-wide:col-span-1 widget-wide:col-start-2 widget-wide:row-start-1 widget-wide:mt-0 widget-wide:justify-end",
              )
              .children(...options.controls),
          options.menu !== undefined &&
            h.div
              .attr("data-slot", "widget-menu")
              .class(
                "col-start-2 row-start-1 flex items-center justify-end widget-wide:col-start-3",
              )
              .children(options.menu),
        ),
      ...body,
    );

/**
 * A widget's metric (DESIGN.md, Analytics widgets): no card of its own. The
 * label (`mini` at weight `500` in `--ink-muted`), `4px` under it the value
 * in `title2` at weight `600` with `tabular-nums`, its change `8px` after it
 * on its baseline (`mini` at weight `450`, coloured by `tone`; the words say
 * the direction), then the caption `4px` below in `mini` in `--ink-muted`.
 */
export const uiWidgetMetric = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly label?: string;
    readonly value: string;
    readonly delta?: string;
    readonly tone?: WidgetMetricTone;
    readonly caption?: string;
    readonly className?: string;
  },
) =>
  h.div
    .attr("data-slot", "widget-metric")
    .class(cx("flex min-w-0 flex-col", options.className))
    .children(
      options.label !== undefined &&
        h.span.class("text-ui-xs font-medium text-ink-muted").children(options.label),
      h.div
        .class(
          cx(
            options.label !== undefined && "mt-1",
            "flex min-w-0 flex-wrap items-baseline gap-x-2",
          ),
        )
        .children(
          h.span
            .attr("data-slot", "widget-metric-value")
            .class("text-title2 font-semibold text-foreground tabular-nums")
            .children(options.value),
          options.delta !== undefined &&
            h.span
              .attr("data-slot", "widget-metric-delta")
              .class(
                cx(
                  "text-ui-xs font-normal tabular-nums",
                  metricToneClass[options.tone ?? "neutral"],
                ),
              )
              .children(options.delta),
        ),
      options.caption !== undefined &&
        h.span
          .class("mt-1 text-ui-xs font-normal text-ink-muted tabular-nums")
          .children(options.caption),
    );

/**
 * A selectable card button (DESIGN.md, Media, Blogs, and Ads): a `10px`-corner
 * card on `--card` with `--shadow-panel` and a `1px` hairline, `min-h-11` for
 * touch targets, `aria-pressed` and `data-selected`, and `ring-1 ring-brand-focus`
 * while selected. Children must be HTML5 phrasing content (such as `<span>`).
 */
export const uiSelectableCard = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly key?: string;
    readonly selected: boolean;
    readonly slot?: string;
    readonly onPress: Msg;
    readonly className?: string;
  },
  ...children: readonly View.Input<Msg, R>[]
) => {
  const button = h.button;
  const keyed = options.key === undefined ? button : button.key(options.key);

  return keyed
    .attrs({
      "aria-pressed": options.selected ? "true" : "false",
      "data-selected": options.selected ? "true" : "false",
      "data-slot": options.slot ?? "selectable-card",
      type: "button",
    })
    .class(
      cx(
        "flex min-h-11 w-full cursor-pointer flex-col gap-2 rounded-card border border-hairline bg-card p-3 text-left shadow-panel transition-colors duration-(--speed-control-fade) ease-control focus-visible:outline-1 focus-visible:outline-brand-focus",
        options.selected ? "ring-1 ring-brand-focus" : "hover:bg-control-hover",
        options.className,
      ),
    )
    .on("click", () => options.onPress)
    .children(...children);
};
