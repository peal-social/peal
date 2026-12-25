import type { PealAreaChartPoint, PealChartMetricTab } from "@peal/ui/app";
import {
  formatCompactCount,
  formatInteger,
  formatViewingCount,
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
import type { SampleOrganicMetric } from "../../state/WorkspaceData.ts";

type AnalyticsOriginFilter = "all" | "peal" | "native";
type AnalyticsChartRange = "7d" | "14d" | "30d";
type AnalyticsMetricTab = "impressions" | "engagements" | "views";

export const ANALYTICS_PAGE_SIZE = 50;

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
  readonly onOpenConnections?: M;
  readonly onSelectChartRange: (range: AnalyticsChartRange) => M;
  readonly onSelectMetric: (metric: AnalyticsMetricTab) => M;
  readonly onSelectOriginFilter: (filter: AnalyticsOriginFilter) => M;
  readonly onShowMore?: M;
  readonly onToggleCsvPreview: M;
  readonly originFilter: AnalyticsOriginFilter;
  readonly visibleRows?: number;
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

interface OrganicTotals {
  readonly comments: number;
  readonly impressions: number;
  readonly likes: number;
  readonly shares: number;
  readonly views: number;
}

interface OrganicOriginTotals {
  readonly native: OrganicTotals;
  readonly peal: OrganicTotals;
}

interface OrganicSummary {
  readonly filteredCount: number;
  readonly nonYoutubeByOrigin: OrganicOriginTotals;
  readonly nonYoutubeCount: number;
  readonly nonYoutubeTotals: OrganicTotals;
  readonly youtubeByOrigin: OrganicOriginTotals;
  readonly youtubeCount: number;
  readonly youtubeTotals: OrganicTotals;
}

const makeMutableTotals = () => ({
  comments: 0,
  impressions: 0,
  likes: 0,
  shares: 0,
  views: 0,
});

const addRowToTotals = (
  acc: ReturnType<typeof makeMutableTotals>,
  row: SampleOrganicMetric,
): void => {
  acc.comments += row.comments;
  acc.impressions += row.impressions;
  acc.likes += row.likes;
  acc.shares += row.shares;
  acc.views += row.views;
};

const summarizeOrganicMetrics = (
  metrics: readonly SampleOrganicMetric[],
  originFilter: AnalyticsOriginFilter,
): OrganicSummary => {
  const youtubeTotals = makeMutableTotals();
  const nonYoutubeTotals = makeMutableTotals();
  const youtubePeal = makeMutableTotals();
  const youtubeNative = makeMutableTotals();
  const nonYoutubePeal = makeMutableTotals();
  const nonYoutubeNative = makeMutableTotals();
  let filteredCount = 0;
  let youtubeCount = 0;
  let nonYoutubeCount = 0;

  for (const row of metrics) {
    if (originFilter !== "all" && row.origin !== originFilter) {
      continue;
    }

    filteredCount += 1;
    if (row.platform === "youtube") {
      youtubeCount += 1;
      addRowToTotals(youtubeTotals, row);
      addRowToTotals(row.origin === "peal" ? youtubePeal : youtubeNative, row);
    } else {
      nonYoutubeCount += 1;
      addRowToTotals(nonYoutubeTotals, row);
      addRowToTotals(row.origin === "peal" ? nonYoutubePeal : nonYoutubeNative, row);
    }
  }

  return {
    filteredCount,
    nonYoutubeByOrigin: { native: nonYoutubeNative, peal: nonYoutubePeal },
    nonYoutubeCount,
    nonYoutubeTotals,
    youtubeByOrigin: { native: youtubeNative, peal: youtubePeal },
    youtubeCount,
    youtubeTotals,
  };
};

const metricValueOfTotals = (totals: OrganicTotals, metric: AnalyticsMetricTab): number => {
  if (metric === "impressions") {
    return totals.impressions;
  }

  if (metric === "engagements") {
    return totals.likes + totals.comments + totals.shares;
  }

  return totals.views;
};

const buildOrganicSeries = (
  byOrigin: OrganicOriginTotals,
  metric: AnalyticsMetricTab,
  range: AnalyticsChartRange,
  isDemoMode: boolean,
): readonly PealAreaChartPoint[] => {
  const labels = buildChartDateLabels(range, isDemoMode);
  const weights = organicTrendWeights.slice(-labels.length);
  const weightSum = weights.reduce((sum, w) => sum + w, 0) || 1;
  const pealTotal = metricValueOfTotals(byOrigin.peal, metric);
  const nativeTotal = metricValueOfTotals(byOrigin.native, metric);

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
  youtubeTotals: OrganicTotals,
) =>
  PealCard(h, {
    action: [PealBadge(h, { label: "YouTube Data API v3", tone: "neutral" })],
    children: [
      h.dl.class("grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4").children(
        [
          { label: "Video views", value: formatCompactCount(youtubeTotals.views) },
          { label: "YouTube likes", value: formatInteger(youtubeTotals.likes) },
          { label: "YouTube comments", value: formatInteger(youtubeTotals.comments) },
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
  readonly totals: OrganicTotals;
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
    color: "#71717a",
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

const renderOrganicMetricRow = <M>(h: Html.H<M>, row: SampleOrganicMetric) =>
  h.div
    .key(`${row.postId}-${row.platform}`)
    .class(
      "flex flex-col gap-2 px-5 py-3.5 text-[13px] transition-colors hover:bg-gray-50/60 dark:hover:bg-obsidian-800/40 md:grid md:grid-cols-12 md:items-center md:gap-4",
    )
    .children(
      h.div
        .class("min-w-0 md:col-span-4")
        .children(
          h.p.class("truncate font-medium text-foreground").children(row.postTitle),
          h.p.class("text-xs tabular-nums text-muted-foreground").children(row.publishedDate),
        ),
      h.div.class("md:col-span-2").children(PealPlatformLabel(h, { platform: row.platform })),
      h.div.class("md:col-span-2").children(
        PealBadge(h, {
          label: row.origin === "peal" ? "Peal" : "Native",
          tone: row.origin === "peal" ? "blue" : "neutral",
        }),
      ),
      h.div
        .class(
          "flex items-center justify-between text-[13px] tabular-nums text-foreground md:col-span-1 md:block md:text-right",
        )
        .children(
          h.span.class("text-muted-foreground md:hidden").children("Impressions"),
          h.span.children(formatInteger(row.impressions)),
        ),
      h.div
        .class(
          "flex items-center justify-between text-[13px] tabular-nums text-foreground md:col-span-1 md:block md:text-right",
        )
        .children(
          h.span.class("text-muted-foreground md:hidden").children("Likes"),
          h.span.children(formatInteger(row.likes)),
        ),
      h.div
        .class(
          "flex items-center justify-between text-[13px] tabular-nums text-foreground md:col-span-1 md:block md:text-right",
        )
        .children(
          h.span.class("text-muted-foreground md:hidden").children("Comments"),
          h.span.children(formatInteger(row.comments)),
        ),
      h.div
        .class(
          "flex items-center justify-between text-[13px] tabular-nums text-foreground md:col-span-1 md:block md:text-right",
        )
        .children(
          h.span.class("text-muted-foreground md:hidden").children("Views"),
          h.span.children(formatInteger(row.views)),
        ),
    );

const renderOrganicMetricRows = <M>(
  h: Html.H<M>,
  metrics: readonly SampleOrganicMetric[],
  originFilter: AnalyticsOriginFilter,
  visibleLimit: number,
) => {
  const visible: SampleOrganicMetric[] = [];
  for (const row of metrics) {
    if (originFilter !== "all" && row.origin !== originFilter) {
      continue;
    }

    visible.push(row);
    if (visible.length >= visibleLimit) {
      break;
    }
  }

  return h.div
    .class("divide-y divide-gray-200 dark:divide-obsidian-800")
    .children(visible.map((row) => renderOrganicMetricRow(h, row)));
};

const formatOrganicTableFooter = (
  shownCount: number,
  filteredCount: number,
  totalCount: number,
): string => {
  if (shownCount < filteredCount) {
    return filteredCount === totalCount
      ? formatViewingCount(shownCount, totalCount, "post")
      : `${formatViewingCount(shownCount, filteredCount, "post")} (${String(totalCount)} total)`;
  }

  return formatViewingCount(filteredCount, totalCount, "post");
};

const renderCsvExportCard = <M>(
  h: Html.H<M>,
  options: Pick<
    AnalyticsViewOptions<M>,
    "csvCopied" | "metrics" | "onCopyCsv" | "onDownloadCsv" | "originFilter"
  >,
) => {
  const csvRows =
    options.originFilter === "all"
      ? options.metrics
      : options.metrics.filter((row) => row.origin === options.originFilter);

  return PealCard(h, {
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
        .children(buildOrganicCsv(csvRows)),
    ],
    title: "CSV export",
  });
};

const renderOrganicTableCard = <M>(
  h: Html.H<M>,
  input: {
    readonly filteredCount: number;
    readonly metrics: readonly SampleOrganicMetric[];
    readonly onShowMore: M | undefined;
    readonly originFilter: AnalyticsOriginFilter;
    readonly visibleRows: number | undefined;
  },
) => {
  const requestedVisibleRows = Math.max(1, Math.floor(input.visibleRows ?? ANALYTICS_PAGE_SIZE));
  const shownCount = Math.min(input.filteredCount, requestedVisibleRows);
  const hasMore = shownCount < input.filteredCount;

  return PealSettingsListCard(h, {
    children: [h.lazy(renderOrganicMetricRows, input.metrics, input.originFilter, shownCount)],
    columns: [
      { className: "md:col-span-4", label: "Post" },
      { className: "md:col-span-2", label: "Platform" },
      { className: "md:col-span-2", label: "Origin" },
      { align: "right", className: "md:col-span-1", label: "Impressions" },
      { align: "right", className: "md:col-span-1", label: "Likes" },
      { align: "right", className: "md:col-span-1", label: "Comments" },
      { align: "right", className: "md:col-span-1", label: "Views" },
    ],
    ...(hasMore && input.onShowMore !== undefined
      ? {
          footerAction: [
            PealButton(h, {
              children: [
                `Show more (showing ${formatInteger(shownCount)} of ${formatInteger(input.filteredCount)})`,
              ],
              onPress: input.onShowMore,
              size: "sm",
              variant: "secondary",
            }),
          ],
        }
      : {}),
    footerText: formatOrganicTableFooter(shownCount, input.filteredCount, input.metrics.length),
    headerClassName: "md:grid-cols-12",
  });
};

/**
 * Calm Day-1 organic analytics with an integrated metric-tabbed SVG area chart,
 * `Peal` + `Native` origin filtering, and 1-click RFC 4180 CSV export (strictly separate from paid spend).
 */
export const AnalyticsView = <M>(h: Html.H<M>, options: AnalyticsViewOptions<M>) => {
  const summary = summarizeOrganicMetrics(options.metrics, options.originFilter);
  const { filteredCount, nonYoutubeCount, youtubeCount, youtubeTotals } = summary;
  const hasMixedYouTube = youtubeCount > 0 && nonYoutubeCount > 0;
  const isYouTubeOnly = youtubeCount > 0 && nonYoutubeCount === 0;
  const chartSourceCount = hasMixedYouTube ? nonYoutubeCount : filteredCount;
  const totals = isYouTubeOnly ? youtubeTotals : summary.nonYoutubeTotals;
  const chartByOrigin = isYouTubeOnly ? summary.youtubeByOrigin : summary.nonYoutubeByOrigin;

  const engagements = totals.likes + totals.comments + totals.shares;
  const engagementRate =
    totals.impressions > 0 ? `${((engagements / totals.impressions) * 100).toFixed(1)}%` : "0%";
  const activeMeta = chartMetaFor(options.activeMetric);
  const isDemoMode = options.isDemoMode === true;

  const metricTabs = buildOrganicMetricTabs({
    activeMetric: options.activeMetric,
    chartSourceCount,
    engagementRate,
    engagements,
    hasMixedYouTube,
    onSelectMetric: options.onSelectMetric,
    totals,
  });

  const chartTitle = resolveOrganicChartTitle(hasMixedYouTube, isDemoMode, activeMeta.title);

  return h.div.class("space-y-5").children(
    h.div.class("flex flex-wrap items-center justify-between gap-3").children(
      PealTabs(h, {
        active: options.originFilter,
        ariaLabel: "Filter organic analytics by origin",
        items: [
          { badge: String(options.metrics.length), id: "all", label: "All" },
          { id: "peal", label: "Peal" },
          { id: "native", label: "Native" },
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
    ),
    !isYouTubeOnly &&
      PealAreaChart(h, {
        activeRange: options.chartRange,
        hidePlot: !isDemoMode,
        hoveredIndex: options.hoveredChartIndex,
        idPrefix: `organic-${options.activeMetric}`,
        onHoverPoint: options.onHoverChartPoint,
        onSelectRange: options.onSelectChartRange,
        points: isDemoMode
          ? buildOrganicSeries(chartByOrigin, options.activeMetric, options.chartRange, true)
          : [],
        primaryColor: activeMeta.color,
        primaryLabel: "Peal",
        secondaryColor: "#a1a1aa",
        secondaryLabel: "Native",
        tabs: metricTabs,
        title: chartTitle,
      }),
    youtubeCount > 0 && renderYouTubeMetricsCard(h, youtubeCount, youtubeTotals),
    options.csvPreviewOpen && renderCsvExportCard(h, options),
    filteredCount === 0 && renderAnalyticsEmptyState(h, options.onOpenConnections),
    filteredCount > 0 &&
      renderOrganicTableCard(h, {
        filteredCount,
        metrics: options.metrics,
        onShowMore: options.onShowMore,
        originFilter: options.originFilter,
        visibleRows: options.visibleRows,
      }),
  );
};
