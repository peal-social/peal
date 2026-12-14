import * as DateTime from "effect/DateTime";
import type { Html } from "effect/ui/html";
import {
  Check,
  Copy,
  ExternalLink,
  GripVertical,
  MoreHorizontal,
  Pencil,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide";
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
  type SortDirection,
  metricColorOf,
  metricLabelOf,
  validMetricsForDimension,
} from "./dashboard.ts";
import {
  InboxWidgetBody,
  kpiValueTextClass,
  renderSortableTableHead,
} from "./InboxAnalyticsWidget.ts";
import {
  type ChartMetric,
  type PeriodDelta,
  type RosterSummary,
  aggregateAccountTotals,
  aggregateDailyMetric,
  buildChannelMetricBars,
  buildEngagementBreakdownBars,
  buildPostMetricBars,
  formatCount,
  formatPeriodDelta,
  formatRate,
  sortAccountsTable,
  sortPublishedPosts,
  sparklineSeriesOf,
  toAreaChartPoints,
  toDailyBarItems,
  totalFollowersOf,
} from "./shared.ts";
import { type SelectedShortLink, ShortLinksWidgetBody } from "./ShortLinksTab.ts";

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

/**
 * Strictly domain-specific per-widget filters:
 * - Multi-metric chart widgets: metric selector only (no global filter duplication, no chart-type selector).
 * - Active comment threads table: Thread state (Unanswered only / Open only).
 * - Short links table: Link status (Active / Disabled).
 * - KPIs, Engagement breakdown, Platform breakdown, and Top performing posts: no widget filter button
 *   (tables have direct column sorting; full widget customization lives in `⋯ -> Configure widget`).
 */
const buildWidgetFilterFacets = (widget: AnalyticsWidget): ReadonlyArray<FilterFacetView> => {
  if (widget.kind === "kpi" || widget.dimension === "engagement") {
    return [];
  }
  if (widget.kind === "table") {
    if (widget.dimension === "inbox") {
      return [
        {
          id: "state",
          label: t("analytics.filter.threadState"),
          icon: "status",
          options: [
            {
              value: "unanswered",
              label: t("analytics.filter.threadUnanswered"),
              count: widget.filterValue === "unanswered" ? 1 : 0,
            },
            {
              value: "open",
              label: t("analytics.filter.threadOpen"),
              count: widget.filterValue === "open" ? 1 : 0,
            },
          ],
        },
      ];
    }
    if (widget.dimension === "short-links") {
      return [
        {
          id: "status",
          label: t("analytics.filter.status"),
          icon: "status",
          options: [
            {
              value: "active",
              label: t("analytics.shortLinks.statusActive"),
              color: "var(--peal-success)",
              count: widget.filterValue === "active" ? 1 : 0,
            },
            {
              value: "disabled",
              label: t("analytics.shortLinks.statusDisabled"),
              color: "var(--peal-danger)",
              count: widget.filterValue === "disabled" ? 1 : 0,
            },
          ],
        },
      ];
    }
    return [];
  }

  // Non-KPI, non-table charts: metric switcher only when multiple metrics exist
  if (widget.dimension === "short-links") {
    return [];
  }
  const validMetrics = validMetricsForDimension(widget.dimension);
  if (validMetrics.length <= 1) {
    return [];
  }
  return [
    {
      id: "metric",
      label: t("analytics.dialog.fieldMetric"),
      icon: "sparkles",
      options: validMetrics.map((m) => ({
        value: m,
        label: metricLabelOf(m),
        count: widget.metric === m ? 1 : 0,
      })),
    },
  ];
};

const buildWidgetFilterRules = (widget: AnalyticsWidget): ReadonlyArray<FilterRule> => {
  if (widget.kind === "table") {
    if (widget.dimension === "inbox" && widget.filterValue !== undefined) {
      return [{ facet: "state", operator: "is", values: [widget.filterValue] }];
    }
    if (widget.dimension === "short-links" && widget.filterValue !== undefined) {
      return [{ facet: "status", operator: "is", values: [widget.filterValue] }];
    }
    return [];
  }
  if (
    widget.kind !== "kpi" &&
    widget.dimension !== "engagement" &&
    widget.dimension !== "short-links" &&
    validMetricsForDimension(widget.dimension).length > 1
  ) {
    return [{ facet: "metric", operator: "is", values: [widget.metric] }];
  }
  return [];
};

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
  } else if (widget.metric === "followers") {
    valueText = formatCount(totalFollowersOf(options.accounts));
    delta = formatPeriodDelta(
      totalFollowersOf(options.accounts),
      totalFollowersOf(options.previousAccounts),
      options.previousKept,
    );
    sparkline = options.showSparklines ? sparklineSeriesOf(options.days, "followers") : undefined;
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

const renderPlatformTableBody = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly accounts: ReadonlyArray<SocialAccountLine>;
    readonly roster: Readonly<Record<string, RosterEntry>>;
    readonly sortBy: string;
    readonly sortDir: SortDirection;
    readonly onSort: (column: string) => Msg;
  },
) => {
  const sorted = sortAccountsTable(options.accounts, options.sortBy, options.sortDir);
  if (sorted.length === 0) {
    return h.p
      .class("m-0 py-6 text-center text-xs text-ink-tertiary")
      .children(t("analytics.chartEmpty"));
  }
  return TableContainer(h, { class: "min-h-0 flex-1 overflow-auto border-0" }).children(
    Table(h).children(
      TableHeader(h).children(
        TableRow(h).children(
          TableHead(h, { class: "px-0 pr-3" }).children(t("analytics.channels.channel")),
          renderSortableTableHead(h, {
            label: t("analytics.channels.followers"),
            column: "followers",
            activeSort: options.sortBy,
            sortDir: options.sortDir,
            align: "right",
            class: "px-2",
            onSort: options.onSort("followers"),
          }),
          renderSortableTableHead(h, {
            label: t("analytics.channels.posts"),
            column: "posts",
            activeSort: options.sortBy,
            sortDir: options.sortDir,
            align: "right",
            class: "px-2",
            onSort: options.onSort("posts"),
          }),
          renderSortableTableHead(h, {
            label: t("analytics.channels.impressions"),
            column: "impressions",
            activeSort: options.sortBy,
            sortDir: options.sortDir,
            align: "right",
            class: "px-2",
            onSort: options.onSort("impressions"),
          }),
          renderSortableTableHead(h, {
            label: t("analytics.channels.engagement"),
            column: "engagement",
            activeSort: options.sortBy,
            sortDir: options.sortDir,
            align: "right",
            class: "pr-0 pl-2",
            onSort: options.onSort("engagement"),
          }),
        ),
      ),
      TableBody(h).children(
        ...sorted.map((acc) => {
          const summary = channelSummaryOf(acc.socialAccountId, options.roster);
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
    readonly sortBy: string;
    readonly sortDir: SortDirection;
    readonly roster: Readonly<Record<string, RosterEntry>>;
    readonly onSort: (column: string) => Msg;
    readonly onOpenPost: (postId: PostId) => Msg;
  },
) => {
  const sorted = sortPublishedPosts(options.posts, options.sortBy, options.sortDir);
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
          renderSortableTableHead(h, {
            label: t("analytics.posts.published"),
            column: "published",
            activeSort: options.sortBy,
            sortDir: options.sortDir,
            align: "left",
            class: "px-2",
            onSort: options.onSort("published"),
          }),
          renderSortableTableHead(h, {
            label: t("analytics.posts.impressions"),
            column: "impressions",
            activeSort: options.sortBy,
            sortDir: options.sortDir,
            align: "right",
            class: "px-2",
            onSort: options.onSort("impressions"),
          }),
          renderSortableTableHead(h, {
            label: t("analytics.posts.engagement"),
            column: "engagement",
            activeSort: options.sortBy,
            sortDir: options.sortDir,
            align: "right",
            class: "px-2",
            onSort: options.onSort("engagement"),
          }),
          renderSortableTableHead(h, {
            label: t("analytics.posts.rate"),
            column: "rate",
            activeSort: options.sortBy,
            sortDir: options.sortDir,
            align: "right",
            class: "pr-0 pl-2",
            onSort: options.onSort("rate"),
          }),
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
  readonly onSortTable: (column: string) => Msg;
  readonly onResize: (colSpan: WidgetColSpan, rowSpan: WidgetRowSpan, commit: boolean) => Msg;
  readonly onSetMenuOpen: (open: boolean) => Msg;
  readonly onConfigure: Msg;
  readonly onDuplicate: Msg;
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
 * Unified customizable Analytics widget shell with pointer drag-to-reorder,
 * calibrated 8-direction resize, domain-specific widget filters, direct
 * clickable column sorting on table widgets, and `⋯` Configure / Rename /
 * Duplicate / Delete menu.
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
  const widgetFacets = buildWidgetFilterFacets(widget);
  const widgetRules = buildWidgetFilterRules(widget);
  const activeFilterBadgeCount =
    widget.kind === "table" && widget.filterValue !== undefined ? 1 : 0;
  const chartHeight = chartHeightForRowSpan(widget.rowSpan);
  const sortDir: SortDirection = widget.sortDir ?? "desc";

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

    if (widget.dimension === "engagement") {
      const totals = aggregateAccountTotals(scopedAccounts);
      const bars = buildEngagementBreakdownBars(totals);
      return BarChart(h, {
        key: `widget-eng-breakdown-${widget.id}-${widget.kind}-${widget.rowSpan}`,
        props: {
          items: [...bars],
          ariaLabel: widget.title,
          valueLabel: t("analytics.dialog.metricEngagement"),
          emptyLabel: t("analytics.chartEmpty"),
          orientation: widget.kind === "bar-vertical" ? "vertical" : "horizontal",
          color,
          height: chartHeight,
        },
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
          sortBy: widget.sortBy ?? "unanswered",
          sortDir,
          filterValue: widget.filterValue ?? null,
          rosterMap: { ...options.rosterMap },
        },
        onEmit: {
          SortRequested: ({ column }) => options.onSortTable(column),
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
          sortBy: widget.sortBy ?? "clicks",
          sortDir,
          filterValue: widget.filterValue ?? null,
          rosterMap: { ...options.rosterMap },
        },
        onEmit: {
          SelectedLink: ({ link }) => options.onSelectShortLink(link),
          SortRequested: ({ column }) => options.onSortTable(column),
          WorkspaceRevoked: ({ workspaceId }) => options.onWorkspaceRevoked(workspaceId),
        },
      });
    }

    if (widget.dimension === "channel" && widget.kind === "table") {
      return renderPlatformTableBody(h, {
        accounts: scopedAccounts,
        roster: options.roster,
        sortBy: widget.sortBy ?? "impressions",
        sortDir,
        onSort: options.onSortTable,
      });
    }

    if (widget.dimension === "post" && widget.kind === "table") {
      return renderPublishedPostsTableBody(h, {
        posts: scopedPosts,
        sortBy: widget.sortBy ?? "impressions",
        sortDir,
        roster: options.roster,
        onSort: options.onSortTable,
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
          summaryMode: dailyMetric === "followers" ? "latest" : "sum",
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
                  badgeCount: activeFilterBadgeCount,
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
                  { value: "configure", label: t("analytics.widget.configure") },
                  { value: "rename", label: t("analytics.widget.rename") },
                  { value: "duplicate", label: t("analytics.widget.duplicate") },
                  { value: "delete", label: t("analytics.widget.delete") },
                ],
              },
              onEmit: {
                Highlighted: () => undefined,
                RequestedOpen: () => options.onSetMenuOpen(true),
                RequestedClose: () => options.onSetMenuOpen(false),
                RequestedQuery: () => undefined,
                Picked: ({ value }) => {
                  if (value === "configure") {
                    return options.onConfigure;
                  }
                  if (value === "rename") {
                    return options.onStartRename;
                  }
                  if (value === "duplicate") {
                    return options.onDuplicate;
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
                      MenuPopup(h, menu, { class: "min-w-[176px]" }).children(
                        MenuItem(h, menu, { value: "configure" }).children(
                          icon(h, SlidersHorizontal, { class: "size-3.5 text-ink-tertiary" }),
                          t("analytics.widget.configure"),
                        ),
                        MenuItem(h, menu, { value: "rename" }).children(
                          icon(h, Pencil, { class: "size-3.5 text-ink-tertiary" }),
                          t("analytics.widget.rename"),
                        ),
                        MenuItem(h, menu, { value: "duplicate" }).children(
                          icon(h, Copy, { class: "size-3.5 text-ink-tertiary" }),
                          t("analytics.widget.duplicate"),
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
