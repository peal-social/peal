import * as DateTime from "effect/DateTime";
import type { Html } from "effect/ui/html";
import { Check, ExternalLink, GripVertical, MoreHorizontal, Pencil, Trash2, X } from "lucide";
import { engagementOf, engagementRateOf } from "peal-domain-analytics/Metrics";
import type {
  PostRow,
  SocialAccountDayRow,
  SocialAccountLine,
} from "peal-domain-analytics/Snapshots";
import type { CalendarDay } from "peal-domain-shared/CalendarDay";
import type { PostId } from "peal-domain-shared/Post.id";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { ShortCode } from "peal-domain-short-links/Link/Link.id";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { FilterMenuPopover, type FilterFacetView } from "#collection/FilterBar";
import type { FilterRule } from "#collection/model";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { formatShortDate } from "#lib/intl-cache";
import { channelSummaryOf, platformMetaOf, shortEntityCode, webAddress } from "#lib/platforms";
import { Badge, BadgeDot } from "#ui/badge";
import { Button } from "#ui/button";
import { Card } from "#ui/card";
import { AreaLineChart, BarChart, Sparkline } from "#ui/chart";
import { Input } from "#ui/input";
import { Menu, MenuItem, MenuPopup, MenuPositioner, MenuTrigger } from "#ui/menu";
import {
  type WidgetColSpan,
  WidgetDragHandle,
  WidgetResizeHandles,
  type WidgetResizeDirection,
  type WidgetRowSpan,
} from "#ui/resize-handle";
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "#ui/table";
import {
  type AnalyticsWidget,
  kindLabelOf,
  metricColorOf,
  metricLabelOf,
  validKindsForDimension,
  validMetricsForDimension,
} from "./dashboard.ts";
import { InboxWidgetBody, kpiValueTextClass } from "./InboxAnalyticsWidget.ts";
import {
  type ChartMetric,
  type PeriodDelta,
  aggregateAccountTotals,
  aggregateDailyMetric,
  buildChannelMetricBars,
  buildPostMetricBars,
  formatCount,
  formatPeriodDelta,
  formatRate,
  sortPublishedPosts,
  sparklineSeriesOf,
  toAreaChartPoints,
  toDailyBarItems,
} from "./shared.ts";
import {
  type RosterSummary,
  type SelectedShortLink,
  ShortLinksWidgetBody,
} from "./ShortLinksTab.ts";

const COL_SPAN_CLASS: Readonly<Record<WidgetColSpan, string>> = {
  3: "desktop:col-span-3",
  4: "desktop:col-span-4",
  6: "desktop:col-span-6",
  8: "desktop:col-span-8",
  12: "desktop:col-span-12",
};

const ROW_SPAN_CLASS: Readonly<Record<WidgetRowSpan, string>> = {
  1: "desktop:row-span-1",
  2: "desktop:row-span-2",
  3: "desktop:row-span-3",
  4: "desktop:row-span-4",
};

const RESIZE_EDGE_LABEL: Readonly<Record<WidgetResizeDirection, string>> = {
  n: "top edge",
  s: "bottom edge",
  e: "right edge",
  w: "left edge",
  nw: "top-left corner",
  ne: "top-right corner",
  sw: "bottom-left corner",
  se: "bottom-right corner",
};

const chartHeightForRowSpan = (rowSpan: WidgetRowSpan): number => {
  if (rowSpan === 1) {
    return 132;
  }
  if (rowSpan === 3) {
    return 320;
  }
  if (rowSpan === 4) {
    return 440;
  }
  return 204;
};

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
  const facets: Array<FilterFacetView> = [];
  const validMetrics = validMetricsForDimension(widget.dimension);
  if (validMetrics.length > 1) {
    facets.push({
      id: "metric",
      label: t("analytics.dialog.fieldMetric"),
      icon: "sparkles",
      options: validMetrics.map((m) => ({
        value: m,
        label: metricLabelOf(m),
        count: widget.metric === m ? 1 : 0,
      })),
    });
  }
  const validKinds = validKindsForDimension(widget.dimension);
  if (validKinds.length > 1) {
    facets.push({
      id: "kind",
      label: t("analytics.dialog.fieldKind"),
      icon: "board",
      options: validKinds.map((k) => ({
        value: k,
        label: kindLabelOf(k),
        count: widget.kind === k ? 1 : 0,
      })),
    });
  }
  const seenPlatforms = new Set<string>();
  const platformOptions: Array<{
    readonly value: string;
    readonly label: string;
    readonly color: string;
    readonly count: number;
  }> = [];
  for (const acc of accounts) {
    if (!seenPlatforms.has(acc.platform)) {
      seenPlatforms.add(acc.platform);
      const meta = platformMetaOf(acc.platform);
      platformOptions.push({
        value: acc.platform,
        label: meta.label,
        color: meta.color,
        count: accounts.filter((a) => a.platform === acc.platform).length,
      });
    }
  }
  if (platformOptions.length > 1) {
    facets.push({
      id: "platform",
      label: t("analytics.filter.platform"),
      icon: "tag",
      options: platformOptions,
    });
  }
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
  ...(validMetricsForDimension(widget.dimension).length > 1
    ? [{ facet: "metric", operator: "is" as const, values: [widget.metric] }]
    : []),
  ...(validKindsForDimension(widget.dimension).length > 1
    ? [{ facet: "kind", operator: "is" as const, values: [widget.kind] }]
    : []),
  ...(widget.platform === null
    ? []
    : [{ facet: "platform", operator: "is" as const, values: [widget.platform] }]),
  ...(widget.channelId === null
    ? []
    : [{ facet: "channel", operator: "is" as const, values: [widget.channelId] }]),
];

const renderKpiBody = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly widget: AnalyticsWidget;
    readonly accounts: ReadonlyArray<SocialAccountLine>;
    readonly previousAccounts: ReadonlyArray<SocialAccountLine>;
    readonly previousKept: boolean;
    readonly days: ReadonlyArray<SocialAccountDayRow>;
    readonly showSparklines: boolean;
  },
) => {
  const { widget } = options;
  const current = aggregateAccountTotals(options.accounts);
  const previous = aggregateAccountTotals(options.previousAccounts);
  const currentEng = engagementOf(current);
  const previousEng = engagementOf(previous);

  let valueText = formatCount(current.impressions);
  let delta: PeriodDelta | null = formatPeriodDelta(
    current.impressions,
    previous.impressions,
    options.previousKept,
  );
  let sparkline: ReadonlyArray<number> | undefined = options.showSparklines
    ? sparklineSeriesOf(options.days, "views")
    : undefined;

  if (widget.metric === "reach") {
    valueText = formatCount(current.reach);
    delta = formatPeriodDelta(current.reach, previous.reach, options.previousKept);
    sparkline = options.showSparklines ? sparklineSeriesOf(options.days, "reach") : undefined;
  } else if (widget.metric === "engagement") {
    valueText = formatCount(currentEng);
    delta = formatPeriodDelta(currentEng, previousEng, options.previousKept);
    sparkline = undefined;
  } else if (widget.metric === "engagement-rate") {
    valueText = formatRate(engagementRateOf(current));
    delta = null;
    sparkline = undefined;
  } else if (widget.metric === "posts") {
    valueText = formatCount(current.posts);
    delta = formatPeriodDelta(current.posts, previous.posts, options.previousKept);
    sparkline = undefined;
  }

  const valueCls = cn(
    "text-ink-primary font-semibold tracking-tight tabular-nums transition-[font-size] duration-150",
    kpiValueTextClass(widget.colSpan, widget.rowSpan),
  );
  const sparkValues = sparkline !== undefined && sparkline.length >= 2 ? sparkline : null;
  const sparkColor = metricColorOf(widget.metric);

  // Tall KPI cards (`rowSpan >= 2`) stack the large number above a full-bleed fluid sparkline
  if (widget.rowSpan >= 2) {
    const sparkHeightCls = widget.rowSpan >= 3 ? "h-32" : "h-20";
    return h.div
      .class("flex min-h-0 flex-1 flex-col justify-between gap-3 pt-1")
      .children(
        h.div
          .class("flex flex-wrap items-baseline gap-2.5")
          .children(
            h.span.class(valueCls).children(valueText),
            delta !== null &&
              Badge(h, { variant: delta.positive ? "success" : "danger" }).children(delta.text),
          ),
        sparkValues !== null &&
          h.div
            .class(cn("w-full shrink-0", sparkHeightCls))
            .children(Sparkline(h, { values: sparkValues, color: sparkColor, fluid: true })),
      );
  }

  // Single-row KPI cards scale value + sparkline width smoothly with colSpan
  const wideRowSpark = widget.colSpan >= 6;
  return h.div
    .class("mt-auto flex items-end justify-between gap-3 pt-1")
    .children(
      h.div
        .class("flex flex-wrap items-baseline gap-2")
        .children(
          h.span.class(valueCls).children(valueText),
          delta !== null &&
            Badge(h, { variant: delta.positive ? "success" : "danger" }).children(delta.text),
        ),
      sparkValues !== null &&
        (wideRowSpark
          ? h.div
              .class("h-[38px] w-[144px] shrink-0")
              .children(Sparkline(h, { values: sparkValues, color: sparkColor, fluid: true }))
          : Sparkline(h, { values: sparkValues, color: sparkColor })),
    );
};

const renderChannelTableBody = <Msg>(
  h: Html.H<Msg>,
  accounts: ReadonlyArray<SocialAccountLine>,
  roster: Readonly<Record<string, RosterEntry>>,
) => {
  if (accounts.length === 0) {
    return h.p
      .class("m-0 py-6 text-center text-xs text-ink-tertiary")
      .children(t("analytics.chartEmpty"));
  }
  return TableContainer(h, { class: "min-h-0 flex-1 overflow-auto border-0" }).children(
    Table(h).children(
      TableHeader(h).children(
        TableRow(h).children(
          TableHead(h, { class: "px-0 pr-3" }).children(t("analytics.channels.channel")),
          TableHead(h, { class: "px-2 text-right" }).children(t("analytics.channels.followers")),
          TableHead(h, { class: "px-2 text-right" }).children(t("analytics.channels.posts")),
          TableHead(h, { class: "px-2 text-right" }).children(t("analytics.channels.impressions")),
          TableHead(h, { class: "pr-0 pl-2 text-right" }).children(
            t("analytics.channels.engagement"),
          ),
        ),
      ),
      TableBody(h).children(
        ...accounts.map((acc) => {
          const summary = channelSummaryOf(acc.socialAccountId, roster);
          return TableRow(h)
            .key(`ch-${acc.socialAccountId}`)
            .children(
              TableCell(h, { class: "px-0 pr-3 text-xs" }).children(
                Badge(h).children(BadgeDot(h, summary.color), summary.label),
              ),
              TableCell(h, { class: "px-2 text-right text-xs tabular-nums" }).children(
                formatCount(acc.followers),
              ),
              TableCell(h, { class: "px-2 text-right text-xs tabular-nums" }).children(
                formatCount(acc.totals.posts),
              ),
              TableCell(h, { class: "px-2 text-right text-xs tabular-nums" }).children(
                formatCount(acc.totals.impressions),
              ),
              TableCell(h, { class: "pr-0 pl-2 text-right text-xs tabular-nums" }).children(
                formatCount(engagementOf(acc.totals)),
              ),
            );
        }),
      ),
    ),
  );
};

const renderPublishedPostsTableBody = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly posts: ReadonlyArray<PostRow>;
    readonly orderBy: string;
    readonly orderDirection: "asc" | "desc";
    readonly roster: Readonly<Record<string, RosterEntry>>;
    readonly onOpenPost: (postId: PostId) => Msg;
  },
) => {
  const sorted = sortPublishedPosts(options.posts, options.orderBy, options.orderDirection);
  if (sorted.length === 0) {
    return h.p
      .class("m-0 py-6 text-center text-xs text-ink-tertiary")
      .children(t("analytics.postsEmpty"));
  }
  return TableContainer(h, { class: "min-h-0 flex-1 overflow-auto border-0" }).children(
    Table(h).children(
      TableHeader(h).children(
        TableRow(h).children(
          TableHead(h, { class: "px-0 pr-3" }).children(t("analytics.posts.post")),
          TableHead(h, { class: "px-2" }).children(t("analytics.posts.published")),
          TableHead(h, { class: "px-2 text-right" }).children(t("analytics.posts.impressions")),
          TableHead(h, { class: "px-2 text-right" }).children(t("analytics.posts.engagement")),
          TableHead(h, { class: "pr-0 pl-2 text-right" }).children(t("analytics.posts.rate")),
        ),
      ),
      TableBody(h).children(
        ...sorted.map((row) => {
          const summary = channelSummaryOf(row.socialAccountId, options.roster);
          const platform = platformMetaOf(row.platform);
          const impressions = row.latest === null ? null : row.latest.impressions;
          const eng = row.latest === null ? null : engagementOf(row.latest);
          const rate = row.latest === null ? null : engagementRateOf(row.latest);
          const safePermalink = webAddress(row.permalink);
          const postCode = shortEntityCode(row.postId ?? row.targetId);
          const postLabel = `${platform.label} ${postCode}`;

          return TableRow(h)
            .key(`post-${row.targetId}`)
            .children(
              TableCell(h, { class: "px-0 pr-3 text-xs" }).children(
                h.div.class("flex items-center gap-2").children(
                  Badge(h).children(BadgeDot(h, summary.color), summary.label),
                  row.postId !== null
                    ? h.button
                        .attrs({
                          type: "button",
                          "aria-label": t("analytics.posts.open", { title: postLabel }),
                        })
                        .class(
                          "cursor-pointer truncate text-xs text-ink-primary underline-offset-2 hover:underline",
                        )
                        .on("click", options.onOpenPost(row.postId))
                        .children(postCode)
                    : h.span.class("truncate text-xs text-ink-secondary").children(postCode),
                  safePermalink !== null &&
                    h.a
                      .attrs({
                        href: safePermalink,
                        target: "_blank",
                        rel: "noopener noreferrer",
                        "aria-label": t("analytics.posts.open", { title: postLabel }),
                      })
                      .class(
                        "inline-flex size-5 shrink-0 items-center justify-center rounded-control " +
                          "text-ink-tertiary hover:bg-surface-active hover:text-ink-primary",
                      )
                      .children(icon(h, ExternalLink, { class: "size-3" })),
                ),
              ),
              TableCell(h, {
                class: "px-2 text-xs text-ink-secondary tabular-nums",
              }).children(formatShortDate(DateTime.toEpochMillis(row.publishedAt))),
              TableCell(h, { class: "px-2 text-right text-xs tabular-nums" }).children(
                formatCount(impressions),
              ),
              TableCell(h, { class: "px-2 text-right text-xs tabular-nums" }).children(
                formatCount(eng),
              ),
              TableCell(h, {
                class: "pr-0 pl-2 text-right text-xs text-ink-secondary tabular-nums",
              }).children(formatRate(rate)),
            );
        }),
      ),
    ),
  );
};

export interface ChartWidgetCardOptions<Msg> {
  readonly widget: AnalyticsWidget;
  readonly index: number;
  readonly workspaceId: WorkspaceId;
  readonly from: CalendarDay;
  readonly to: CalendarDay;
  readonly filterOpen: boolean;
  readonly menuOpen: boolean;
  readonly renaming: boolean;
  readonly renameDraft: string;
  readonly showSparklines: boolean;
  readonly orderBy: string;
  readonly orderDirection: "asc" | "desc";
  readonly accounts: ReadonlyArray<SocialAccountLine>;
  readonly previousAccounts: ReadonlyArray<SocialAccountLine>;
  readonly previousKept: boolean;
  readonly days: ReadonlyArray<SocialAccountDayRow>;
  readonly posts: ReadonlyArray<PostRow>;
  readonly roster: Readonly<Record<string, RosterEntry>>;
  readonly rosterMap: Readonly<Record<string, RosterSummary>>;
  readonly globalSingleAccountId: SocialAccountId | null;
  readonly globalSinglePlatform: string | null;
  readonly selectedShortLinkCode: ShortCode | null;
  readonly onReorder: (sourceId: string, targetIndex: number, commit: boolean) => Msg;
  readonly onSetFilterOpen: (open: boolean) => Msg;
  readonly onToggleWidgetFilter: (facet: string, value: string) => Msg;
  readonly onResize: (colSpan: WidgetColSpan, rowSpan: WidgetRowSpan, commit: boolean) => Msg;
  readonly onSetMenuOpen: (open: boolean) => Msg;
  readonly onStartRename: Msg;
  readonly onUpdateRenameDraft: (value: string) => Msg;
  readonly onCommitRename: Msg;
  readonly onCancelRename: Msg;
  readonly onRemove: Msg;
  readonly onOpenPost: (postId: PostId) => Msg;
  readonly onSelectShortLink: (link: SelectedShortLink) => Msg;
  readonly onWorkspaceRevoked: (workspaceId: WorkspaceId) => Msg;
}

/**
 * Unified customizable Analytics widget shell (KPI cards, daily trend charts,
 * account comparisons, channel breakdown table, published posts table, Inbox
 * widgets, and Short links widgets) with smooth pointer-based drag-to-reorder,
 * grid-calibrated 8-direction drag-to-resize, per-widget `FilterMenuPopover`,
 * and `⋯` Rename / Delete menu.
 */
export const ChartWidgetCard = <Msg>(h: Html.H<Msg>, options: ChartWidgetCardOptions<Msg>) => {
  const { widget } = options;

  const filterByWidgetScope = <
    T extends { readonly socialAccountId: string; readonly platform?: string },
  >(
    items: ReadonlyArray<T>,
  ): ReadonlyArray<T> =>
    items.filter((item) => {
      if (widget.channelId !== null && item.socialAccountId !== widget.channelId) {
        return false;
      }
      if (
        widget.platform !== null &&
        item.platform !== undefined &&
        item.platform !== widget.platform
      ) {
        return false;
      }
      return true;
    });

  const scopedAccounts = filterByWidgetScope(options.accounts);
  const scopedPreviousAccounts = filterByWidgetScope(options.previousAccounts);
  const allowedAccountIds =
    widget.platform === null ? null : new Set(scopedAccounts.map((a) => a.socialAccountId));
  const scopedDays = options.days.filter((d) => {
    if (widget.channelId !== null && d.socialAccountId !== widget.channelId) {
      return false;
    }
    if (allowedAccountIds !== null && !allowedAccountIds.has(d.socialAccountId)) {
      return false;
    }
    return true;
  });
  const scopedPosts = filterByWidgetScope(options.posts);

  const color = metricColorOf(widget.metric);
  const metricLabel = metricLabelOf(widget.metric);
  const pinnedChannel =
    widget.channelId === null ? null : channelSummaryOf(widget.channelId, options.roster);
  const pinnedPlatform = widget.platform === null ? null : platformMetaOf(widget.platform);
  const widgetFacets = buildWidgetFilterFacets(widget, options.accounts, options.roster);
  const widgetRules = buildWidgetFilterRules(widget);
  const customFilterCount =
    (widget.channelId === null ? 0 : 1) + (widget.platform === null ? 0 : 1);
  const chartHeight = chartHeightForRowSpan(widget.rowSpan);

  const renderWidgetBody = () => {
    if (widget.dimension === "kpi") {
      return renderKpiBody(h, {
        widget,
        accounts: scopedAccounts,
        previousAccounts: scopedPreviousAccounts,
        previousKept: options.previousKept,
        days: scopedDays,
        showSparklines: options.showSparklines,
      });
    }

    if (widget.dimension === "inbox") {
      return InboxWidgetBody(h, {
        key: `widget-inbox-${widget.id}`,
        props: {
          widgetId: widget.id,
          title: widget.title,
          kind: widget.kind,
          metric: widget.metric,
          colSpan: widget.colSpan,
          rowSpan: widget.rowSpan,
          selectedAccountId: widget.channelId ?? options.globalSingleAccountId,
          selectedPlatform: widget.platform ?? options.globalSinglePlatform,
          rosterMap: { ...options.rosterMap },
        },
      });
    }

    if (widget.dimension === "short-links") {
      return ShortLinksWidgetBody(h, {
        key: `widget-short-links-${widget.id}`,
        props: {
          workspaceId: options.workspaceId,
          kind: widget.kind,
          metric: widget.metric,
          colSpan: widget.colSpan,
          rowSpan: widget.rowSpan,
          from: options.from,
          to: options.to,
          selectedAccountId: widget.channelId ?? options.globalSingleAccountId,
          selectedCode: options.selectedShortLinkCode,
          rosterMap: { ...options.rosterMap },
        },
        onEmit: {
          SelectedLink: ({ link }) => options.onSelectShortLink(link),
          WorkspaceRevoked: ({ workspaceId }) => options.onWorkspaceRevoked(workspaceId),
        },
      });
    }

    if (widget.dimension === "channel" && widget.kind === "table") {
      return renderChannelTableBody(h, scopedAccounts, options.roster);
    }

    if (widget.dimension === "post" && widget.kind === "table") {
      const effectiveOrderBy = widget.metric === "engagement-rate" ? "rate" : widget.metric;
      return renderPublishedPostsTableBody(h, {
        posts: scopedPosts,
        orderBy: effectiveOrderBy,
        orderDirection: options.orderDirection,
        roster: options.roster,
        onOpenPost: options.onOpenPost,
      });
    }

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
          key: `widget-bar-v-${widget.id}-${widget.metric}-${widget.rowSpan}`,
          props: {
            items: [...toDailyBarItems(daily, color)],
            ariaLabel,
            valueLabel: metricLabel,
            emptyLabel: t("analytics.chartEmpty"),
            orientation: "vertical",
            color,
            height: chartHeight,
          },
        });
      }

      return AreaLineChart(h, {
        key: `widget-area-${widget.id}-${widget.metric}-${widget.rowSpan}`,
        props: {
          points: [...areaPoints],
          ariaLabel,
          seriesLabel: metricLabel,
          emptyLabel: t("analytics.chartEmpty"),
          color,
          height: chartHeight,
        },
      });
    }

    const barItems =
      widget.dimension === "channel"
        ? buildChannelMetricBars(scopedAccounts, options.roster, widget.metric)
        : buildPostMetricBars(scopedPosts, widget.metric);

    return BarChart(h, {
      key: `widget-bar-${widget.id}-${widget.kind}-${widget.metric}-${widget.rowSpan}`,
      props: {
        items: [...barItems],
        ariaLabel: widget.title,
        valueLabel: metricLabel,
        emptyLabel:
          widget.dimension === "post" ? t("analytics.postsEmpty") : t("analytics.chartEmpty"),
        orientation: widget.kind === "bar-vertical" ? "vertical" : "horizontal",
        color,
        height: chartHeight,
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
            class: "h-6 max-w-[200px] px-2 text-xs",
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
              .class(
                cn(
                  "m-0 truncate font-medium",
                  widget.kind === "kpi"
                    ? "text-ink-secondary text-xs"
                    : "text-ink-primary text-[13px]",
                ),
              )
              .children(widget.title),
            pinnedPlatform !== null &&
              Badge(h).children(BadgeDot(h, pinnedPlatform.color), pinnedPlatform.label),
            pinnedChannel !== null &&
              Badge(h).children(BadgeDot(h, pinnedChannel.color), pinnedChannel.label),
          );

  return h.div
    .key(`widget-card-${widget.id}`)
    .attrs({
      "data-widget-id": widget.id,
      "data-col-span": String(widget.colSpan),
      "data-row-span": String(widget.rowSpan),
    })
    .class(
      cn(
        "group/wcard rounded-control relative flex min-w-0 flex-col",
        "data-[widget-dragging=true]:shadow-popover data-[widget-dragging=true]:ring-brand/60 data-[widget-dragging=true]:z-40 data-[widget-dragging=true]:ring-2",
        "data-[widget-resizing=true]:shadow-popover data-[widget-resizing=true]:ring-brand/60 data-[widget-resizing=true]:z-30 data-[widget-resizing=true]:ring-2",
        COL_SPAN_CLASS[widget.colSpan],
        ROW_SPAN_CLASS[widget.rowSpan],
      ),
    )
    .children(
      // All 8 calibrated directional edge & corner drag-to-resize handles (N, S, E, W, NW, NE, SW, SE)
      ...WidgetResizeHandles(h, {
        colSpan: widget.colSpan,
        rowSpan: widget.rowSpan,
        labelFor: (dir) =>
          t("analytics.widget.resizeEdge", {
            edge: RESIZE_EDGE_LABEL[dir],
            title: widget.title,
          }),
        onResize: ({ colSpan, rowSpan, commit }) => options.onResize(colSpan, rowSpan, commit),
      }),
      // Crisp floating grid-footprint badge visible ONLY while actively resizing
      h.span
        .attr("aria-hidden", "true")
        .class(
          "pointer-events-none absolute right-2 bottom-2 z-30 rounded-full border-[0.5px] " +
            "border-brand/40 bg-surface-overlay px-2 py-0.5 font-mono text-[10px] font-medium " +
            "text-ink-primary tabular-nums opacity-0 shadow-xs transition-opacity duration-120 " +
            "group-data-[widget-resizing=true]/wcard:opacity-100",
        )
        .children(
          t("analytics.widget.sizeBadge", {
            cols: widget.colSpan,
            rows: widget.rowSpan,
          }),
        ),
      Card(h, {
        class: cn(
          "rounded-control flex h-full min-h-0 flex-col p-3 shadow-none",
          widget.kind === "kpi" ? "bg-surface-subtle justify-between gap-2" : "gap-2.5",
        ),
      }).children(
        h.div.class("flex shrink-0 items-center justify-between gap-1.5").children(
          WidgetDragHandle(h, {
            widgetId: widget.id,
            index: options.index,
            label: t("analytics.widget.dragHandle", { title: widget.title }),
            disabled: options.renaming,
            onReorder: ({ sourceId, targetIndex, commit }) =>
              options.onReorder(sourceId, targetIndex, commit),
          }).children(
            h.span
              .attr("aria-hidden", "true")
              .class(
                "inline-flex size-5 shrink-0 items-center justify-center rounded-control " +
                  "text-ink-tertiary opacity-40 transition-opacity duration-120 " +
                  "group-hover/wcard:opacity-100",
              )
              .children(icon(h, GripVertical, { class: "size-3.5" })),
            renderTitle(),
          ),
          // Uniform circular pill controls matching top header Filter / Display design
          h.div.class("flex shrink-0 items-center gap-1").children(
            widgetFacets.length > 0 &&
              FilterMenuPopover(h, {
                key: `widget-filter-${widget.id}`,
                props: {
                  open: options.filterOpen,
                  facets: [...widgetFacets],
                  rules: [...widgetRules],
                  triggerMode: "header",
                  triggerLabel: t("analytics.widget.filter", { title: widget.title }),
                  badgeCount: customFilterCount,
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
        renderWidgetBody(),
      ),
    );
};
