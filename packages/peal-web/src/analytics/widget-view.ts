import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Ellipsis } from "lucide";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { uiBarChart } from "peal-ui/effect/chart";
import { icon } from "peal-ui/effect/icon";
import { uiIconMenu, uiSelect } from "peal-ui/effect/overlays";
import type { MenuItemEntry, SelectOption } from "peal-ui/effect/overlays";
import {
  uiEmptyState,
  uiTable,
  uiTableBody,
  uiTableCell,
  uiTableHead,
  uiTableHeader,
  uiTableRow,
  uiTag,
  uiToggleGroup,
} from "peal-ui/effect/primitives";
import { uiWidgetCard, uiWidgetMetric } from "peal-ui/effect/workspace/widget-card";
import type { WidgetMetricTone, WidgetRangePart } from "peal-ui/effect/workspace/widget-card";
import { dayDate, engagementKeys, trendOf } from "#analytics/report.ts";
import type { Trend } from "#analytics/report.ts";
import type { Figures } from "#analytics/widgets.ts";
import type { Translator } from "#i18n/translator.ts";

// DESIGN.md, Analytics widgets: what a widget draws, shared by the page and
// its workbench so both show the same card from the same code.

/** A calendar day (`YYYY-MM-DD`) at midnight UTC: format it with `timeZone: "UTC"`. */
const dayOf = (day: string): Date => dayDate(CalendarDay.make(day));

const rangeFormat = (locale: string): Intl.DateTimeFormat =>
  new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });

/**
 * A range of calendar days in the page's locale (`formatRange`, medium dates),
 * cut into parts: each end's text carries its ISO date, for a `time` element.
 * A one-day range is one part.
 */
export const rangeParts = (
  locale: string,
  from: string,
  to: string,
): readonly WidgetRangePart[] => {
  const format = rangeFormat(locale);

  if (from === to) {
    return [{ dateTime: from, text: format.format(dayOf(from)) }];
  }

  const parts: { dateTime: string | undefined; text: string }[] = [];

  for (const part of format.formatRangeToParts(dayOf(from), dayOf(to))) {
    const dateTime =
      part.source === "startRange" ? from : part.source === "endRange" ? to : undefined;
    const last = parts.at(-1);

    if (last !== undefined && last.dateTime === dateTime) {
      last.text += part.value;
    } else {
      parts.push({ dateTime, text: part.value });
    }
  }

  return parts.map((part) =>
    part.dateTime === undefined
      ? { text: part.text }
      : { dateTime: part.dateTime, text: part.text },
  );
};

/** The range as one line of text, for a sentence or a heading. */
export const rangeText = (locale: string, from: string, to: string): string =>
  rangeParts(locale, from, to)
    .map((part) => part.text)
    .join("");

/** One calendar day in the page's locale, as a medium date. */
export const dayText = (locale: string, day: string): string =>
  rangeFormat(locale).format(dayOf(day));

export const formatTrend = (
  trend: Trend | null,
  previousKept: boolean,
  tr: Translator,
): { readonly text: string | undefined; readonly tone: WidgetMetricTone } => {
  if (!previousKept || trend === null) {
    return { text: undefined, tone: "neutral" };
  }

  if (trend.change === 0) {
    return { text: tr.t("Analytics.trend.same"), tone: "neutral" };
  }

  const share =
    trend.share === null
      ? ""
      : tr.number(Math.abs(trend.share), { maximumFractionDigits: 0, style: "percent" });
  const shared = trend.share === null ? "no" : "yes";
  const count = tr.number(Math.abs(trend.change));

  if (trend.change > 0) {
    return {
      text: tr.t("Analytics.trend.more", { count, share, shared }),
      tone: "success",
    };
  }

  return {
    text: tr.t("Analytics.trend.fewer", { count, share, shared }),
    tone: "destructive",
  };
};

/** A metric with its change against the days before, when they were kept. */
export const widgetMetric = <Msg>(
  h: Html.H<Msg>,
  tr: Translator,
  options: {
    readonly caption?: string;
    readonly current: number | null;
    readonly label?: string;
    readonly previous?: number | null;
    readonly previousKept?: boolean;
  },
) => {
  const trend =
    options.previous === undefined
      ? { text: undefined, tone: "neutral" as const }
      : formatTrend(trendOf(options.current, options.previous), options.previousKept ?? false, tr);

  return uiWidgetMetric(h, {
    ...(options.caption !== undefined ? { caption: options.caption } : {}),
    ...(trend.text !== undefined ? { delta: trend.text } : {}),
    ...(options.label !== undefined ? { label: options.label } : {}),
    tone: trend.tone,
    value: options.current === null ? "—" : tr.number(options.current),
  });
};

/** A widget with nothing to show: text only, its line an `h3` under the widget's `h2`. */
export const widgetEmpty = <Msg>(h: Html.H<Msg>, title: string) =>
  uiEmptyState(h, { headingLevel: 3, title, variant: "list" });

/**
 * The breakdown of a metric, as tag pills (likes, reposts, replies, quotes;
 * posts by platform): a long name truncates, its count never.
 */
export const widgetBreakdown = <Msg>(
  h: Html.H<Msg>,
  items: readonly { readonly key: string; readonly label: string; readonly value: string }[],
) =>
  h.div
    .attr("data-slot", "widget-breakdown")
    .class("flex min-w-0 flex-wrap gap-1.5")
    .children(
      ...items.map((item) =>
        uiTag(h, { label: `${item.label}:`, value: item.value }).key(item.key),
      ),
    );

/**
 * Engagement over time: the description sentence and, at the end of its
 * line, the Chart / Table switch; the table gives the chart's figures.
 */
export const activityView = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly figures: Figures;
    readonly from: string;
    readonly to: string;
    readonly mode: "chart" | "table";
    readonly onMode: (mode: "chart" | "table") => Msg;
    readonly tr: Translator;
  },
) => {
  const { figures, tr } = options;
  const showQuotes = figures.totals.quotes !== null;
  const activeKeys = engagementKeys.filter((key) => key !== "quotes" || showQuotes);

  return h.div.class("flex min-w-0 flex-col gap-3").children(
    h.div.class("flex flex-wrap items-center justify-between gap-2").children(
      h.p.class("min-w-0 flex-1 text-ui-xs leading-copy text-ink-muted").children(
        tr.t("Analytics.chart.caption", {
          from: dayText(tr.locale, options.from),
          to: dayText(tr.locale, options.to),
        }),
      ),
      uiToggleGroup(h, {
        ariaLabel: tr.t("Analytics.chart.views"),
        items: [
          { label: tr.t("Analytics.chart.chart"), value: "chart" },
          { label: tr.t("Analytics.chart.table"), value: "table" },
        ],
        key: "activity-mode",
        onChange: (values) => options.onMode(values[0] === "table" ? "table" : "chart"),
        value: [options.mode],
        variant: "pill",
      }),
    ),
    figures.days.length === 0
      ? widgetEmpty(h, tr.t("Analytics.widgets.noDays"))
      : options.mode === "table"
        ? uiTable(
            h,
            { className: "text-xs" },
            uiTableHeader(
              h,
              uiTableRow(
                h,
                undefined,
                uiTableHead(h, undefined, tr.t("Analytics.chart.day")),
                ...activeKeys.map((key) =>
                  uiTableHead(h, "text-right", tr.t("Analytics.metric", { metric: key })).key(key),
                ),
              ),
            ),
            uiTableBody(
              h,
              ...figures.days.map((row) =>
                uiTableRow(
                  h,
                  undefined,
                  uiTableCell(
                    h,
                    "tabular-nums",
                    h.time.attr("datetime", row.date).children(
                      tr.dateTime(dayOf(row.date), {
                        day: "numeric",
                        month: "short",
                        timeZone: "UTC",
                      }),
                    ),
                  ),
                  ...activeKeys.map((key) =>
                    uiTableCell(h, "text-right font-mono tabular-nums", tr.number(row[key])).key(
                      key,
                    ),
                  ),
                ).key(row.date),
              ),
            ),
          )
        : h.div.class("min-w-0 overflow-hidden").children(
            uiBarChart(
              h,
              figures.days.map((row) => ({
                label: row.date.slice(5),
                value: row.engagement,
              })),
              { ariaLabel: tr.t("Analytics.chart.title"), height: 220 },
            ),
          ),
  );
};

/** One of a widget's selects: its options, its value and its open state. */
export interface WidgetSelect<Msg> {
  readonly items: readonly SelectOption[];
  readonly value: string;
  readonly open: boolean;
  readonly onOpen: () => Msg;
  readonly onClose: () => Msg;
  readonly onChange: (value: string) => Msg;
}

/**
 * A widget's card: its title, its range line, its period and channel selects
 * and its `⋯` menu in the header, then its body.
 */
export const analyticsWidgetCard = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    /** The widget's id: keys its selects and its menu. */
    readonly id: string;
    readonly title: string;
    readonly from: string;
    readonly to: string;
    readonly tr: Translator;
    readonly period: WidgetSelect<Msg>;
    readonly channel: WidgetSelect<Msg> | null;
    readonly menu: {
      readonly items: readonly MenuItemEntry[];
      readonly open: boolean;
      readonly onOpen: () => Msg;
      readonly onClose: () => Msg;
      readonly onSelect: (value: string) => Msg;
      readonly tooltipOpen: boolean;
      readonly onTooltipOpen: () => Msg;
      readonly onTooltipClose: () => Msg;
    };
    readonly className?: string;
  },
  body: View.Input<Msg, R>,
) => {
  const { tr } = options;
  const select = (part: "channel" | "period", spec: WidgetSelect<Msg>, label: string) =>
    h.span
      .key(part)
      .class("inline-flex max-w-40 min-w-0 shrink")
      .children(
        uiSelect(h, {
          ariaLabel: `${options.title} — ${label}`,
          density: "compact",
          items: spec.items,
          key: `widget-${part}-${options.id}`,
          onChange: spec.onChange,
          onClose: spec.onClose,
          onOpen: spec.onOpen,
          open: spec.open,
          size: "sm",
          text: "mini",
          value: spec.value,
          width: "fit",
        }),
      );

  return uiWidgetCard(
    h,
    {
      ...(options.className !== undefined ? { className: options.className } : {}),
      controls: [
        select("period", options.period, tr.t("Analytics.widgets.periodLabel")),
        options.channel !== null &&
          select("channel", options.channel, tr.t("Analytics.widgets.channelLabel")),
      ],
      menu: uiIconMenu(h, {
        align: "end",
        icon: icon(h, Ellipsis, "size-3.5"),
        items: options.menu.items,
        key: `widget-menu-${options.id}`,
        label: tr.t("Analytics.widgets.more", { name: options.title }),
        onClose: options.menu.onClose,
        onOpen: options.menu.onOpen,
        onSelect: options.menu.onSelect,
        onTooltipClose: options.menu.onTooltipClose,
        onTooltipOpen: options.menu.onTooltipOpen,
        open: options.menu.open,
        tooltipOpen: options.menu.tooltipOpen,
      }),
      range: rangeParts(tr.locale, options.from, options.to),
      title: options.title,
    },
    body,
  );
};
