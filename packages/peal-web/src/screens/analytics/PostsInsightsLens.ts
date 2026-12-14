import type { Html } from "effect/ui/html";
import { Maximize2, X } from "lucide";
import type { PostRow } from "peal-domain-publishing/Post/PostIndex";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { Button } from "#ui/button";
import { InsightsStackedChart } from "#ui/chart";
import { buildPublishingPostsLensPivot } from "./engine.ts";
import { InsightsPivotTable } from "./InsightsPivotTable.ts";
import { InsightsSelect } from "./InsightsRail.ts";

export type PostsLensSlice = "status" | "platform" | "account";
export type PostsLensSegment = "none" | "platform" | "status";

export interface PostsInsightsLensOptions<Msg> {
  readonly posts: ReadonlyArray<PostRow>;
  readonly roster: Readonly<Record<string, RosterEntry>>;
  readonly slice: PostsLensSlice;
  readonly segment: PostsLensSegment;
  readonly hoveredSlice: string | null;
  readonly hoveredSegment: string | null;
  readonly onChangeSlice: (slice: PostsLensSlice) => Msg;
  readonly onChangeSegment: (segment: PostsLensSegment) => Msg;
  readonly onHover: (sliceKey: string | null, segmentKey: string | null) => Msg;
  readonly onExpandToAnalytics: Msg;
  readonly onClose: Msg;
}

/**
 * Pervasive right-hand Insights lens (`⌘⇧I`) attached directly to `PostsScreen`:
 * scopes a synced chart + pivot table to the currently filtered posts queue,
 * with one-click expansion to the full Analytics workbench.
 */
export const PostsInsightsLens = <Msg>(h: Html.H<Msg>, options: PostsInsightsLensOptions<Msg>) => {
  const effectiveSegment: PostsLensSegment =
    options.segment === options.slice ? "none" : options.segment;
  const pivot = buildPublishingPostsLensPivot(
    options.posts,
    options.roster,
    options.slice,
    effectiveSegment,
  );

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

  return h.aside
    .attrs({
      "aria-label": t("analytics.insights"),
      "data-posts-insights-lens": "true",
    })
    .class(
      "flex h-full w-full shrink-0 flex-col border-l-[0.5px] border-hairline bg-canvas " +
        "tablet:w-[360px]",
    )
    .children(
      // Header bar: count + expand + close
      h.div.class("flex items-center justify-between gap-2 px-4 pt-3 pb-2").children(
        h.div
          .class("flex items-baseline gap-1.5")
          .children(
            h.span
              .class("text-base font-medium text-ink-primary tabular-nums")
              .children(pivot.heroFormatted),
            h.span.class("text-xs text-ink-tertiary").children(pivot.unitLabel),
          ),
        h.div.class("flex items-center gap-0.5").children(
          Button(h, {
            variant: "ghost",
            size: "icon-xs",
            onPress: options.onExpandToAnalytics,
          })
            .attr("aria-label", t("analytics.lens.expand"))
            .children(icon(h, Maximize2, { class: "size-3.5" })),
          Button(h, {
            variant: "ghost",
            size: "icon-xs",
            onPress: options.onClose,
          })
            .attr("aria-label", t("analytics.lens.close"))
            .children(icon(h, X, { class: "size-3.5" })),
        ),
      ),
      // Compact 2-column Slice / Segment selector strip
      h.div.class("grid grid-cols-2 gap-2 px-4 pb-3").children(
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
      h.div.class("px-3 pb-3").children(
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
