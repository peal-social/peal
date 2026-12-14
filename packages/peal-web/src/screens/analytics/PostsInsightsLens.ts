import type { Html } from "effect/ui/html";
import type { PostRow } from "peal-domain-publishing/Post/PostIndex";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { t } from "#lib/i18n";
import { InsightsStackedChart } from "#ui/chart";
import { buildPublishingPostsLensPivot, type InsightsPivotResult } from "./engine.ts";
import { InsightsPivotTable } from "./InsightsPivotTable.ts";
import { InsightsSelect } from "./InsightsRail.ts";

export type PostsLensSlice = "status" | "platform" | "account";
export type PostsLensSegment = "none" | "platform" | "status";

export const effectivePostsLensSegment = (
  slice: PostsLensSlice,
  segment: PostsLensSegment,
): PostsLensSegment => (segment === slice ? "none" : segment);

export const buildPostsInsightsLensPivot = (
  posts: ReadonlyArray<PostRow>,
  roster: Readonly<Record<string, RosterEntry>>,
  slice: PostsLensSlice,
  segment: PostsLensSegment,
): InsightsPivotResult =>
  buildPublishingPostsLensPivot(posts, roster, slice, effectivePostsLensSegment(slice, segment));

export interface PostsInsightsLensOptions<Msg> {
  readonly pivot: InsightsPivotResult;
  readonly slice: PostsLensSlice;
  readonly segment: PostsLensSegment;
  readonly hoveredSlice: string | null;
  readonly hoveredSegment: string | null;
  readonly onChangeSlice: (slice: PostsLensSlice) => Msg;
  readonly onChangeSegment: (segment: PostsLensSegment) => Msg;
  readonly onHover: (sliceKey: string | null, segmentKey: string | null) => Msg;
  readonly onExpandToAnalytics: Msg;
}

/**
 * Compact Insights lens body rendered inside the shared `SplitInspector` shell
 * on `PostsScreen` (`⌘⇧I`): scopes a synced chart + pivot table to the
 * currently filtered posts queue without duplicating right-panel chrome.
 */
export const PostsInsightsLens = <Msg>(h: Html.H<Msg>, options: PostsInsightsLensOptions<Msg>) => {
  const effectiveSegment = effectivePostsLensSegment(options.slice, options.segment);
  const { pivot } = options;

  const sliceItems: ReadonlyArray<{ readonly id: PostsLensSlice; readonly label: string }> = [
    { id: "status", label: t("analytics.slice.status") },
    { id: "platform", label: t("analytics.slice.platform") },
    { id: "account", label: t("analytics.slice.account") },
  ];
  const segmentItems: ReadonlyArray<{ readonly id: PostsLensSegment; readonly label: string }> = [
    { id: "none", label: t("analytics.segment.none") },
    ...(options.slice === "platform"
      ? []
      : [{ id: "platform" as const, label: t("analytics.segment.platform") }]),
    ...(options.slice === "status"
      ? []
      : [{ id: "status" as const, label: t("analytics.segment.status") }]),
  ];

  return h.div
    .attrs({ "data-posts-insights-lens": "true" })
    .class("flex flex-col")
    .children(
      // Compact 2-column Slice / Segment selector strip
      h.div.class("grid grid-cols-2 gap-2 px-3.5 pt-3 pb-2.5").children(
        h.div.class("flex flex-col gap-1").children(
          h.span.class("text-[11px] text-ink-tertiary").children(t("analytics.rail.slice")),
          InsightsSelect(h, {
            key: `posts-lens-slice-${options.slice}`,
            props: {
              label: t("analytics.rail.slice"),
              value: options.slice,
              items: [...sliceItems],
              align: "start",
              triggerClass: "h-7 w-full min-w-0",
            },
            onEmit: {
              Changed: ({ value }) =>
                value === "status" || value === "platform" || value === "account"
                  ? options.onChangeSlice(value)
                  : undefined,
            },
          }),
        ),
        h.div.class("flex flex-col gap-1").children(
          h.span.class("text-[11px] text-ink-tertiary").children(t("analytics.rail.segment")),
          InsightsSelect(h, {
            key: `posts-lens-segment-${options.slice}-${effectiveSegment}`,
            props: {
              label: t("analytics.rail.segment"),
              value: effectiveSegment,
              items: [...segmentItems],
              align: "end",
              triggerClass: "h-7 w-full min-w-0",
            },
            onEmit: {
              Changed: ({ value }) =>
                value === "none" || value === "platform" || value === "status"
                  ? options.onChangeSegment(value)
                  : undefined,
            },
          }),
        ),
      ),
      // Compact synced stacked bar chart
      h.div.class("px-2.5 pb-2.5").children(
        InsightsStackedChart(h, {
          slices: pivot.chartSlices,
          chartMode: "bars",
          ariaLabel: `${pivot.measureLabel} by ${pivot.sliceLabel}`,
          emptyLabel: t("analytics.filteredEmptyTitle"),
          height: 192,
          compact: true,
          hoveredSlice: options.hoveredSlice,
          hoveredSegment: options.hoveredSegment,
          selectedSlice: null,
          selectedSegment: null,
          onHover: options.onHover,
          onSelect: () => options.onExpandToAnalytics,
        }),
      ),
      // Compact synced pivot table
      InsightsPivotTable(h, {
        pivot,
        sortBy: "total",
        sortDir: "desc",
        hoveredSlice: options.hoveredSlice,
        hoveredSegment: options.hoveredSegment,
        selectedSlice: null,
        selectedSegment: null,
        compact: true,
        onSort: () => options.onHover(null, null),
        onHover: options.onHover,
        onSelect: () => options.onExpandToAnalytics,
        onClearSelection: options.onHover(null, null),
      }),
    );
};
