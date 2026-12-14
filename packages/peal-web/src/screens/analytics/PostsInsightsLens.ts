import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import type { PostRow } from "peal-domain-publishing/Post/PostIndex";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { t } from "#lib/i18n";
import { InsightsStackedChart } from "#ui/chart";
import {
  buildPublishingPostsLensPivot,
  InsightsSortDirSchema,
  type InsightsPivotResult,
  type InsightsSortDir,
} from "./engine.ts";
import { InsightsPivotTable } from "./InsightsPivotTable.ts";
import { InsightsSelect } from "./InsightsRail.ts";

export const PostsLensSliceSchema = Schema.Literals(["status", "platform", "account"]);
export type PostsLensSlice = typeof PostsLensSliceSchema.Type;

export const PostsLensSegmentSchema = Schema.Literals(["none", "platform", "status"]);
export type PostsLensSegment = typeof PostsLensSegmentSchema.Type;

const effectivePostsLensSegment = (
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

const LensSegmentSchema = Schema.Struct({
  key: Schema.String,
  label: Schema.String,
  color: Schema.String,
  value: Schema.Finite,
  formatted: Schema.String,
  sharePct: Schema.NullOr(Schema.Finite),
});

const LensSliceItemSchema = Schema.Struct({
  key: Schema.String,
  label: Schema.String,
  color: Schema.String,
  total: Schema.NullOr(Schema.Finite),
  formattedTotal: Schema.String,
  segments: Schema.Array(LensSegmentSchema),
});

const LensPivotCellSchema = Schema.Struct({
  value: Schema.NullOr(Schema.Finite),
  formatted: Schema.String,
  sharePct: Schema.NullOr(Schema.Finite),
});

const LensPivotColSchema = Schema.Struct({
  key: Schema.String,
  label: Schema.String,
  color: Schema.String,
  total: Schema.NullOr(Schema.Finite),
  formattedTotal: Schema.String,
});

const LensPivotRowSchema = Schema.Struct({
  key: Schema.String,
  label: Schema.String,
  color: Schema.String,
  total: Schema.NullOr(Schema.Finite),
  formattedTotal: Schema.String,
  cells: Schema.Record(Schema.String, LensPivotCellSchema),
});

export const PostsLensPivotSchema = Schema.Struct({
  measureLabel: Schema.String,
  sliceLabel: Schema.String,
  acrossAllLabel: Schema.String,
  unitLabel: Schema.String,
  heroTotal: Schema.NullOr(Schema.Finite),
  heroFormatted: Schema.String,
  columns: Schema.Array(LensPivotColSchema),
  rows: Schema.Array(LensPivotRowSchema),
  chartSlices: Schema.Array(LensSliceItemSchema),
});

export type PostsLensPivot = typeof PostsLensPivotSchema.Type;

export const toPostsLensPivot = (pivot: InsightsPivotResult): PostsLensPivot => ({
  measureLabel: pivot.measureLabel,
  sliceLabel: pivot.sliceLabel,
  acrossAllLabel: pivot.acrossAllLabel,
  unitLabel: pivot.unitLabel,
  heroTotal: pivot.heroTotal,
  heroFormatted: pivot.heroFormatted,
  columns: [...pivot.columns],
  rows: pivot.rows.map((row) => ({
    key: row.key,
    label: row.label,
    color: row.color,
    total: row.total,
    formattedTotal: row.formattedTotal,
    cells: { ...row.cells },
  })),
  chartSlices: pivot.chartSlices.map((slice) => ({
    key: slice.key,
    label: slice.label,
    color: slice.color,
    total: slice.total,
    formattedTotal: slice.formattedTotal,
    segments: [...slice.segments],
  })),
});

const sortLensRows = (
  rows: PostsLensPivot["rows"],
  sortBy: string,
  sortDir: InsightsSortDir,
): PostsLensPivot["rows"] => {
  const dir = sortDir === "asc" ? 1 : -1;
  return [...rows].toSorted((a, b) => {
    if (sortBy === "slice") {
      return a.label.localeCompare(b.label) * dir;
    }
    const av = sortBy === "total" ? (a.total ?? -Infinity) : (a.cells[sortBy]?.value ?? -Infinity);
    const bv = sortBy === "total" ? (b.total ?? -Infinity) : (b.cells[sortBy]?.value ?? -Infinity);
    if (av !== bv) {
      return (av - bv) * dir;
    }
    return a.label.localeCompare(b.label);
  });
};

const PostsInsightsLensProps = Schema.Struct({
  pivot: PostsLensPivotSchema,
  slice: PostsLensSliceSchema,
  segment: PostsLensSegmentSchema,
});

const PostsInsightsLensModel = Schema.Struct({
  hoveredSlice: Schema.NullOr(Schema.String),
  hoveredSegment: Schema.NullOr(Schema.String),
  sortBy: Schema.String,
  sortDir: InsightsSortDirSchema,
});

const PostsInsightsLensMsg = UiSchema.TaggedEnum({
  ChangedSlice: { slice: PostsLensSliceSchema },
  ChangedSegment: { segment: PostsLensSegmentSchema },
  Hovered: {
    sliceKey: Schema.NullOr(Schema.String),
    segmentKey: Schema.NullOr(Schema.String),
  },
  Sorted: { column: Schema.String },
  ExpandedToAnalytics: {},
});

const PostsInsightsLensEvents = UiSchema.TaggedEnum({
  ChangedSlice: { slice: PostsLensSliceSchema },
  ChangedSegment: { segment: PostsLensSegmentSchema },
  ExpandedToAnalytics: {},
});

/**
 * Self-contained Insights lens body rendered inside the shared `SplitInspector`
 * shell on `PostsScreen` (`⌘⇧I`): owns hover focus and pivot column sort state
 * locally so pointer motion over bars or table cells never re-renders the main
 * Posts list or collection header.
 */
export const PostsInsightsLens = Html.component({
  name: "PostsInsightsLens",
  restore: false,
  props: PostsInsightsLensProps,
  model: PostsInsightsLensModel,
  message: PostsInsightsLensMsg,
  events: PostsInsightsLensEvents,
}).make({
  init: () => ({
    hoveredSlice: null,
    hoveredSegment: null,
    sortBy: "total",
    sortDir: "desc" as const,
  }),
  update: {
    ChangedSlice: ($, { slice }) =>
      $.evolve({
        hoveredSlice: null,
        hoveredSegment: null,
        sortBy: "total",
        sortDir: "desc" as const,
      }).emit(PostsInsightsLensEvents.ChangedSlice({ slice })),

    ChangedSegment: ($, { segment }) =>
      $.evolve({
        hoveredSlice: null,
        hoveredSegment: null,
        sortBy: "total",
        sortDir: "desc" as const,
      }).emit(PostsInsightsLensEvents.ChangedSegment({ segment })),

    Hovered: ($, { sliceKey, segmentKey }) =>
      $.model.hoveredSlice === sliceKey && $.model.hoveredSegment === segmentKey
        ? $.model
        : $.evolve({ hoveredSlice: sliceKey, hoveredSegment: segmentKey }),

    Sorted: ($, { column }) => {
      const nextDir: InsightsSortDir =
        $.model.sortBy === column && $.model.sortDir === "desc" ? "asc" : "desc";
      return $.evolve({
        sortBy: column,
        sortDir: nextDir,
      });
    },

    ExpandedToAnalytics: ($) => $.emit(PostsInsightsLensEvents.ExpandedToAnalytics()),
  },
  view: (h, model) => {
    const { slice, segment, pivot } = h.props;
    const effectiveSegment = effectivePostsLensSegment(slice, segment);
    const sortedRows = sortLensRows(pivot.rows, model.sortBy, model.sortDir);
    const fullPivot: InsightsPivotResult = {
      measure: "post-count",
      measureLabel: pivot.measureLabel,
      sliceLabel: pivot.sliceLabel,
      acrossAllLabel: pivot.acrossAllLabel,
      unitLabel: pivot.unitLabel,
      heroTotal: pivot.heroTotal,
      heroFormatted: pivot.heroFormatted,
      isPercent: false,
      chartMode: "bars",
      columns: pivot.columns,
      rows: sortedRows.map((row) => ({ ...row, recordIds: [] })),
      chartSlices: pivot.chartSlices,
      lineSeries: [],
      recordLookup: {},
    };

    const sliceItems: ReadonlyArray<{ readonly id: PostsLensSlice; readonly label: string }> = [
      { id: "status", label: t("analytics.slice.status") },
      { id: "platform", label: t("analytics.slice.platform") },
      { id: "account", label: t("analytics.slice.account") },
    ];
    const segmentItems: ReadonlyArray<{ readonly id: PostsLensSegment; readonly label: string }> = [
      { id: "none", label: t("analytics.segment.none") },
      ...(slice === "platform"
        ? []
        : [{ id: "platform" as const, label: t("analytics.segment.platform") }]),
      ...(slice === "status"
        ? []
        : [{ id: "status" as const, label: t("analytics.segment.status") }]),
    ];

    return h.div
      .attrs({ "data-posts-insights-lens": "true" })
      .class("@container flex flex-col")
      .children(
        // Adaptive Slice / Segment controls: horizontal label+select rows when narrow, 2-col grid at >= 380px
        h.div.class("grid grid-cols-1 gap-2 px-4 pt-2 pb-2.5 @[380px]:grid-cols-2").children(
          h.div
            .class(
              "flex items-center justify-between gap-3 @[380px]:flex-col @[380px]:items-stretch @[380px]:gap-1",
            )
            .children(
              h.span
                .class(
                  "shrink-0 text-xs text-ink-secondary @[380px]:text-[11px] @[380px]:text-ink-tertiary",
                )
                .children(t("analytics.rail.slice")),
              InsightsSelect(h, {
                key: `posts-lens-slice-${slice}`,
                props: {
                  label: t("analytics.rail.slice"),
                  value: slice,
                  items: [...sliceItems],
                  align: "start",
                  triggerClass: "h-[30px] w-[176px] min-w-0 @[380px]:w-full",
                },
                onEmit: {
                  Changed: ({ value }) =>
                    value === "status" || value === "platform" || value === "account"
                      ? PostsInsightsLensMsg.ChangedSlice({ slice: value })
                      : undefined,
                },
              }),
            ),
          h.div
            .class(
              "flex items-center justify-between gap-3 @[380px]:flex-col @[380px]:items-stretch @[380px]:gap-1",
            )
            .children(
              h.span
                .class(
                  "shrink-0 text-xs text-ink-secondary @[380px]:text-[11px] @[380px]:text-ink-tertiary",
                )
                .children(t("analytics.rail.segment")),
              InsightsSelect(h, {
                key: `posts-lens-segment-${slice}-${effectiveSegment}`,
                props: {
                  label: t("analytics.rail.segment"),
                  value: effectiveSegment,
                  items: [...segmentItems],
                  align: "end",
                  triggerClass: "h-[30px] w-[176px] min-w-0 @[380px]:w-full",
                },
                onEmit: {
                  Changed: ({ value }) =>
                    value === "none" || value === "platform" || value === "status"
                      ? PostsInsightsLensMsg.ChangedSegment({ segment: value })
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
            height: 224,
            compact: true,
            hoveredSlice: model.hoveredSlice,
            hoveredSegment: model.hoveredSegment,
            selectedSlice: null,
            selectedSegment: null,
            onHover: (sliceKey, segmentKey) =>
              PostsInsightsLensMsg.Hovered({ sliceKey, segmentKey }),
            onSelect: () => PostsInsightsLensMsg.ExpandedToAnalytics(),
          }),
        ),
        // Compact synced sortable pivot table
        InsightsPivotTable(h, {
          pivot: fullPivot,
          sortBy: model.sortBy,
          sortDir: model.sortDir,
          hoveredSlice: model.hoveredSlice,
          hoveredSegment: model.hoveredSegment,
          selectedSlice: null,
          selectedSegment: null,
          compact: true,
          onSort: (column) => PostsInsightsLensMsg.Sorted({ column }),
          onHover: (sliceKey, segmentKey) => PostsInsightsLensMsg.Hovered({ sliceKey, segmentKey }),
          onSelect: () => PostsInsightsLensMsg.ExpandedToAnalytics(),
          onClearSelection: PostsInsightsLensMsg.Hovered({ sliceKey: null, segmentKey: null }),
        }),
      );
  },
});
