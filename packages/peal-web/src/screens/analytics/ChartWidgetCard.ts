import type { Html } from "effect/ui/html";
import { Check, GripVertical, MoreHorizontal, Pencil, Trash2, X } from "lucide";
import type {
  PostRow,
  SocialAccountDayRow,
  SocialAccountLine,
} from "peal-domain-analytics/Snapshots";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { FilterMenuPopover, type FilterFacetView } from "#collection/FilterBar";
import type { FilterRule } from "#collection/model";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { channelSummaryOf } from "#lib/platforms";
import { Badge, BadgeDot } from "#ui/badge";
import { Button } from "#ui/button";
import { Card } from "#ui/card";
import { AreaLineChart, BarChart } from "#ui/chart";
import { Input } from "#ui/input";
import { Menu, MenuItem, MenuPopup, MenuPositioner, MenuTrigger } from "#ui/menu";
import { CardEdgeResizeHandle } from "#ui/resize-handle";
import {
  type AnalyticsWidget,
  type AnalyticsWidgetSpan,
  kindLabelOf,
  metricColorOf,
  metricLabelOf,
  validKindsForDimension,
  validMetricsForDimension,
} from "./dashboard.ts";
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

const buildWidgetFilterFacets = (
  widget: AnalyticsWidget,
  accounts: ReadonlyArray<SocialAccountLine>,
  roster: Readonly<Record<string, RosterEntry>>,
): ReadonlyArray<FilterFacetView> => {
  const metricOptions = validMetricsForDimension(widget.dimension).map((m) => ({
    value: m,
    label: metricLabelOf(m),
    count: widget.metric === m ? 1 : 0,
  }));
  const kindOptions = validKindsForDimension(widget.dimension).map((k) => ({
    value: k,
    label: kindLabelOf(k),
    count: widget.kind === k ? 1 : 0,
  }));
  const facets: Array<FilterFacetView> = [
    {
      id: "metric",
      label: t("analytics.dialog.fieldMetric"),
      icon: "sparkles",
      options: metricOptions,
    },
    {
      id: "kind",
      label: t("analytics.dialog.fieldKind"),
      icon: "board",
      options: kindOptions,
    },
  ];
  if (accounts.length > 0) {
    facets.push({
      id: "channel",
      label: t("analytics.filter.channel"),
      icon: "channel",
      options: accounts.map((acc) => {
        const summary = channelSummaryOf(acc.socialAccountId, roster);
        return {
          value: acc.socialAccountId,
          label: summary.label,
          color: summary.color,
          count: acc.totals.posts,
        };
      }),
    });
  }
  return facets;
};

const buildWidgetFilterRules = (widget: AnalyticsWidget): ReadonlyArray<FilterRule> => [
  { facet: "metric", operator: "is", values: [widget.metric] },
  { facet: "kind", operator: "is", values: [widget.kind] },
  ...(widget.channelId === null
    ? []
    : [{ facet: "channel", operator: "is" as const, values: [widget.channelId] }]),
];

export interface ChartWidgetCardOptions<Msg> {
  readonly widget: AnalyticsWidget;
  readonly index: number;
  readonly dragging: boolean;
  readonly dragOver: boolean;
  readonly filterOpen: boolean;
  readonly menuOpen: boolean;
  readonly renaming: boolean;
  readonly renameDraft: string;
  readonly accounts: ReadonlyArray<SocialAccountLine>;
  readonly days: ReadonlyArray<SocialAccountDayRow>;
  readonly posts: ReadonlyArray<PostRow>;
  readonly roster: Readonly<Record<string, RosterEntry>>;
  readonly onStartDrag: Msg;
  readonly onEndDrag: Msg;
  readonly onDragOver: Msg;
  readonly onDragLeave: Msg;
  readonly onDrop: (sourceId: string) => Msg | undefined;
  readonly onSetFilterOpen: (open: boolean) => Msg;
  readonly onToggleWidgetFilter: (facet: string, value: string) => Msg;
  readonly onSetSpan: (span: AnalyticsWidgetSpan) => Msg;
  readonly onSetMenuOpen: (open: boolean) => Msg;
  readonly onStartRename: Msg;
  readonly onUpdateRenameDraft: (value: string) => Msg;
  readonly onCommitRename: Msg;
  readonly onCancelRename: Msg;
  readonly onRemove: Msg;
}

/**
 * Draggable, left/right-edge resizable Analytics dashboard widget card using
 * the unified circular pill button pattern (`FilterMenuPopover` for per-widget
 * metric/chart/channel filters + `⋯` menu for Rename / Delete).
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
  const expanded = widget.span === "full";
  const widgetFacets = buildWidgetFilterFacets(widget, options.accounts, options.roster);
  const widgetRules = buildWidgetFilterRules(widget);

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

  const renderTitle = () =>
    options.renaming
      ? h.div.class("flex min-w-0 flex-1 items-center gap-1").children(
          Input(h, {
            element: h.input
              .attrs({
                name: `rename-widget-${widget.id}`,
                "aria-label": t("analytics.widget.rename"),
              })
              .on("keydown", (ev) => {
                if (ev.key === "Enter") {
                  return options.onCommitRename;
                }
                if (ev.key === "Escape") {
                  return options.onCancelRename;
                }
                return undefined;
              }),
            props: { value: options.renameDraft },
            class: "h-6 max-w-[220px] px-2 text-xs",
            onUpdate: ({ value }) => options.onUpdateRenameDraft(value),
          }),
          Button(h, {
            variant: "pill-ghost",
            size: "icon-xs",
            onPress: options.onCommitRename,
          })
            .attr("aria-label", t("common.save"))
            .children(icon(h, Check, { class: "size-3 text-success-text" })),
          Button(h, {
            variant: "pill-ghost",
            size: "icon-xs",
            onPress: options.onCancelRename,
          })
            .attr("aria-label", t("common.cancel"))
            .children(icon(h, X, { class: "size-3" })),
        )
      : h.div
          .class("flex min-w-0 items-center gap-1.5")
          .children(
            h.h2
              .class("m-0 truncate text-[13px] font-medium text-ink-primary")
              .children(widget.title),
            pinnedChannel !== null &&
              Badge(h).children(BadgeDot(h, pinnedChannel.color), pinnedChannel.label),
          );

  const cardBase = h.div
    .key(`widget-card-${widget.id}`)
    .class(
      cn(
        "group relative flex min-w-0 flex-col transition-opacity duration-120",
        expanded ? "desktop:col-span-2" : "desktop:col-span-1",
        options.dragging && "opacity-50",
        options.dragOver && "rounded-control ring-brand/60 ring-2",
      ),
    );

  const cardInteractive = options.renaming
    ? cardBase
    : cardBase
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
        });

  return cardInteractive.children(
    // Left & right edge drag-to-resize handles (desktop 2-column grid)
    CardEdgeResizeHandle(h, {
      side: "left",
      expanded,
      label: t("analytics.widget.resizeLeft", { title: widget.title }),
      onSnap: ({ expanded: nextExpanded }) => options.onSetSpan(nextExpanded ? "full" : "half"),
    }),
    CardEdgeResizeHandle(h, {
      side: "right",
      expanded,
      label: t("analytics.widget.resizeRight", { title: widget.title }),
      onSnap: ({ expanded: nextExpanded }) => options.onSetSpan(nextExpanded ? "full" : "half"),
    }),
    Card(h, {
      class: "flex h-full flex-col gap-2.5 rounded-control p-3 shadow-none",
    }).children(
      h.div.class("flex flex-wrap items-center justify-between gap-2").children(
        h.div.class("flex min-w-0 flex-1 items-center gap-1.5").children(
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
          renderTitle(),
        ),
        // Uniform circular pill controls matching the top header Filter / Display design
        h.div.class("flex shrink-0 items-center gap-1.5").children(
          FilterMenuPopover(h, {
            key: `widget-filter-${widget.id}`,
            props: {
              open: options.filterOpen,
              facets: [...widgetFacets],
              rules: [...widgetRules],
              triggerMode: "header",
              triggerLabel: t("analytics.widget.filter", { title: widget.title }),
              badgeCount: widget.channelId === null ? 0 : 1,
            },
            onEmit: {
              RequestedOpen: () => options.onSetFilterOpen(true),
              RequestedClose: () => options.onSetFilterOpen(false),
              ToggledValue: ({ facet, value }) => options.onToggleWidgetFilter(facet, value),
            },
          }),
          Menu(h, {
            key: `widget-menu-${widget.id}`,
            props: {
              open: options.menuOpen,
              side: "bottom",
              align: "end",
              sideOffset: 6,
              items: [
                { value: "rename", label: t("analytics.widget.rename") },
                { value: "delete", label: t("analytics.widget.delete") },
              ],
            },
            onEmit: {
              Highlighted: () => undefined,
              RequestedOpen: () => options.onSetMenuOpen(true),
              RequestedClose: () => options.onSetMenuOpen(false),
              RequestedQuery: () => undefined,
              Picked: ({ value }) => {
                if (value === "rename") {
                  return options.onStartRename;
                }
                if (value === "delete") {
                  return options.onRemove;
                }
                return undefined;
              },
              Settled: () => undefined,
            },
            view: (menu) =>
              h.div.class("inline-flex").children(
                MenuTrigger(h, menu, {
                  variant: options.menuOpen ? "pill-active" : "pill",
                  size: "icon-pill",
                })
                  .attr("aria-label", t("analytics.widget.menu"))
                  .children(icon(h, MoreHorizontal, { class: "size-3.5" })),
                menu.mounted &&
                  MenuPositioner(h, menu).children(
                    MenuPopup(h, menu, { class: "min-w-[164px]" }).children(
                      MenuItem(h, menu, { value: "rename" }).children(
                        icon(h, Pencil, { class: "size-3.5 text-ink-tertiary" }),
                        t("analytics.widget.rename"),
                      ),
                      MenuItem(h, menu, { value: "delete", variant: "destructive" }).children(
                        icon(h, Trash2, { class: "size-3.5" }),
                        t("analytics.widget.delete"),
                      ),
                    ),
                  ),
              ),
          }),
        ),
      ),
      renderChartBody(),
    ),
  );
};
