import {
  PealBadge,
  PealButton,
  PealCallout,
  PealCard,
  PealEmptyState,
  PealTabs,
  socialPlatformMeta,
} from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import type { SampleOrganicMetric } from "../../state/WorkspaceData.ts";

export type AnalyticsOriginFilter = "all" | "peal" | "native";

export interface AnalyticsViewOptions<M> {
  readonly csvPreviewOpen: boolean;
  readonly metrics: readonly SampleOrganicMetric[];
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

/**
 * Day-1 organic analytics showing both `Peal`-published and `Native` posts with 1-click CSV export,
 * kept strictly separate from paid Meta/Google Ads performance.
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

  const csvData = buildOrganicCsv(filtered);

  return h.div.class("space-y-4").children(
    PealCallout(h, {
      body: "Includes Day-1 native posts published directly inside each network alongside posts scheduled through Peal. Paid ad spend and conversions live strictly in the Ads tab and are never summed here.",
      title: "Organic analytics only (Peal + Native badges)",
      tone: "info",
    }),
    h.div.class("flex flex-wrap items-center justify-between gap-3").children(
      PealTabs(h, {
        active: options.originFilter,
        ariaLabel: "Filter organic analytics by origin",
        items: [
          { badge: String(options.metrics.length), id: "all", label: "All organic" },
          { id: "peal", label: "Published via Peal" },
          { id: "native", label: "Posted natively (Day-1 sync)" },
        ],
        onSelect: options.onSelectOriginFilter,
      }),
      PealButton(h, {
        children: [options.csvPreviewOpen ? "Hide CSV export" : "Export organic CSV"],
        onPress: options.onToggleCsvPreview,
        size: "sm",
        variant: "secondary",
      }),
    ),
    h.div.class("grid grid-cols-2 gap-3 sm:grid-cols-5").children(
      [
        { label: "Organic impressions", value: String(totals.impressions) },
        { label: "Likes", value: String(totals.likes) },
        { label: "Comments", value: String(totals.comments) },
        { label: "Shares", value: String(totals.shares) },
        { label: "Clicks", value: String(totals.clicks) },
      ].map((kpi) =>
        h.div
          .key(kpi.label)
          .class("rounded-xl border border-neutral-200 bg-white p-3.5 shadow-2xs")
          .children(
            h.p.class("text-xs text-neutral-500").children(kpi.label),
            h.p.class("mt-1 font-mono text-lg font-semibold text-neutral-950").children(kpi.value),
          ),
      ),
    ),
    options.csvPreviewOpen &&
      PealCard(h, {
        action: [
          h.a
            .attrs({
              download: "peal-organic-analytics.csv",
              href: `data:text/csv;charset=utf-8,${encodeURIComponent(csvData)}`,
            })
            .class(
              "inline-flex h-8 items-center rounded-md border border-[#2840bd] bg-[#415eee] px-2.5 text-xs font-medium text-white hover:bg-[#2840bd]",
            )
            .children("Download .csv"),
        ],
        children: [
          h.pre
            .class(
              "overflow-x-auto rounded-lg bg-neutral-950 p-3 font-mono text-xs text-neutral-100",
            )
            .children(csvData),
        ],
        description: "RFC 4180 CSV export of currently filtered organic metrics",
        title: "Organic analytics CSV",
      }),
    filtered.length === 0 &&
      PealEmptyState(h, {
        description:
          "Connect social channels to start syncing Day-1 native and Peal-published metrics.",
        title: "No organic posts recorded yet",
      }),
    filtered.length > 0 &&
      PealCard(h, {
        children: [
          h.div.class("overflow-x-auto").children(
            h.table.class("w-full border-collapse text-left text-xs").children(
              h.thead
                .class("border-b border-neutral-200 text-neutral-500")
                .children(
                  h.tr(
                    h.th.class("pb-2 pr-4 font-medium").children("Post"),
                    h.th.class("pb-2 pr-4 font-medium").children("Network"),
                    h.th.class("pb-2 pr-4 font-medium").children("Origin"),
                    h.th.class("pb-2 pr-4 font-medium text-right").children("Impressions"),
                    h.th.class("pb-2 pr-4 font-medium text-right").children("Likes"),
                    h.th.class("pb-2 pr-4 font-medium text-right").children("Comments"),
                    h.th.class("pb-2 font-medium text-right").children("Clicks"),
                  ),
                ),
              h.tbody.class("divide-y divide-neutral-100").children(
                filtered.map((row) =>
                  h.tr.key(`${row.postId}-${row.platform}`).children(
                    h.td
                      .class("py-3 pr-4")
                      .children(
                        h.p.class("font-medium text-neutral-950").children(row.postTitle),
                        h.p.class("text-[11px] text-neutral-500").children(row.publishedDate),
                      ),
                    h.td
                      .class("py-3 pr-4")
                      .children(
                        h.span
                          .class(
                            `inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${socialPlatformMeta[row.platform].badgeClass}`,
                          )
                          .children(socialPlatformMeta[row.platform].label),
                      ),
                    h.td.class("py-3 pr-4").children(
                      PealBadge(h, {
                        label: row.origin === "peal" ? "Peal" : "Native",
                        tone: row.origin === "peal" ? "blue" : "lavender",
                      }),
                    ),
                    h.td
                      .class("py-3 pr-4 text-right font-mono text-neutral-800")
                      .children(String(row.impressions)),
                    h.td
                      .class("py-3 pr-4 text-right font-mono text-neutral-800")
                      .children(String(row.likes)),
                    h.td
                      .class("py-3 pr-4 text-right font-mono text-neutral-800")
                      .children(String(row.comments)),
                    h.td
                      .class("py-3 text-right font-mono text-neutral-800")
                      .children(String(row.clicks)),
                  ),
                ),
              ),
            ),
          ),
        ],
        title: "Organic post breakdown",
      }),
  );
};
