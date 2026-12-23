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
  PealSettingsListCard,
  PealTabs,
  socialPlatformMeta,
} from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import { buildChartDateLabels } from "../../app/AppHelpers.ts";
import type { SampleOrganicMetric } from "../../state/WorkspaceData.ts";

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
  readonly onSelectChartRange: (range: AnalyticsChartRange) => M;
  readonly onSelectMetric: (metric: AnalyticsMetricTab) => M;
  readonly onSelectOriginFilter: (filter: AnalyticsOriginFilter) => M;
  readonly onToggleCsvPreview: M;
  readonly originFilter: AnalyticsOriginFilter;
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
      h.div
        .class("grid grid-cols-2 gap-3 sm:grid-cols-4")
        .children(
          h.div
            .class("rounded-lg border border-border bg-sidebar/40 px-3 py-2.5")
            .children(
              h.p.class("text-[11px] text-muted-foreground").children("Video views"),
              h.p
                .class("mt-0.5 font-mono text-base font-semibold tabular-nums text-foreground")
                .children(formatCompactCount(youtubeTotals.views)),
            ),
          h.div
            .class("rounded-lg border border-border bg-sidebar/40 px-3 py-2.5")
            .children(
              h.p.class("text-[11px] text-muted-foreground").children("YouTube likes"),
              h.p
                .class("mt-0.5 font-mono text-base font-semibold tabular-nums text-foreground")
                .children(formatInteger(youtubeTotals.likes)),
            ),
          h.div
            .class("rounded-lg border border-border bg-sidebar/40 px-3 py-2.5")
            .children(
              h.p.class("text-[11px] text-muted-foreground").children("YouTube comments"),
              h.p
                .class("mt-0.5 font-mono text-base font-semibold tabular-nums text-foreground")
                .children(formatInteger(youtubeTotals.comments)),
            ),
          h.div
            .class("rounded-lg border border-border bg-sidebar/40 px-3 py-2.5")
            .children(
              h.p.class("text-[11px] text-muted-foreground").children("YouTube videos"),
              h.p
                .class("mt-0.5 font-mono text-base font-semibold tabular-nums text-foreground")
                .children(String(videoCount)),
            ),
        ),
      h.p
        .class("mt-2.5 text-[11px] text-muted-foreground")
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
    color: "#71717a",
    detail: input.hasMixedYouTube ? "Non-YouTube posts" : "Peal + native",
    id: "posts",
    label: "Posts",
    value: String(input.chartSourceCount),
  },
];

/**
 * Calm Day-1 organic analytics with an integrated metric-tabbed SVG area chart,
 * `Peal` + `Native` origin filtering, and 1-click RFC 4180 CSV export (strictly separate from paid spend).
 */
export const AnalyticsView = <M>(h: Html.H<M>, options: AnalyticsViewOptions<M>) => {
  const filtered =
    options.originFilter === "all"
      ? options.metrics
      : options.metrics.filter((row) => row.origin === options.originFilter);

  const youtubeRows = filtered.filter((row) => row.platform === "youtube");
  const nonYoutubeRows = filtered.filter((row) => row.platform !== "youtube");
  const hasMixedYouTube = youtubeRows.length > 0 && nonYoutubeRows.length > 0;
  const isYouTubeOnly = youtubeRows.length > 0 && nonYoutubeRows.length === 0;
  const chartSourceRows = hasMixedYouTube ? nonYoutubeRows : filtered;

  const totals = sumOrganicMetrics(chartSourceRows);
  const youtubeTotals = sumOrganicMetrics(youtubeRows);

  const engagements = totals.likes + totals.comments + totals.shares;
  const engagementRate =
    totals.impressions > 0 ? `${((engagements / totals.impressions) * 100).toFixed(1)}%` : "0%";
  const csvData = options.csvPreviewOpen ? buildOrganicCsv(filtered) : "";
  const activeMeta = chartMetaFor(options.activeMetric);
  const isDemoMode = options.isDemoMode === true;

  const metricTabs = buildOrganicMetricTabs({
    activeMetric: options.activeMetric,
    chartSourceCount: chartSourceRows.length,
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
          ? buildOrganicSeries(chartSourceRows, options.activeMetric, options.chartRange, true)
          : [],
        primaryColor: activeMeta.color,
        primaryLabel: "Peal",
        secondaryColor: "#a1a1aa",
        secondaryLabel: "Native",
        tabs: metricTabs,
        title: chartTitle,
      }),
    youtubeRows.length > 0 && renderYouTubeMetricsCard(h, youtubeRows.length, youtubeTotals),
    options.csvPreviewOpen &&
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
            .children(csvData),
        ],
        title: "CSV export",
      }),
    filtered.length === 0 &&
      PealEmptyState(h, {
        description: "Add a connection to sync organic metrics.",
        title: "No analytics yet",
        variant: "analytics",
      }),
    filtered.length > 0 &&
      PealSettingsListCard(h, {
        children: filtered.map((row) =>
          h.div
            .key(`${row.postId}-${row.platform}`)
            .class(
              "flex flex-col gap-2 px-5 py-3.5 text-[13px] transition-colors hover:bg-sidebar/50 md:grid md:grid-cols-12 md:items-center md:gap-4",
            )
            .children(
              h.div
                .class("min-w-0 md:col-span-4")
                .children(
                  h.p.class("truncate font-medium text-foreground").children(row.postTitle),
                  h.p
                    .class("text-xs tabular-nums text-muted-foreground")
                    .children(row.publishedDate),
                ),
              h.div
                .class("md:col-span-2")
                .children(
                  h.span
                    .class(
                      `inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium ${socialPlatformMeta[row.platform].badgeClass}`,
                    )
                    .children(
                      h.span
                        .attr("aria-hidden", "true")
                        .class(
                          `h-1.5 w-1.5 rounded-full ${socialPlatformMeta[row.platform].dotClass}`,
                        ),
                      socialPlatformMeta[row.platform].label,
                    ),
                ),
              h.div.class("md:col-span-2").children(
                PealBadge(h, {
                  label: row.origin === "peal" ? "Peal" : "Native",
                  tone: row.origin === "peal" ? "blue" : "neutral",
                }),
              ),
              h.div
                .class(
                  "flex items-center justify-between font-mono text-xs tabular-nums text-foreground md:col-span-1 md:block md:text-right",
                )
                .children(
                  h.span.class("font-sans text-muted-foreground md:hidden").children("Impressions"),
                  h.span.children(formatInteger(row.impressions)),
                ),
              h.div
                .class(
                  "flex items-center justify-between font-mono text-xs tabular-nums text-foreground md:col-span-1 md:block md:text-right",
                )
                .children(
                  h.span.class("font-sans text-muted-foreground md:hidden").children("Likes"),
                  h.span.children(formatInteger(row.likes)),
                ),
              h.div
                .class(
                  "flex items-center justify-between font-mono text-xs tabular-nums text-foreground md:col-span-1 md:block md:text-right",
                )
                .children(
                  h.span.class("font-sans text-muted-foreground md:hidden").children("Comments"),
                  h.span.children(formatInteger(row.comments)),
                ),
              h.div
                .class(
                  "flex items-center justify-between font-mono text-xs tabular-nums text-foreground md:col-span-1 md:block md:text-right",
                )
                .children(
                  h.span.class("font-sans text-muted-foreground md:hidden").children("Views"),
                  h.span.children(formatInteger(row.views)),
                ),
            ),
        ),
        columns: [
          { className: "md:col-span-4", label: "Post" },
          { className: "md:col-span-2", label: "Platform" },
          { className: "md:col-span-2", label: "Origin" },
          { align: "right", className: "md:col-span-1", label: "Impressions" },
          { align: "right", className: "md:col-span-1", label: "Likes" },
          { align: "right", className: "md:col-span-1", label: "Comments" },
          { align: "right", className: "md:col-span-1", label: "Views" },
        ],
        footerText: formatViewingCount(filtered.length, options.metrics.length, "post"),
        headerClassName: "md:grid-cols-12",
      }),
  );
};
