import type { PealAreaChartPoint, PealChartMetricTab } from "@peal/ui/app";
import {
  formatCompactCount,
  formatInteger,
  pealAreaChart,
  pealButton,
  pealEmptyState,
  pealIcons,
  pealPlatformLabel,
  pealSettingsGroup,
  pealSettingsGroupRow,
  pealTable,
  pealTableRowClass,
  pealTabs,
} from "@peal/ui/app";
import * as Array from "effect/Array";
import type { Html } from "effect/ui/html";
import { buildChartDateLabels } from "../../app/AppHelpers.ts";
import { DEFAULT_LIST_PAGE_SIZE, memoizeLast, showMoreLabel } from "../../app/ListWindow.ts";
import type { SectionNoticeContent } from "../../app/views/SectionNotice.ts";
import type { SampleOrganicMetric } from "../../state/WorkspaceData.ts";

export const ANALYTICS_PAGE_SIZE = DEFAULT_LIST_PAGE_SIZE;

type AnalyticsOriginFilter = "all" | "peal" | "native";
type AnalyticsChartRange = "7d" | "14d" | "30d";
type AnalyticsMetricTab = "impressions" | "engagements" | "views";

interface AnalyticsViewOptions<M> {
  readonly activeMetric: AnalyticsMetricTab;
  readonly chartRange: AnalyticsChartRange;
  /** Whether the workspace has connected accounts, so there is nothing to connect first. */
  readonly hasConnections?: boolean;
  readonly hoveredChartIndex: number | null;
  readonly isDemoMode?: boolean;
  readonly metrics: readonly SampleOrganicMetric[];
  /** Shown instead of "No analytics yet" when the numbers haven't loaded. */
  readonly notice?: SectionNoticeContent<M>;
  readonly onDownloadCsv: M;
  readonly onHoverChartPoint: (index: number | null) => M;
  readonly onLoadMore?: M;
  readonly onOpenConnections?: M;
  readonly onSelectChartRange: (range: AnalyticsChartRange) => M;
  readonly onSelectMetric: (metric: AnalyticsMetricTab) => M;
  readonly onSelectOriginFilter: (filter: AnalyticsOriginFilter) => M;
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
): readonly PealAreaChartPoint[] => {
  const labels = buildChartDateLabels(range);
  const weights = organicTrendWeights.slice(-labels.length);
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0) || 1;

  const totalFor = (origin: "peal" | "native"): number =>
    rows
      .filter((row) => row.origin === origin)
      .reduce((sum, row) => {
        if (metric === "impressions") {
          return sum + row.impressions;
        }

        if (metric === "engagements") {
          return sum + row.likes + row.comments + row.shares;
        }

        return sum + row.views;
      }, 0);

  const pealTotal = totalFor("peal");
  const nativeTotal = totalFor("native");

  return labels.map((label, index) => {
    const share = (weights[index] ?? 0) / weightSum;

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

const resolveOrganicChartTitle = ({
  activeTitle,
  hasMixedYouTube,
  isDemoMode,
}: {
  readonly activeTitle: string;
  readonly hasMixedYouTube: boolean;
  readonly isDemoMode: boolean;
}): string => {
  if (hasMixedYouTube) {
    return isDemoMode
      ? `${activeTitle} (excl. YouTube)`
      : "Organic analytics totals (excl. YouTube)";
  }

  return isDemoMode ? activeTitle : "Organic analytics totals";
};

/** YouTube's own numbers. Its terms keep them apart from the totals of other networks. */
const renderYouTubeMetrics = <M>(
  h: Html.H<M>,
  videoCount: number,
  youtubeTotals: ReturnType<typeof sumOrganicMetrics>,
  hasTotalsAbove: boolean,
) =>
  pealSettingsGroup(h, {
    children: [
      pealSettingsGroupRow(h, {
        children: [
          h.dl.class("grid grid-cols-2 gap-6 sm:grid-cols-5").children(
            [
              { label: "Video views", value: formatCompactCount(youtubeTotals.views) },
              { label: "Likes", value: formatInteger(youtubeTotals.likes) },
              { label: "Comments", value: formatInteger(youtubeTotals.comments) },
              { label: "Shares", value: formatInteger(youtubeTotals.shares) },
              { label: "Videos", value: String(videoCount) },
            ].map((stat) =>
              h.div
                .key(stat.label)
                .children(
                  h.dt.class("text-sm text-gray-500 dark:text-obsidian-400").children(stat.label),
                  h.dd
                    .class("mt-1 text-xl tabular-nums text-gray-950 dark:text-white")
                    .children(stat.value),
                ),
            ),
          ),
        ],
      }),
    ],
    description: hasTotalsAbove
      ? "From the YouTube Data API v3. Not part of the totals above."
      : "From the YouTube Data API v3.",
    title: "YouTube",
  });

const buildOrganicMetricTabs = <M>(input: {
  readonly activeMetric: AnalyticsMetricTab;
  readonly engagements: number;
  readonly onSelectMetric: (metric: AnalyticsMetricTab) => M;
  readonly totals: ReturnType<typeof sumOrganicMetrics>;
}): readonly PealChartMetricTab<M>[] =>
  [
    {
      id: "impressions" as const,
      label: "Impressions",
      value: formatCompactCount(input.totals.impressions),
    },
    {
      id: "engagements" as const,
      label: "Engagements",
      value: formatCompactCount(input.engagements),
    },
    { id: "views" as const, label: "Video views", value: formatCompactCount(input.totals.views) },
  ].map((tab) => ({
    ...tab,
    active: input.activeMetric === tab.id,
    onSelect: input.onSelectMetric(tab.id),
  }));

const renderAnalyticsEmptyState = <M>(h: Html.H<M>, options: AnalyticsViewOptions<M>) => {
  if (Array.isReadonlyArrayNonEmpty(options.metrics)) {
    return pealEmptyState(h, {
      action: [
        pealButton(h, {
          children: ["Clear filter"],
          onPress: options.onSelectOriginFilter("all"),
          variant: "secondary",
        }),
      ],
      icon: pealIcons.barChart3,
      title: "No matching posts",
    });
  }

  if (options.notice !== undefined && options.notice !== null) {
    return options.notice;
  }

  if (options.hasConnections === true) {
    return pealEmptyState(h, {
      description: "Results show up here after Peal reads them from your accounts.",
      icon: pealIcons.barChart3,
      title: "No analytics yet",
    });
  }

  return pealEmptyState(h, {
    ...(options.onOpenConnections !== undefined
      ? {
          action: [
            pealButton(h, {
              children: ["Add connection"],
              onPress: options.onOpenConnections,
              variant: "secondary",
            }),
          ],
        }
      : {}),
    description: "Connect an account to see how its posts do.",
    icon: pealIcons.barChart3,
    title: "No analytics yet",
  });
};

const ANALYTICS_GRID_CLASS =
  "md:grid-cols-[minmax(0,1fr)_7rem_6rem_3.5rem_5.5rem_3.5rem] xl:grid-cols-[minmax(0,1fr)_8rem_6rem_5rem_6rem_5rem]";

const filterOrganicMetrics = memoizeLast(
  (
    metrics: readonly SampleOrganicMetric[],
    originFilter: AnalyticsOriginFilter,
  ): readonly SampleOrganicMetric[] =>
    originFilter === "all" ? metrics : metrics.filter((row) => row.origin === originFilter),
);

const renderAnalyticsMetricCell = <M>(h: Html.H<M>, mobileLabel: string, value: number) =>
  h.div
    .class("tabular-nums md:text-right")
    .children(
      formatInteger(value),
      h.span.class("text-gray-500 md:hidden dark:text-obsidian-400").children(` ${mobileLabel}`),
    );

const renderAnalyticsRow = <M>(h: Html.H<M>, row: SampleOrganicMetric) =>
  h.div
    .key(row.metricKey ?? `${row.postId}-${row.platform}`)
    .class(pealTableRowClass(ANALYTICS_GRID_CLASS))
    .children(
      h.p
        .attr("title", row.postTitle)
        .class("min-w-0 truncate font-medium text-gray-950 max-md:w-full dark:text-white")
        .children(row.postTitle),
      pealPlatformLabel(h, { platform: row.platform }),
      renderAnalyticsMetricCell(h, "impressions", row.impressions),
      renderAnalyticsMetricCell(h, "likes", row.likes),
      renderAnalyticsMetricCell(h, "comments", row.comments),
      renderAnalyticsMetricCell(h, "views", row.views),
    );

const renderAnalyticsTable = <M>(
  h: Html.H<M>,
  _cacheKey: string,
  filtered: readonly SampleOrganicMetric[],
  visibleCount: number,
  onLoadMore: M | undefined,
) => {
  const visible = filtered.length <= visibleCount ? filtered : filtered.slice(0, visibleCount);

  return pealTable(h, {
    children: visible.map((row) => h.lazy(renderAnalyticsRow<M>, row)),
    columns: [
      { label: "Post" },
      { label: "Network" },
      { align: "right", label: "Impressions" },
      { align: "right", label: "Likes" },
      { align: "right", label: "Comments" },
      { align: "right", label: "Views" },
    ],
    ...(visible.length < filtered.length && onLoadMore !== undefined
      ? {
          footer: [
            pealButton(h, {
              children: [showMoreLabel(visible.length, filtered.length)],
              key: "analytics-show-more",
              onPress: onLoadMore,
              size: "sm",
              variant: "ghost",
            }),
          ],
        }
      : {}),
    gridClassName: ANALYTICS_GRID_CLASS,
  });
};

const renderAnalyticsOriginBar = <M>(
  h: Html.H<M>,
  options: AnalyticsViewOptions<M>,
  filteredCount: number,
) =>
  h.div.class("flex flex-wrap items-center justify-between gap-3").children(
    pealTabs(h, {
      active: options.originFilter,
      ariaLabel: "Filter posts by where they were published",
      items: [
        { id: "all", label: "All" },
        { id: "peal", label: "Peal" },
        { id: "native", label: "Native" },
      ],
      onSelect: options.onSelectOriginFilter,
    }),
    pealButton(h, {
      children: ["Export CSV"],
      disabled: filteredCount === 0,
      onPress: options.onDownloadCsv,
      size: "sm",
      variant: "secondary",
    }),
  );

const computeAnalyticsSummary = <M>(
  options: AnalyticsViewOptions<M>,
  filtered: readonly SampleOrganicMetric[],
) => {
  const youtubeRows = filtered.filter((row) => row.platform === "youtube");
  const nonYoutubeRows = filtered.filter((row) => row.platform !== "youtube");
  const hasMixedYouTube =
    Array.isReadonlyArrayNonEmpty(youtubeRows) && Array.isReadonlyArrayNonEmpty(nonYoutubeRows);
  const chartSourceRows = hasMixedYouTube ? nonYoutubeRows : filtered;
  const totals = sumOrganicMetrics(chartSourceRows);
  const engagements = totals.likes + totals.comments + totals.shares;

  return {
    activeMeta: chartMetaFor(options.activeMetric),
    chartSourceRows,
    hasMixedYouTube,
    isYouTubeOnly:
      Array.isReadonlyArrayNonEmpty(youtubeRows) && Array.isReadonlyArrayEmpty(nonYoutubeRows),
    metricTabs: buildOrganicMetricTabs({
      activeMetric: options.activeMetric,
      engagements,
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
      pealAreaChart(h, {
        activeRange: options.chartRange,
        hidePlot: !isDemoMode,
        hoveredIndex: options.hoveredChartIndex,
        idPrefix: `organic-${options.activeMetric}`,
        onHoverPoint: options.onHoverChartPoint,
        onSelectRange: options.onSelectChartRange,
        points: isDemoMode
          ? buildOrganicSeries(summary.chartSourceRows, options.activeMetric, options.chartRange)
          : [],
        primaryColor: summary.activeMeta.color,
        primaryLabel: "Peal",
        secondaryColor: "#a1a1aa",
        secondaryLabel: "Native",
        tabs: summary.metricTabs,
        title: resolveOrganicChartTitle({
          activeTitle: summary.activeMeta.title,
          hasMixedYouTube: summary.hasMixedYouTube,
          isDemoMode,
        }),
      }),
    summary.youtubeRowsCount > 0 &&
      renderYouTubeMetrics(
        h,
        summary.youtubeRowsCount,
        summary.youtubeTotals,
        !summary.isYouTubeOnly,
      ),
  ];
};

/** Organic analytics: totals with a trend, YouTube's own numbers, and one row per post. */
export const analyticsView = <M>(h: Html.H<M>, options: AnalyticsViewOptions<M>) => {
  const filtered = filterOrganicMetrics(options.metrics, options.originFilter);

  return h.div
    .class("space-y-8")
    .children(
      Array.isReadonlyArrayNonEmpty(options.metrics) &&
        renderAnalyticsOriginBar(h, options, filtered.length),
      ...(filtered.length > 0
        ? [
            ...renderAnalyticsSummarySection(h, options, filtered),
            h.lazy(
              renderAnalyticsTable<M>,
              "analytics-rows",
              filtered,
              options.visibleCount ?? ANALYTICS_PAGE_SIZE,
              options.onLoadMore,
            ),
          ]
        : [renderAnalyticsEmptyState(h, options)]),
    );
};
