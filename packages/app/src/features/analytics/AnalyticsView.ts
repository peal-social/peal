import type { PealAreaChartPoint, PealChartMetricTab } from "@peal/ui/app";
import {
  formatCompactCount,
  formatInteger,
  PealAreaChart,
  PealBadge,
  PealButton,
  PealCard,
  PealCopyButton,
  PealEmptyState,
  PealPlatformLabel,
  PealSettingsListCard,
  PealTabs,
} from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import { buildChartDateLabels } from "../../app/AppHelpers.ts";
import {
  DEFAULT_LIST_PAGE_SIZE,
  formatWindowedFooterText,
  memoizeLast,
  showMoreLabel,
} from "../../app/ListWindow.ts";
import type { SampleOrganicMetric } from "../../state/WorkspaceData.ts";

export const ANALYTICS_PAGE_SIZE = DEFAULT_LIST_PAGE_SIZE;

type AnalyticsOriginFilter = "all" | "peal" | "native";
type AnalyticsChartRange = "7d" | "14d" | "30d";
type AnalyticsMetricTab = "impressions" | "engagements" | "views";

interface AnalyticsViewOptions<M> {
  readonly activeMetric: AnalyticsMetricTab;
  readonly chartRange: AnalyticsChartRange;
  readonly csvCopied: boolean;
  readonly csvPreviewOpen: boolean;
  readonly hoveredChartIndex: number | null;
  readonly isDemoMode?: boolean;
  readonly metrics: readonly SampleOrganicMetric[];
  readonly onCopyCsv: M;
  readonly onDownloadCsv?: M;
  readonly onHoverChartPoint: (index: number | null) => M;
  readonly onLoadMore?: M;
  readonly onOpenConnections?: M;
  readonly onSelectChartRange: (range: AnalyticsChartRange) => M;
  readonly onSelectMetric: (metric: AnalyticsMetricTab) => M;
  readonly onSelectOriginFilter: (filter: AnalyticsOriginFilter) => M;
  readonly onToggleCsvPreview: M;
  readonly originFilter: AnalyticsOriginFilter;
  readonly visibleCount?: number;
}

const CSV_FORMULA_PREFIX_RE = /^[\t\r=+\-@]/u;

const escapeCsvField = (value: string): string => {
  const neutralized = CSV_FORMULA_PREFIX_RE.test(value) ? `'${value}` : value;

  if (
    neutralized.includes(",") ||
    neutralized.includes('"') ||
    neutralized.includes("\n") ||
    neutralized.includes("\r")
  ) {
    return `"${neutralized.replaceAll('"', '""')}"`;
  }

  return neutralized;
};

export const buildOrganicCsv = (rows: readonly SampleOrganicMetric[]): string => {
  const header =
    "post_id,title,platform,origin,published_date,impressions,likes,comments,shares,views";
  const lines = rows.map((row) =>
    [
      row.postId,
      row.postTitle,
      row.platform,
      row.origin,
      row.publishedDate,
      String(row.impressions),
      String(row.likes),
      String(row.comments),
      String(row.shares),
      String(row.views),
    ]
      .map(escapeCsvField)
      .join(","),
  );

  return [header, ...lines].join("\n");
};

const organicTrendWeights: readonly number[] = [
  0.055, 0.062, 0.068, 0.072, 0.079, 0.082, 0.088, 0.092, 0.096, 0.099, 0.102, 0.105,
];

const chartMetaByMetric = {
  engagements: { color: "#9278f5", title: "Organic engagements" },
  impressions: { color: "#415eee", title: "Organic impressions" },
  views: { color: "#10b981", title: "Video views" },
} as const;

const buildOrganicSeries = (
  rows: readonly SampleOrganicMetric[],
  metric: AnalyticsMetricTab,
  range: AnalyticsChartRange,
  isDemoMode: boolean,
): readonly PealAreaChartPoint[] => {
  const labels = buildChartDateLabels(range, isDemoMode);
  const weights = organicTrendWeights.slice(-labels.length);
  const weightSum = weights.reduce((sum, w) => sum + w, 0) || 1;

  const totalFor = (origin: "peal" | "native"): number =>
    rows
      .filter((r) => r.origin === origin)
      .reduce((sum, r) => {
        if (metric === "impressions") {
          return sum + r.impressions;
        }

        if (metric === "engagements") {
          return sum + r.likes + r.comments + r.shares;
        }

        return sum + r.views;
      }, 0);

  const pealTotal = totalFor("peal");
  const nativeTotal = totalFor("native");

  return labels.map((label, idx) => {
    const share = (weights[idx] ?? 0) / weightSum;

    return {
      label,
      primary: Math.round(pealTotal * share),
      secondary: Math.round(nativeTotal * share),
    };
  });
};

const chartMetaFor = (metric: AnalyticsMetricTab) => chartMetaByMetric[metric];

const sumOrganicMetrics = (rows: readonly SampleOrganicMetric[]) =>
  rows.reduce(
    (acc, row) => ({
      comments: acc.comments + row.comments,
      impressions: acc.impressions + row.impressions,
      likes: acc.likes + row.likes,
      shares: acc.shares + row.shares,
      views: acc.views + row.views,
    }),
    { comments: 0, impressions: 0, likes: 0, shares: 0, views: 0 },
  );

const resolveOrganicChartTitle = (
  hasMixedYouTube: boolean,
  isDemoMode: boolean,
  activeTitle: string,
): string => {
  if (hasMixedYouTube) {
    return isDemoMode
      ? `${activeTitle} (excl. YouTube)`
      : "Organic analytics totals (excl. YouTube)";
  }

  return isDemoMode ? activeTitle : "Organic analytics totals";
};

const renderYouTubeMetricsCard = <M>(
  h: Html.H<M>,
  videoCount: number,
  youtubeTotals: ReturnType<typeof sumOrganicMetrics>,
) =>
  PealCard(h, {
    action: [PealBadge(h, { label: "YouTube Data API v3", tone: "neutral" })],
    children: [
      h.dl.class("grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 lg:grid-cols-5").children(
        [
          { label: "Video views", value: formatCompactCount(youtubeTotals.views) },
          { label: "YouTube likes", value: formatInteger(youtubeTotals.likes) },
          { label: "YouTube comments", value: formatInteger(youtubeTotals.comments) },
          { label: "YouTube shares", value: formatInteger(youtubeTotals.shares) },
          { label: "YouTube videos", value: String(videoCount) },
        ].map((stat) =>
          h.div
            .key(stat.label)
            .children(
              h.dt.class("text-xs text-muted-foreground").children(stat.label),
              h.dd.class("mt-1 text-base tabular-nums text-foreground").children(stat.value),
            ),
        ),
      ),
      h.p
        .class("mt-4 text-xs text-muted-foreground")
        .children(
          "YouTube metrics are sourced via YouTube Data API v3 and displayed separately from non-YouTube networks.",
        ),
    ],
    title: "YouTube metrics",
  });

const buildOrganicMetricTabs = <M>(input: {
  readonly activeMetric: AnalyticsMetricTab;
  readonly chartSourceCount: number;
  readonly engagements: number;
  readonly engagementRate: string;
  readonly hasMixedYouTube: boolean;
  readonly onSelectMetric: (metric: AnalyticsMetricTab) => M;
  readonly totals: ReturnType<typeof sumOrganicMetrics>;
}): readonly PealChartMetricTab<M>[] => [
  {
    active: input.activeMetric === "impressions",
    color: "#415eee",
    detail: input.hasMixedYouTube ? "Excl. YouTube" : "Organic only",
    id: "impressions",
    label: "Impressions",
    onSelect: input.onSelectMetric("impressions"),
    value: formatCompactCount(input.totals.impressions),
  },
  {
    active: input.activeMetric === "engagements",
    badge: input.engagementRate,
    color: "#9278f5",
    detail: `${formatInteger(input.totals.likes)} likes · ${formatInteger(input.totals.comments)} comments`,
    id: "engagements",
    label: "Engagements",
    onSelect: input.onSelectMetric("engagements"),
    value: formatCompactCount(input.engagements),
  },
  {
    active: input.activeMetric === "views",
    badge: `${formatInteger(input.totals.shares)} shares`,
    color: "#10b981",
    detail: input.hasMixedYouTube ? "Non-YouTube views" : "Video views",
    id: "views",
    label: "Views",
    onSelect: input.onSelectMetric("views"),
    value: formatCompactCount(input.totals.views),
  },
  {
    color: "transparent",
    detail: input.hasMixedYouTube ? "Non-YouTube posts" : "Peal + native",
    id: "posts",
    label: "Posts",
    value: String(input.chartSourceCount),
  },
];

const renderAnalyticsEmptyState = <M>(h: Html.H<M>, onOpenConnections: M | undefined) =>
  PealEmptyState(h, {
    ...(onOpenConnections !== undefined
      ? {
          action: [
            PealButton(h, {
              children: ["Add connection"],
              onPress: onOpenConnections,
              size: "sm",
              variant: "primary",
            }),
          ],
        }
      : {}),
    description: "Connect a channel and Peal starts collecting how its posts perform.",
    title: "No analytics yet",
    variant: "analytics",
  });

const renderAnalyticsFilteredEmptyState = <M>(
  h: Html.H<M>,
  originFilter: AnalyticsOriginFilter,
  onClearFilter: M,
) =>
  PealEmptyState(h, {
    action: [
      PealButton(h, {
        children: ["Clear filter"],
        onPress: onClearFilter,
        size: "sm",
        variant: "secondary",
      }),
    ],
    description:
      originFilter === "peal"
        ? "No posts published through Peal have analytics yet."
        : "No native posts have analytics yet.",
    title: "No matching posts",
    variant: "analytics",
  });

const ANALYTICS_GRID_CLASS =
  "md:grid-cols-[minmax(140px,2fr)_minmax(92px,1fr)_64px_82px_48px_72px_56px]";

const filterOrganicMetrics = memoizeLast(
  (
    metrics: readonly SampleOrganicMetric[],
    originFilter: AnalyticsOriginFilter,
  ): readonly SampleOrganicMetric[] =>
    originFilter === "all" ? metrics : metrics.filter((row) => row.origin === originFilter),
);

const renderAnalyticsMetricCell = <M>(h: Html.H<M>, mobileLabel: string, value: number) =>
  h.div
    .class("min-w-0 md:text-right")
    .children(
      h.span.class("block text-[11px] text-muted-foreground md:hidden").children(mobileLabel),
      h.span
        .class("block truncate text-[13px] tabular-nums text-foreground md:whitespace-nowrap")
        .children(formatInteger(value)),
    );

const renderAnalyticsRow = <M>(h: Html.H<M>, row: SampleOrganicMetric) =>
  h.div
    .key(`${row.postId}-${row.platform}`)
    .class(
      `flex flex-col gap-2.5 px-5 py-3.5 text-[13px] transition-colors hover:bg-gray-50/60 dark:hover:bg-obsidian-800/40 md:grid ${ANALYTICS_GRID_CLASS} md:items-center md:gap-4`,
    )
    .children(
      h.div
        .class("flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5 min-w-0 md:contents")
        .children(
          h.div
            .class("min-w-0 flex-1")
            .children(
              h.p.class("truncate font-medium text-foreground").children(row.postTitle),
              h.p.class("text-xs tabular-nums text-muted-foreground").children(row.publishedDate),
            ),
          h.div.class("flex shrink-0 items-center gap-2 md:contents").children(
            h.div.class("min-w-0").children(PealPlatformLabel(h, { platform: row.platform })),
            h.div.children(
              PealBadge(h, {
                label: row.origin === "peal" ? "Peal" : "Native",
                tone: row.origin === "peal" ? "blue" : "neutral",
              }),
            ),
          ),
        ),
      h.div
        .class(
          "grid grid-cols-4 gap-2 border-t border-gray-100 pt-2 dark:border-obsidian-800 md:contents",
        )
        .children(
          renderAnalyticsMetricCell(h, "Impr.", row.impressions),
          renderAnalyticsMetricCell(h, "Likes", row.likes),
          renderAnalyticsMetricCell(h, "Comm.", row.comments),
          renderAnalyticsMetricCell(h, "Views", row.views),
        ),
    );

const renderAnalyticsTable = <M>(
  h: Html.H<M>,
  _cacheKey: string,
  filtered: readonly SampleOrganicMetric[],
  visibleCount: number,
  totalCount: number,
  onLoadMore: M | undefined,
) => {
  const visible = filtered.length <= visibleCount ? filtered : filtered.slice(0, visibleCount);
  const hasMore = visible.length < filtered.length;

  return PealSettingsListCard(h, {
    children: visible.map((row) => h.lazy(renderAnalyticsRow<M>, row)),
    columns: [
      { className: "whitespace-nowrap", label: "Post" },
      { className: "whitespace-nowrap", label: "Platform" },
      { className: "whitespace-nowrap", label: "Origin" },
      { align: "right", className: "whitespace-nowrap", label: "Impressions" },
      { align: "right", className: "whitespace-nowrap", label: "Likes" },
      { align: "right", className: "whitespace-nowrap", label: "Comments" },
      { align: "right", className: "whitespace-nowrap", label: "Views" },
    ],
    ...(hasMore && onLoadMore !== undefined
      ? {
          footerAction: [
            PealButton(h, {
              children: [showMoreLabel(visible.length, filtered.length)],
              key: "analytics-show-more",
              onPress: onLoadMore,
              size: "sm",
              variant: "secondary",
            }),
          ],
        }
      : {}),
    footerText: formatWindowedFooterText({
      matched: filtered.length,
      noun: "post",
      shown: visible.length,
      total: totalCount,
    }),
    headerClassName: ANALYTICS_GRID_CLASS,
  });
};

const renderAnalyticsOriginBar = <M>(
  h: Html.H<M>,
  options: AnalyticsViewOptions<M>,
  filteredCount: number,
) => {
  const pealCount = options.metrics.filter((row) => row.origin === "peal").length;
  const nativeCount = options.metrics.filter((row) => row.origin === "native").length;

  return h.div.class("flex flex-wrap items-center justify-between gap-3").children(
    PealTabs(h, {
      active: options.originFilter,
      ariaLabel: "Filter organic analytics by origin",
      items: [
        { badge: String(options.metrics.length), id: "all", label: "All" },
        { ...(pealCount > 0 ? { badge: String(pealCount) } : {}), id: "peal", label: "Peal" },
        {
          ...(nativeCount > 0 ? { badge: String(nativeCount) } : {}),
          id: "native",
          label: "Native",
        },
      ],
      onSelect: options.onSelectOriginFilter,
    }),
    PealButton(h, {
      children: [options.csvPreviewOpen ? "Hide CSV" : "Export CSV"],
      disabled: filteredCount === 0 && !options.csvPreviewOpen,
      onPress: options.onToggleCsvPreview,
      size: "sm",
      variant: "secondary",
    }),
  );
};

const computeAnalyticsSummary = <M>(
  options: AnalyticsViewOptions<M>,
  filtered: readonly SampleOrganicMetric[],
) => {
  const youtubeRows = filtered.filter((row) => row.platform === "youtube");
  const nonYoutubeRows = filtered.filter((row) => row.platform !== "youtube");
  const hasMixedYouTube = youtubeRows.length > 0 && nonYoutubeRows.length > 0;
  const chartSourceRows = hasMixedYouTube ? nonYoutubeRows : filtered;
  const totals = sumOrganicMetrics(chartSourceRows);
  const engagements = totals.likes + totals.comments + totals.shares;
  const engagementRate =
    totals.impressions > 0 ? `${((engagements / totals.impressions) * 100).toFixed(1)}%` : "0%";

  return {
    activeMeta: chartMetaFor(options.activeMetric),
    chartSourceRows,
    hasMixedYouTube,
    isYouTubeOnly: youtubeRows.length > 0 && nonYoutubeRows.length === 0,
    metricTabs: buildOrganicMetricTabs({
      activeMetric: options.activeMetric,
      chartSourceCount: chartSourceRows.length,
      engagementRate,
      engagements,
      hasMixedYouTube,
      onSelectMetric: options.onSelectMetric,
      totals,
    }),
    youtubeRowsCount: youtubeRows.length,
    youtubeTotals: sumOrganicMetrics(youtubeRows),
  };
};

const renderAnalyticsSummarySection = <M>(
  h: Html.H<M>,
  options: AnalyticsViewOptions<M>,
  filtered: readonly SampleOrganicMetric[],
) => {
  const summary = computeAnalyticsSummary(options, filtered);
  const isDemoMode = options.isDemoMode === true;

  return [
    !summary.isYouTubeOnly &&
      PealAreaChart(h, {
        activeRange: options.chartRange,
        hidePlot: !isDemoMode,
        hoveredIndex: options.hoveredChartIndex,
        idPrefix: `organic-${options.activeMetric}`,
        onHoverPoint: options.onHoverChartPoint,
        onSelectRange: options.onSelectChartRange,
        points: isDemoMode
          ? buildOrganicSeries(
              summary.chartSourceRows,
              options.activeMetric,
              options.chartRange,
              true,
            )
          : [],
        primaryColor: summary.activeMeta.color,
        primaryLabel: "Peal",
        secondaryColor: "#a1a1aa",
        secondaryLabel: "Native",
        tabs: summary.metricTabs,
        title: resolveOrganicChartTitle(
          summary.hasMixedYouTube,
          isDemoMode,
          summary.activeMeta.title,
        ),
      }),
    !summary.isYouTubeOnly &&
      !isDemoMode &&
      h.p
        .class("text-xs text-muted-foreground")
        .children(
          "Showing cumulative totals across synced posts. Daily trend charts appear once historical snapshots are collected.",
        ),
    summary.youtubeRowsCount > 0 &&
      renderYouTubeMetricsCard(h, summary.youtubeRowsCount, summary.youtubeTotals),
  ];
};

const renderAnalyticsCsvCard = <M>(
  h: Html.H<M>,
  options: AnalyticsViewOptions<M>,
  filtered: readonly SampleOrganicMetric[],
) =>
  PealCard(h, {
    action: [
      PealCopyButton(h, {
        ariaLabel: "Copy CSV data",
        copied: options.csvCopied,
        label: "Copy CSV",
        onCopy: options.onCopyCsv,
      }),
      PealButton(h, {
        children: ["Download .csv"],
        onPress: options.onDownloadCsv ?? options.onCopyCsv,
        size: "sm",
        variant: "primary",
      }),
    ],
    children: [
      h.pre
        .class(
          "overflow-x-auto rounded-xl border border-obsidian-800 bg-obsidian-950 p-3.5 font-mono text-xs text-gray-100",
        )
        .children(buildOrganicCsv(filtered)),
    ],
    title: "CSV export",
  });

const renderAnalyticsBody = <M>(
  h: Html.H<M>,
  options: AnalyticsViewOptions<M>,
  filtered: readonly SampleOrganicMetric[],
  visibleCount: number,
) => {
  if (filtered.length === 0) {
    return options.metrics.length === 0
      ? renderAnalyticsEmptyState(h, options.onOpenConnections)
      : renderAnalyticsFilteredEmptyState(
          h,
          options.originFilter,
          options.onSelectOriginFilter("all"),
        );
  }

  return h.lazy(
    renderAnalyticsTable<M>,
    "analytics-rows",
    filtered,
    visibleCount,
    options.metrics.length,
    options.onLoadMore,
  );
};

/**
 * Calm Day-1 organic analytics with an integrated metric-tabbed SVG area chart,
 * `Peal` + `Native` origin filtering, and 1-click RFC 4180 CSV export (strictly separate from paid spend).
 */
export const AnalyticsView = <M>(h: Html.H<M>, options: AnalyticsViewOptions<M>) => {
  const filtered = filterOrganicMetrics(options.metrics, options.originFilter);
  const visibleCount = options.visibleCount ?? ANALYTICS_PAGE_SIZE;

  return h.div
    .class("space-y-5")
    .children(
      renderAnalyticsOriginBar(h, options, filtered.length),
      ...renderAnalyticsSummarySection(h, options, filtered),
      options.csvPreviewOpen && renderAnalyticsCsvCard(h, options, filtered),
      renderAnalyticsBody(h, options, filtered, visibleCount),
    );
};
