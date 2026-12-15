import type { PealAreaChartPoint } from "@peal/ui/app";
import {
  formatCompactCount,
  PealAreaChart,
  PealBadge,
  PealButton,
  PealCard,
  PealEmptyState,
  PealStatCard,
  PealTabs,
  socialPlatformMeta,
} from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import type { SampleOrganicMetric } from "../../state/WorkspaceData.ts";

export type AnalyticsOriginFilter = "all" | "peal" | "native";
export type AnalyticsChartRange = "7d" | "14d" | "30d";

export interface AnalyticsViewOptions<M> {
  readonly chartRange: AnalyticsChartRange;
  readonly csvPreviewOpen: boolean;
  readonly hoveredChartIndex: number | null;
  readonly metrics: readonly SampleOrganicMetric[];
  readonly onHoverChartPoint: (index: number | null) => M;
  readonly onSelectChartRange: (range: AnalyticsChartRange) => M;
  readonly onSelectOriginFilter: (filter: AnalyticsOriginFilter) => M;
  readonly onToggleCsvPreview: M;
  readonly originFilter: AnalyticsOriginFilter;
}

const escapeCsvField = (value: string): string => {
  if (value.includes(",") || value.includes('"') || value.includes("\n")) {
    return `"${value.replaceAll('"', '""')}"`;
  }

  return value;
};

export const buildOrganicCsv = (rows: readonly SampleOrganicMetric[]): string => {
  const header =
    "post_id,title,platform,origin,published_date,impressions,likes,comments,shares,clicks";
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
      String(row.clicks),
    ]
      .map(escapeCsvField)
      .join(","),
  );

  return [header, ...lines].join("\n");
};

const organicTrend30d: readonly PealAreaChartPoint[] = [
  { label: "Nov 18", primary: 4200, secondary: 2100 },
  { label: "Nov 21", primary: 5100, secondary: 2600 },
  { label: "Nov 24", primary: 4850, secondary: 3100 },
  { label: "Nov 27", primary: 6900, secondary: 2800 },
  { label: "Nov 30", primary: 7400, secondary: 3400 },
  { label: "Dec 02", primary: 6200, secondary: 4100 },
  { label: "Dec 04", primary: 8100, secondary: 3900 },
  { label: "Dec 06", primary: 9400, secondary: 4400 },
  { label: "Dec 08", primary: 8800, secondary: 5200 },
  { label: "Dec 10", primary: 11_200, secondary: 5800 },
  { label: "Dec 12", primary: 12_900, secondary: 6400 },
  { label: "Dec 14", primary: 14_600, secondary: 7100 },
];

const sliceTrend = (range: AnalyticsChartRange): readonly PealAreaChartPoint[] => {
  if (range === "7d") {
    return organicTrend30d.slice(-6);
  }

  if (range === "14d") {
    return organicTrend30d.slice(-9);
  }

  return organicTrend30d;
};

/**
 * Calm shadcn-style Day-1 organic analytics with KPI cards, interactive SVG area chart,
 * `Peal` + `Native` origin filtering, and 1-click RFC 4180 CSV export (strictly separate from paid spend).
 */
export const AnalyticsView = <M>(h: Html.H<M>, options: AnalyticsViewOptions<M>) => {
  const filtered =
    options.originFilter === "all"
      ? options.metrics
      : options.metrics.filter((row) => row.origin === options.originFilter);

  const totals = filtered.reduce(
    (acc, row) => ({
      clicks: acc.clicks + row.clicks,
      comments: acc.comments + row.comments,
      impressions: acc.impressions + row.impressions,
      likes: acc.likes + row.likes,
      shares: acc.shares + row.shares,
    }),
    { clicks: 0, comments: 0, impressions: 0, likes: 0, shares: 0 },
  );

  const engagements = totals.likes + totals.comments + totals.shares;
  const engagementRate =
    totals.impressions > 0 ? `${((engagements / totals.impressions) * 100).toFixed(1)}%` : "0%";
  const csvData = buildOrganicCsv(filtered);

  return h.div.class("space-y-6").children(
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
    h.div.class("grid grid-cols-2 gap-3 lg:grid-cols-4").children(
      PealStatCard(h, {
        delta: "+18.4%",
        footnote: "Organic only",
        key: "org-impressions",
        label: "Impressions",
        value: formatCompactCount(totals.impressions),
      }),
      PealStatCard(h, {
        delta: engagementRate,
        footnote: `${String(totals.likes)} likes · ${String(totals.comments)} comments`,
        key: "org-engagement",
        label: "Engagements",
        value: formatCompactCount(engagements),
      }),
      PealStatCard(h, {
        delta: `${String(totals.shares)} shares`,
        footnote: "Outbound clicks",
        key: "org-clicks",
        label: "Clicks",
        value: formatCompactCount(totals.clicks),
      }),
      PealStatCard(h, {
        footnote: "Peal + native",
        key: "org-posts",
        label: "Posts",
        value: String(filtered.length),
      }),
    ),
    PealAreaChart(h, {
      activeRange: options.chartRange,
      description: "Peal vs native posts",
      hoveredIndex: options.hoveredChartIndex,
      idPrefix: "organic-reach",
      onHoverPoint: options.onHoverChartPoint,
      onSelectRange: options.onSelectChartRange,
      points: sliceTrend(options.chartRange),
      primaryColor: "#415eee",
      primaryLabel: "Peal",
      secondaryColor: "#9278f5",
      secondaryLabel: "Native",
      title: "Organic impressions",
    }),
    options.csvPreviewOpen &&
      PealCard(h, {
        action: [
          h.a
            .attrs({
              download: "peal-organic-analytics.csv",
              href: `data:text/csv;charset=utf-8,${encodeURIComponent(csvData)}`,
            })
            .class(
              "inline-flex h-7.5 items-center rounded-md border border-zinc-900 bg-zinc-900 px-2.5 text-xs font-medium text-white hover:bg-zinc-800",
            )
            .children("Download .csv"),
        ],
        children: [
          h.pre
            .class("overflow-x-auto rounded-lg bg-zinc-950 p-3 font-mono text-xs text-zinc-100")
            .children(csvData),
        ],
        title: "CSV export",
      }),
    filtered.length === 0 &&
      PealEmptyState(h, {
        description: "Add a connection to sync organic metrics.",
        title: "No analytics yet",
      }),
    filtered.length > 0 &&
      PealCard(h, {
        children: [
          h.div.class("overflow-x-auto").children(
            h.table.class("w-full border-collapse text-left text-[13px]").children(
              h.thead
                .class(
                  "border-b border-zinc-100 text-xs text-zinc-500 dark:border-zinc-800/80 dark:text-zinc-400",
                )
                .children(
                  h.tr(
                    h.th.class("pb-2.5 pr-4 font-medium").children("Post"),
                    h.th.class("pb-2.5 pr-4 font-medium").children("Network"),
                    h.th.class("pb-2.5 pr-4 font-medium").children("Origin"),
                    h.th.class("pb-2.5 pr-4 text-right font-medium").children("Impressions"),
                    h.th.class("pb-2.5 pr-4 text-right font-medium").children("Likes"),
                    h.th.class("pb-2.5 pr-4 text-right font-medium").children("Comments"),
                    h.th.class("pb-2.5 text-right font-medium").children("Clicks"),
                  ),
                ),
              h.tbody.class("divide-y divide-zinc-100 dark:divide-zinc-800/80").children(
                filtered.map((row) =>
                  h.tr.key(`${row.postId}-${row.platform}`).children(
                    h.td
                      .class("py-3 pr-4")
                      .children(
                        h.p
                          .class("font-medium text-zinc-950 dark:text-zinc-50")
                          .children(row.postTitle),
                        h.p
                          .class("text-xs text-zinc-500 dark:text-zinc-400 tabular-nums")
                          .children(row.publishedDate),
                      ),
                    h.td
                      .class("py-3 pr-4")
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
                    h.td.class("py-3 pr-4").children(
                      PealBadge(h, {
                        label: row.origin === "peal" ? "Peal" : "Native",
                        tone: row.origin === "peal" ? "blue" : "neutral",
                      }),
                    ),
                    h.td
                      .class(
                        "py-3 pr-4 text-right font-mono text-xs text-zinc-700 dark:text-zinc-300 tabular-nums",
                      )
                      .children(String(row.impressions)),
                    h.td
                      .class(
                        "py-3 pr-4 text-right font-mono text-xs text-zinc-700 dark:text-zinc-300 tabular-nums",
                      )
                      .children(String(row.likes)),
                    h.td
                      .class(
                        "py-3 pr-4 text-right font-mono text-xs text-zinc-700 dark:text-zinc-300 tabular-nums",
                      )
                      .children(String(row.comments)),
                    h.td
                      .class(
                        "py-3 text-right font-mono text-xs text-zinc-700 dark:text-zinc-300 tabular-nums",
                      )
                      .children(String(row.clicks)),
                  ),
                ),
              ),
            ),
          ),
        ],
        title: "Posts",
      }),
  );
};
