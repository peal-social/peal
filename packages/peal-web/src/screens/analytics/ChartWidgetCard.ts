import type { Html } from "effect/ui/html";
import { GripVertical, Maximize2, Minimize2, Trash2 } from "lucide";
import type {
  PostRow,
  SocialAccountDayRow,
  SocialAccountLine,
} from "peal-domain-analytics/Snapshots";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { channelSummaryOf } from "#lib/platforms";
import { Badge, BadgeDot } from "#ui/badge";
import { Button } from "#ui/button";
import { Card } from "#ui/card";
import { AreaLineChart, BarChart } from "#ui/chart";
import { type AnalyticsWidget, metricColorOf, metricLabelOf } from "./dashboard.ts";
import {
  type ChartMetric,
  aggregateDailyMetric,
  buildChannelMetricBars,
  buildPostMetricBars,
  toAreaChartPoints,
  toDailyBarItems,
} from "./shared.ts";

export const ANALYTICS_WIDGET_DRAG_MIME = "application/x-peal-analytics-widget";

const toDailyMetric = (metric: AnalyticsWidget["metric"]): ChartMetric => {
  if (metric === "reach" || metric === "followers") {
    return metric;
  }
  return "views";
};

export interface ChartWidgetCardOptions<Msg> {
  readonly widget: AnalyticsWidget;
  readonly index: number;
  readonly stackLayout: boolean;
  readonly dragging: boolean;
  readonly dragOver: boolean;
  readonly accounts: ReadonlyArray<SocialAccountLine>;
  readonly days: ReadonlyArray<SocialAccountDayRow>;
  readonly posts: ReadonlyArray<PostRow>;
  readonly roster: Readonly<Record<string, RosterEntry>>;
  readonly onStartDrag: Msg;
  readonly onEndDrag: Msg;
  readonly onDragOver: Msg;
  readonly onDragLeave: Msg;
  readonly onDrop: (sourceId: string) => Msg | undefined;
  readonly onChangeDailyMetric: (metric: ChartMetric) => Msg;
  readonly onToggleSpan: Msg;
  readonly onRemove: Msg;
}

/**
 * Draggable, resizable Analytics dashboard card rendering any configured
 * `#ui/chart` widget (`AreaLineChart`, horizontal `BarChart`, vertical `BarChart`)
 * directly from live filtered `AnalyticsUI` data.
 */
export const ChartWidgetCard = <Msg>(h: Html.H<Msg>, options: ChartWidgetCardOptions<Msg>) => {
  const { widget } = options;
  const scopedAccounts =
    widget.channelId === null
      ? options.accounts
      : options.accounts.filter((a) => a.socialAccountId === widget.channelId);
  const scopedDays =
    widget.channelId === null
      ? options.days
      : options.days.filter((d) => d.socialAccountId === widget.channelId);
  const scopedPosts =
    widget.channelId === null
      ? options.posts
      : options.posts.filter((p) => p.socialAccountId === widget.channelId);

  const color = metricColorOf(widget.metric);
  const metricLabel = metricLabelOf(widget.metric);
  const pinnedChannel =
    widget.channelId === null ? null : channelSummaryOf(widget.channelId, options.roster);

  const renderChartBody = () => {
    if (widget.dimension === "daily") {
      const dailyMetric = toDailyMetric(widget.metric);
      const daily = aggregateDailyMetric(scopedDays, dailyMetric);
      const areaPoints = toAreaChartPoints(daily);
      const ariaLabel =
        areaPoints.length === 1
          ? t("analytics.chartSummaryOne", { metric: metricLabel })
          : t("analytics.chartSummary", { metric: metricLabel, count: areaPoints.length });

      if (widget.kind === "bar-vertical") {
        return BarChart(h, {
          key: `widget-bar-v-${widget.id}-${widget.metric}`,
          props: {
            items: [...toDailyBarItems(daily, color)],
            ariaLabel,
            valueLabel: metricLabel,
            emptyLabel: t("analytics.chartEmpty"),
            orientation: "vertical",
            color,
            height: 184,
          },
        });
      }

      return AreaLineChart(h, {
        key: `widget-area-${widget.id}-${widget.metric}`,
        props: {
          points: [...areaPoints],
          ariaLabel,
          seriesLabel: metricLabel,
          emptyLabel: t("analytics.chartEmpty"),
          color,
          height: 196,
        },
      });
    }

    const barItems =
      widget.dimension === "channel"
        ? buildChannelMetricBars(scopedAccounts, options.roster, widget.metric)
        : buildPostMetricBars(scopedPosts, widget.metric);

    return BarChart(h, {
      key: `widget-bar-${widget.id}-${widget.kind}-${widget.metric}`,
      props: {
        items: [...barItems],
        ariaLabel: widget.title,
        valueLabel: metricLabel,
        emptyLabel:
          widget.dimension === "post" ? t("analytics.postsEmpty") : t("analytics.chartEmpty"),
        orientation: widget.kind === "bar-vertical" ? "vertical" : "horizontal",
        color,
        height: 184,
      },
    });
  };

  const spanClass =
    options.stackLayout || widget.span === "full" ? "desktop:col-span-2" : "desktop:col-span-1";

  return h.div
    .key(`widget-card-${widget.id}`)
    .class(
      cn(
        "group relative flex min-w-0 flex-col transition-opacity duration-120",
        spanClass,
        options.dragging && "opacity-50",
        options.dragOver && "rounded-control ring-brand/60 ring-2",
      ),
    )
    .draggable({ [ANALYTICS_WIDGET_DRAG_MIME]: widget.id }, { effectAllowed: "move" })
    .on("dragstart", options.onStartDrag)
    .on("dragend", options.onEndDrag)
    .dropTarget({ accepts: [ANALYTICS_WIDGET_DRAG_MIME], dropEffect: "move" })
    .on("dragenter", options.onDragOver)
    .on("dragleave", options.onDragLeave)
    .on("drop", ({ data }) => {
      const sourceId = data[ANALYTICS_WIDGET_DRAG_MIME];
      return sourceId !== undefined && sourceId.length > 0 && sourceId !== widget.id
        ? options.onDrop(sourceId)
        : options.onEndDrag;
    })
    .children(
      Card(h, {
        class: "flex h-full flex-col gap-2.5 rounded-control p-3 shadow-none",
      }).children(
        h.div.class("flex flex-wrap items-center justify-between gap-2").children(
          h.div.class("flex min-w-0 items-center gap-1.5").children(
            h.span
              .attrs({
                "aria-label": t("analytics.widget.dragHandle", { title: widget.title }),
                title: t("analytics.widget.dragHandle", { title: widget.title }),
              })
              .class(
                "inline-flex size-5 shrink-0 cursor-grab items-center justify-center rounded-control " +
                  "text-ink-tertiary opacity-55 transition-opacity duration-120 " +
                  "group-hover:opacity-100 active:cursor-grabbing",
              )
              .children(icon(h, GripVertical, { class: "size-3.5" })),
            h.h2
              .class("m-0 truncate text-[13px] font-medium text-ink-primary")
              .children(widget.title),
            pinnedChannel !== null &&
              Badge(h).children(BadgeDot(h, pinnedChannel.color), pinnedChannel.label),
          ),
          h.div.class("flex shrink-0 items-center gap-1").children(
            widget.dimension === "daily" &&
              h.div.class("mr-1 flex items-center gap-0.5").children(
                ...(["views", "reach", "followers"] as const).map((m) =>
                  Button(h, {
                    variant: widget.metric === m ? "pill-active" : "pill-ghost",
                    size: "pill",
                    onPress: options.onChangeDailyMetric(m),
                  })
                    .key(`w-metric-${widget.id}-${m}`)
                    .attr("aria-pressed", widget.metric === m ? "true" : "false")
                    .children(metricLabelOf(m)),
                ),
              ),
            !options.stackLayout &&
              Button(h, {
                variant: "pill-ghost",
                size: "icon-xs",
                class:
                  "opacity-65 transition-opacity duration-120 group-hover:opacity-100 focus-visible:opacity-100",
                onPress: options.onToggleSpan,
              })
                .attr(
                  "aria-label",
                  widget.span === "full"
                    ? t("analytics.widget.halfWidth")
                    : t("analytics.widget.expandWidth"),
                )
                .children(
                  icon(h, widget.span === "full" ? Minimize2 : Maximize2, { class: "size-3" }),
                ),
            Button(h, {
              variant: "pill-ghost",
              size: "icon-xs",
              class:
                "opacity-65 transition-opacity duration-120 group-hover:opacity-100 focus-visible:opacity-100 hover:text-danger-text",
              onPress: options.onRemove,
            })
              .attr("aria-label", t("analytics.widget.remove"))
              .children(icon(h, Trash2, { class: "size-3" })),
          ),
        ),
        renderChartBody(),
      ),
    );
};
