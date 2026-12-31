import type { AnalyticsTimeSeries } from "@peal/shared/AnalyticsTimeSeries";
import { sumKnown } from "@peal/shared/AnalyticsTimeSeries";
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
  socialPlatformMeta,
} from "@peal/ui/app";
import * as Array from "effect/Array";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { buildChartDateLabels } from "../../app/AppHelpers.ts";
import { DEFAULT_LIST_PAGE_SIZE, memoizeLast, showMoreLabel } from "../../app/ListWindow.ts";
import type { SectionNoticeContent } from "../../app/views/SectionNotice.ts";
import type {
  ChartRange,
  OrganicOriginFilter,
  OrganicTrendMetric,
} from "../../state/AnalyticsTrend.ts";
import { organicTrendChart, trendGapNote } from "../../state/AnalyticsTrend.ts";
import type { SampleOrganicMetric } from "../../state/WorkspaceData.ts";

export const ANALYTICS_PAGE_SIZE = DEFAULT_LIST_PAGE_SIZE;

type AnalyticsOriginFilter = OrganicOriginFilter;
type AnalyticsChartRange = ChartRange;
type AnalyticsMetricTab = OrganicTrendMetric;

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
  /** Shown in place of the chart while its numbers load, or when they didn't. */
  readonly trendNotice?: SectionNoticeContent<M>;
  /** The daily numbers, once they have loaded. */
  readonly trendSeries?: AnalyticsTimeSeries | null;
  readonly visibleCount?: number;
}

/** A cell a spreadsheet would run as a formula, at its start or after a `;` some of them split on. */
const CSV_FORMULA_RE =
  /^[\t\r\n=+\-@\uFF1D\uFF0B\uFF0D\uFF20]|;\s*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]/u;

const escapeCsvField = (value: string): string => {
  const neutralized = CSV_FORMULA_RE.test(value) ? `'${value}` : value;

  return /[",\n\r]/u.test(neutralized) ? `"${neutralized.replaceAll('"', '""')}"` : neutralized;
};

/** An unreported number leaves its cell empty: a `0` there would be a made-up result. */
const csvNumber = (value: number | null | undefined): string =>
  value === null || value === undefined ? "" : String(value);

const CSV_HEADER =
  "post_id,title,platform,origin,published_date,impressions,likes,comments,shares,views";

export const buildOrganicCsv = (rows: readonly SampleOrganicMetric[]): string => {
  const lines = rows.map((row) =>
    [
      row.postId,
      row.postTitle,
      row.platform,
      row.origin,
      row.publishedDate,
      csvNumber(row.impressions),
      csvNumber(row.likes),
      csvNumber(row.comments),
      csvNumber(row.shares),
      csvNumber(row.views),
    ]
      .map(escapeCsvField)
      .join(","),
  );

  return [CSV_HEADER, ...lines].join("\n");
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
    sumOrganicMetrics(rows.filter((row) => row.origin === origin))[metric] ?? 0;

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

const engagementsOf = (row: SampleOrganicMetric): number | null =>
  sumKnown([row.likes, row.comments, row.shares]);

/** Adds up what the networks reported. `null` when none of them did. */
const sumOrganicMetrics = (rows: readonly SampleOrganicMetric[]) => ({
  comments: sumKnown(rows.map((row) => row.comments)),
  engagements: sumKnown(rows.map(engagementsOf)),
  impressions: sumKnown(rows.map((row) => row.impressions)),
  likes: sumKnown(rows.map((row) => row.likes)),
  shares: sumKnown(rows.map((row) => row.shares)),
  views: sumKnown(rows.map((row) => row.views)),
});

const NOT_REPORTED = "—";

const reported = (value: number | null, format: (value: number) => string): string =>
  value === null ? NOT_REPORTED : format(value);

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
              { label: "Video views", value: reported(youtubeTotals.views, formatCompactCount) },
              { label: "Likes", value: reported(youtubeTotals.likes, formatInteger) },
              { label: "Comments", value: reported(youtubeTotals.comments, formatInteger) },
              { label: "Shares", value: reported(youtubeTotals.shares, formatInteger) },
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
  readonly onSelectMetric: (metric: AnalyticsMetricTab) => M;
  readonly totals: ReturnType<typeof sumOrganicMetrics>;
}): readonly PealChartMetricTab<M>[] =>
  [
    {
      id: "impressions" as const,
      label: "Impressions",
      value: reported(input.totals.impressions, formatCompactCount),
    },
    {
      id: "engagements" as const,
      label: "Engagements",
      value: reported(input.totals.engagements, formatCompactCount),
    },
    {
      id: "views" as const,
      label: "Video views",
      value: reported(input.totals.views, formatCompactCount),
    },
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

const renderAnalyticsMetricCell = <M>(h: Html.H<M>, mobileLabel: string, value: number | null) =>
  h.div
    .class("tabular-nums md:text-right")
    .children(
      value === null
        ? h.span
            .attr("title", "Not reported by this network")
            .class("text-gray-500 dark:text-obsidian-400")
            .children(
              h.span.attr("aria-hidden", "true").children(NOT_REPORTED),
              h.span.class("sr-only").children("Not reported"),
            )
        : formatInteger(value),
      h.span.class("text-gray-500 md:hidden dark:text-obsidian-400").children(` ${mobileLabel}`),
    );

/** When the post went out, which is also the link to it when the network gave one. */
const renderPostedOn = <M>(
  h: Html.H<M>,
  { permalink, platform, publishedDate }: SampleOrganicMetric,
) =>
  permalink === undefined || !permalink.startsWith("https://")
    ? publishedDate.length > 0 &&
      h.p.class("text-gray-500 dark:text-obsidian-400").children(publishedDate)
    : h.a
        .attrs({ href: permalink, rel: "noopener noreferrer", target: "_blank" })
        .class(
          "rounded-sm text-gray-500 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-obsidian-400",
        )
        .children(
          publishedDate.length > 0 ? publishedDate : "View post",
          h.span.class("sr-only").children(` on ${socialPlatformMeta[platform].label}`),
          h.span.attr("aria-hidden", "true").children(" ↗"),
        );

const renderAnalyticsRow = <M>(h: Html.H<M>, row: SampleOrganicMetric) =>
  h.div
    .key(row.metricKey ?? `${row.postId}-${row.platform}`)
    .class(pealTableRowClass(ANALYTICS_GRID_CLASS))
    .children(
      h.div
        .class("min-w-0 max-md:w-full")
        .children(
          h.p
            .attr("title", row.postTitle)
            .class("truncate font-medium text-gray-950 dark:text-white")
            .children(row.postTitle),
          renderPostedOn(h, row),
        ),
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

  return {
    activeMeta: chartMetaFor(options.activeMetric),
    chartSourceRows,
    hasMixedYouTube,
    isYouTubeOnly:
      Array.isReadonlyArrayNonEmpty(youtubeRows) && Array.isReadonlyArrayEmpty(nonYoutubeRows),
    metricTabs: buildOrganicMetricTabs({
      activeMetric: options.activeMetric,
      onSelectMetric: options.onSelectMetric,
      totals,
    }),
    youtubeRowsCount: youtubeRows.length,
    youtubeTotals: sumOrganicMetrics(youtubeRows),
  };
};

interface OrganicTrend<M> {
  readonly placeholder: View.Content<M, never> | null;
  readonly points: readonly PealAreaChartPoint[];
}

/** The line to draw, or what stands in for it: still loading, didn't load, or not enough days. */
const resolveOrganicTrend = <M>(
  h: Html.H<M>,
  options: AnalyticsViewOptions<M>,
  chartSourceRows: readonly SampleOrganicMetric[],
): OrganicTrend<M> => {
  if (options.isDemoMode === true) {
    return {
      placeholder: null,
      points: buildOrganicSeries(chartSourceRows, options.activeMetric, options.chartRange),
    };
  }

  const series = options.trendSeries?.organic ?? null;
  if (options.trendSeries === undefined || options.trendSeries === null || series === null) {
    return { placeholder: options.trendNotice ?? null, points: [] };
  }

  const chart = organicTrendChart(series, {
    from: options.trendSeries.from,
    metric: options.activeMetric,
    originFilter: options.originFilter,
    to: options.trendSeries.to,
  });
  const note = trendGapNote(chart);

  return {
    placeholder:
      note === null
        ? null
        : h.p.class("text-sm text-gray-500 dark:text-obsidian-400").children(note),
    points: chart.points,
  };
};

const renderAnalyticsSummarySection = <M>(
  h: Html.H<M>,
  options: AnalyticsViewOptions<M>,
  filtered: readonly SampleOrganicMetric[],
) => {
  const summary = computeAnalyticsSummary(options, filtered);
  const { placeholder, points } = resolveOrganicTrend(h, options, summary.chartSourceRows);
  const showsNative = options.originFilter === "all";
  // Without a trend to load, there is nothing to hold a place for.
  const hidePlot = placeholder === null && Array.isReadonlyArrayEmpty(points);
  const title = hidePlot ? "Organic analytics totals" : summary.activeMeta.title;

  return [
    !summary.isYouTubeOnly &&
      pealAreaChart(h, {
        activeRange: options.chartRange,
        hidePlot,
        hoveredIndex: options.hoveredChartIndex,
        idPrefix: `organic-${options.activeMetric}`,
        onHoverPoint: options.onHoverChartPoint,
        onSelectRange: options.onSelectChartRange,
        ...(placeholder === null ? {} : { placeholder }),
        points,
        primaryColor: summary.activeMeta.color,
        primaryLabel: options.originFilter === "native" ? "Native" : "Peal",
        secondaryColor: "#a1a1aa",
        ...(showsNative ? { secondaryLabel: "Native" } : {}),
        tabs: summary.metricTabs,
        title: summary.hasMixedYouTube ? `${title} (excl. YouTube)` : title,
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
