import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, UiSchema, type View } from "effect/ui";
import { Html } from "effect/ui/html";
import { Copy, Download, Link2, MoreHorizontal, RotateCcw } from "lucide";
import type { PostRow, SocialAccountDayRow } from "peal-domain-analytics/Snapshots";
import type { ThreadRow } from "peal-domain-inbox/Thread/ThreadIndex";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import type { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { ListedLink } from "peal-domain-short-links/Clicks/LinkIndex";
import type { ShortCode } from "peal-domain-short-links/Link/Link.id";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { InboxUI, ShortLinksUI } from "#sync/domain";
import {
  DenialTagSchema,
  extractInfiniteQueryDenialTag,
  isRejectionQueryCause,
} from "#sync/refusals";
import { InsightsStackedChart } from "#ui/chart";
import { Empty } from "#ui/empty";
import { EmptyAnalyticsIllustration } from "#ui/empty-illustrations";
import { AlertBanner } from "#ui/feedback";
import { Menu, MenuItem, MenuPopup, MenuPositioner, MenuSeparator, MenuTrigger } from "#ui/menu";
import {
  type InsightsConfig,
  InsightsConfigSchema,
  type InsightsPivotResult,
  type InsightsSortDir,
  InsightsSortDirSchema,
  buildInboxPivot,
  buildShortLinksPivot,
  isDateSlice,
  pivotToCsv,
  pivotToMarkdown,
} from "./engine.ts";
import { InsightsPivotTable } from "./InsightsPivotTable.ts";
import { type DrilldownHeader, InsightsRail } from "./InsightsRail.ts";
import {
  type AnalyticsDataset,
  type PeriodDelta,
  type RosterSummary,
  RosterSummarySchema,
} from "./shared.ts";

export const CopyTextCommand = Command.make(
  "peal/analytics/CopyText",
  { args: { text: Schema.String, kind: Schema.Literals(["link", "markdown"]) } },
  ({ text, kind }) =>
    Effect.promise(async () => {
      try {
        const clipboard = globalThis.navigator?.clipboard;
        if (clipboard !== undefined) {
          await clipboard.writeText(text);
        }
      } catch {
        // Ignore clipboard errors in headless or restricted contexts.
      }
      return kind;
    }),
);

export const ExportCsvCommand = Command.make(
  "peal/analytics/ExportCsv",
  { args: { csv: Schema.String, filename: Schema.String } },
  ({ csv, filename }) =>
    Effect.sync(() => {
      try {
        if (
          typeof Blob !== "undefined" &&
          typeof URL !== "undefined" &&
          typeof document !== "undefined"
        ) {
          const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = filename;
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
        }
      } catch {
        // Ignore download errors in headless environments.
      }
      return filename;
    }),
);

export const resolveDrilldown = (
  pivot: InsightsPivotResult,
  selectedSlice: string | null,
  selectedSegment: string | null,
): {
  readonly header: DrilldownHeader;
  readonly recordIds: ReadonlySet<string>;
  readonly subsetFormatted: string;
  readonly subsetUnit: string;
} | null => {
  if (selectedSlice === null) {
    return null;
  }
  const row = pivot.rows.find((r) => r.key === selectedSlice);
  if (row === undefined) {
    return null;
  }
  const col =
    selectedSegment === null ? undefined : pivot.columns.find((c) => c.key === selectedSegment);
  const lookupKey = col === undefined ? selectedSlice : `${selectedSlice}::${col.key}`;
  const ids = pivot.recordLookup[lookupKey] ?? row.recordIds;
  const subsetFormatted =
    col === undefined ? row.formattedTotal : (row.cells[col.key]?.formatted ?? row.formattedTotal);
  return {
    header: {
      sliceLabel: row.label,
      sliceColor: row.color,
      segmentLabel: col?.label ?? null,
      segmentColor: col?.color ?? null,
      recordCount: ids.length,
    },
    recordIds: new Set(ids),
    subsetFormatted,
    subsetUnit:
      ids.length === 1
        ? `${pivot.unitLabel} · ${t("analytics.drilldown.recordsCountOne")}`
        : `${pivot.unitLabel} · ${t("analytics.drilldown.recordsCount", { count: ids.length })}`,
  };
};

export interface InsightsWorkbenchOptions<Msg> {
  readonly dataset: AnalyticsDataset;
  readonly config: InsightsConfig;
  readonly isCustomized: boolean;
  readonly pivot: InsightsPivotResult;
  readonly heroFormatted: string;
  readonly heroUnit: string;
  readonly heroDelta: PeriodDelta | null;
  readonly sortBy: string;
  readonly sortDir: InsightsSortDir;
  readonly hoveredSlice: string | null;
  readonly hoveredSegment: string | null;
  readonly selectedSlice: string | null;
  readonly selectedSegment: string | null;
  readonly menuOpen: boolean;
  readonly drilldown: DrilldownHeader | null;
  readonly drillPosts: ReadonlyArray<PostRow>;
  readonly drillDays: ReadonlyArray<SocialAccountDayRow>;
  readonly drillThreads: ReadonlyArray<ThreadRow>;
  readonly drillLinks: ReadonlyArray<ListedLink>;
  readonly inspectedShortLinkCode: ShortCode | null;
  readonly roster: Readonly<Record<string, RosterSummary>>;
  readonly filterControl?: View.Content<Msg> | undefined;
  readonly loading: boolean;
  readonly emptyWorkspace: boolean;
  readonly onHover: (sliceKey: string | null, segmentKey: string | null) => Msg;
  readonly onSelect: (sliceKey: string, segmentKey: string | null) => Msg;
  readonly onClearSelection: Msg;
  readonly onSort: (column: string) => Msg;
  readonly onSetMenuOpen: (open: boolean) => Msg;
  readonly onCopyLink: Msg;
  readonly onCopyMarkdown: (markdown: string) => Msg;
  readonly onExportCsv: (csv: string) => Msg;
  readonly onChangeMeasure: (measure: string) => Msg;
  readonly onChangeSlice: (slice: string) => Msg;
  readonly onChangeGranularity: (granularity: string) => Msg;
  readonly onChangeSegment: (segment: string) => Msg;
  readonly onToggleAggregation: (agg: string) => Msg;
  readonly onChangeChartStyle: (style: string) => Msg;
  readonly onToggleHideEmpty: (checked: boolean) => Msg;
  readonly onToggleLogScale: (checked: boolean) => Msg;
  readonly onChangeColorMode: (mode: string) => Msg;
  readonly onSaveDefault: Msg;
  readonly onResetDefault: Msg;
  readonly onOpenPost: (postId: PostId) => Msg;
  readonly onInspectShortLink: (code: ShortCode | null) => Msg;
}

/**
 * Shared full-canvas Insights workbench layout:
 * Left: Hero live metric readout + circular Filter trigger & overflow export menu,
 * `InsightsStackedChart`, and synced sortable `InsightsPivotTable`.
 * Right: `300px` `InsightsRail` that morphs between Query Config and Drill-Down.
 */
export const InsightsWorkbench = <Msg>(h: Html.H<Msg>, options: InsightsWorkbenchOptions<Msg>) => {
  const { pivot, config } = options;

  if (options.loading) {
    return h.div
      .class("flex min-h-0 flex-1 items-center justify-center text-xs text-ink-tertiary")
      .children(t("analytics.loading"));
  }

  if (options.emptyWorkspace) {
    return h.div
      .class("mx-auto flex w-full max-w-[420px] flex-1 items-center justify-center px-4 py-10")
      .children(
        Empty(h, {
          illustration: EmptyAnalyticsIllustration(h),
          title: t("analytics.emptyTitle"),
          description: t("analytics.emptyDescription"),
        }),
      );
  }

  const exportMenu = Menu(h, {
    key: `insights-overflow-${options.dataset}`,
    props: {
      open: options.menuOpen,
      side: "bottom",
      align: "end",
      sideOffset: 6,
      items: [
        { value: "copy-link", label: t("analytics.export.copyLink") },
        { value: "copy-md", label: t("analytics.export.copyMarkdown") },
        { value: "export-csv", label: t("analytics.export.exportCsv") },
        ...(options.isCustomized
          ? [{ value: "reset", label: t("analytics.rail.resetDefault") }]
          : []),
      ],
    },
    onEmit: {
      Highlighted: () => undefined,
      RequestedOpen: () => options.onSetMenuOpen(true),
      RequestedClose: () => options.onSetMenuOpen(false),
      RequestedQuery: () => undefined,
      Picked: ({ value }) => {
        if (value === "copy-link") {
          return options.onCopyLink;
        }
        if (value === "copy-md") {
          return options.onCopyMarkdown(
            pivotToMarkdown(pivot, `${t("analytics.title")} · ${pivot.measureLabel}`),
          );
        }
        if (value === "export-csv") {
          return options.onExportCsv(pivotToCsv(pivot));
        }
        if (value === "reset") {
          return options.onResetDefault;
        }
        return undefined;
      },
      Settled: () => undefined,
    },
    view: (menu) =>
      h.div.class("relative inline-flex").children(
        MenuTrigger(h, menu, {
          variant: "pill",
          size: "icon-pill",
        })
          .attr("aria-label", t("analytics.menu.options"))
          .children(icon(h, MoreHorizontal, { class: "size-3.5" })),
        menu.mounted &&
          MenuPositioner(h, menu).children(
            MenuPopup(h, menu, { class: "min-w-[184px]" }).children(
              MenuItem(h, menu, { value: "copy-link" }).children(
                icon(h, Link2, { class: "size-3.5 text-ink-tertiary" }),
                t("analytics.export.copyLink"),
              ),
              MenuItem(h, menu, { value: "copy-md" }).children(
                icon(h, Copy, { class: "size-3.5 text-ink-tertiary" }),
                t("analytics.export.copyMarkdown"),
              ),
              MenuItem(h, menu, { value: "export-csv" }).children(
                icon(h, Download, { class: "size-3.5 text-ink-tertiary" }),
                t("analytics.export.exportCsv"),
              ),
              options.isCustomized && MenuSeparator(h, menu),
              options.isCustomized &&
                MenuItem(h, menu, { value: "reset" }).children(
                  icon(h, RotateCcw, { class: "size-3.5 text-ink-tertiary" }),
                  t("analytics.rail.resetDefault"),
                ),
            ),
          ),
      ),
  });

  return h.div
    .class(
      "flex min-h-0 flex-1 flex-col overflow-y-auto pb-[calc(5rem+env(safe-area-inset-bottom))] " +
        "desktop:flex-row desktop:overflow-hidden desktop:pb-0",
    )
    .children(
      // Left analytical canvas: hero readout + chart + synced pivot table
      h.div
        .class(
          "flex shrink-0 flex-col desktop:min-h-0 desktop:min-w-0 desktop:flex-1 desktop:overflow-hidden",
        )
        .children(
          // Hero metric bar (top-left live counter + top-right in-canvas Filter & Export controls)
          h.div
            .class(
              "flex shrink-0 items-center justify-between gap-3 pt-3.5 pr-2 pb-1 pl-4 desktop:px-5",
            )
            .children(
              h.div
                .class("flex min-w-0 items-baseline gap-2")
                .children(
                  h.span
                    .attr("data-insights-hero-value", "true")
                    .class("text-2xl font-medium tracking-[-0.02em] text-ink-primary tabular-nums")
                    .children(options.heroFormatted),
                  h.span.class("truncate text-xs text-ink-tertiary").children(options.heroUnit),
                  options.heroDelta !== null &&
                    h.span
                      .class(
                        cn(
                          "rounded-pill px-2 py-0.5 text-[11px] font-medium tabular-nums",
                          options.heroDelta.positive
                            ? "bg-success-soft text-success-text"
                            : "bg-danger-soft text-danger-text",
                        ),
                      )
                      .children(options.heroDelta.text),
                ),
              h.div
                .class("flex shrink-0 items-center gap-1.5")
                .children(options.filterControl, exportMenu),
            ),
          // Primary SVG stacked bar / line chart
          h.div.class("shrink-0 px-3 pt-1 pb-3").children(
            InsightsStackedChart(h, {
              slices: pivot.chartSlices,
              lineSeries: pivot.lineSeries,
              chartMode: pivot.chartMode,
              logScale: config.logScale && !pivot.isPercent,
              isDateAxis: isDateSlice(config.slice),
              formatTick: pivot.isPercent ? (v) => `${v}%` : undefined,
              ariaLabel: `${pivot.measureLabel} by ${pivot.sliceLabel}`,
              emptyLabel: t("analytics.filteredEmptyTitle"),
              height: 296,
              hoveredSlice: options.hoveredSlice,
              hoveredSegment: options.hoveredSegment,
              selectedSlice: options.selectedSlice,
              selectedSegment: options.selectedSegment,
              onHover: options.onHover,
              onSelect: options.onSelect,
            }),
          ),
          // Synced sortable pivot table
          InsightsPivotTable(h, {
            pivot,
            sortBy: options.sortBy,
            sortDir: options.sortDir,
            hoveredSlice: options.hoveredSlice,
            hoveredSegment: options.hoveredSegment,
            selectedSlice: options.selectedSlice,
            selectedSegment: options.selectedSegment,
            onSort: options.onSort,
            onHover: options.onHover,
            onSelect: options.onSelect,
            onClearSelection: options.onClearSelection,
          }),
        ),
      // Right 300px morphing Config / Drill-down rail
      InsightsRail(h, {
        dataset: options.dataset,
        config,
        isCustomized: options.isCustomized,
        drilldown: options.drilldown,
        drillPosts: options.drillPosts,
        drillDays: options.drillDays,
        drillThreads: options.drillThreads,
        drillLinks: options.drillLinks,
        inspectedShortLinkCode: options.inspectedShortLinkCode,
        roster: options.roster,
        onChangeMeasure: options.onChangeMeasure,
        onChangeSlice: options.onChangeSlice,
        onChangeGranularity: options.onChangeGranularity,
        onChangeSegment: options.onChangeSegment,
        onToggleAggregation: options.onToggleAggregation,
        onChangeChartStyle: options.onChangeChartStyle,
        onToggleHideEmpty: options.onToggleHideEmpty,
        onToggleLogScale: options.onToggleLogScale,
        onChangeColorMode: options.onChangeColorMode,
        onSaveDefault: options.onSaveDefault,
        onResetDefault: options.onResetDefault,
        onCloseDrilldown: options.onClearSelection,
        onOpenPost: options.onOpenPost,
        onInspectShortLink: options.onInspectShortLink,
      }),
    );
};

// ---------------------------------------------------------------------------
// Lazy dataset panes (mounted ONLY when Inbox or Short links tab is active)
// ---------------------------------------------------------------------------

const EMPTY_THREADS: ReadonlyArray<ThreadRow> = [];
const EMPTY_LINKS: ReadonlyArray<ListedLink> = [];
const EMPTY_POSTS: ReadonlyArray<PostRow> = [];
const EMPTY_DAYS: ReadonlyArray<SocialAccountDayRow> = [];

const SharedPaneEvents = UiSchema.TaggedEnum({
  Hovered: { sliceKey: Schema.NullOr(Schema.String), segmentKey: Schema.NullOr(Schema.String) },
  Selected: { sliceKey: Schema.String, segmentKey: Schema.NullOr(Schema.String) },
  ClearedSelection: {},
  Sorted: { column: Schema.String },
  SetMenuOpen: { open: Schema.Boolean },
  CopiedLink: {},
  CopiedMarkdown: { markdown: Schema.String },
  ExportedCsv: { csv: Schema.String },
  ChangedMeasure: { value: Schema.String },
  ChangedSlice: { value: Schema.String },
  ChangedGranularity: { value: Schema.String },
  ChangedSegment: { value: Schema.String },
  ToggledAggregation: { value: Schema.String },
  ChangedChartStyle: { value: Schema.String },
  ToggledHideEmpty: { checked: Schema.Boolean },
  ToggledLogScale: { checked: Schema.Boolean },
  ChangedColorMode: { value: Schema.String },
  SavedDefault: {},
  ResetDefault: {},
  WorkspaceRevoked: { workspaceId: WorkspaceId },
});

const InboxPaneProps = Schema.Struct({
  workspaceId: WorkspaceId,
  config: InsightsConfigSchema,
  isCustomized: Schema.Boolean,
  sortBy: Schema.String,
  sortDir: InsightsSortDirSchema,
  hoveredSlice: Schema.NullOr(Schema.String),
  hoveredSegment: Schema.NullOr(Schema.String),
  selectedSlice: Schema.NullOr(Schema.String),
  selectedSegment: Schema.NullOr(Schema.String),
  menuOpen: Schema.Boolean,
  allowedAccountIds: Schema.NullOr(Schema.Array(Schema.String)),
  allowedPlatforms: Schema.NullOr(Schema.Array(Schema.String)),
  roster: Schema.Record(Schema.String, RosterSummarySchema),
});

const InboxPaneMsg = UiSchema.TaggedEnum({
  Relay: { event: SharedPaneEvents },
});

/**
 * Memory-only Inbox Insights pane (zero IDB persistence) mounted ONLY when
 * the `Inbox` dataset tab is active.
 */
export const InboxInsightsPane = Html.component({
  name: "InboxInsightsPane",
  restore: false,
  props: InboxPaneProps,
  model: Schema.Null,
  message: InboxPaneMsg,
  events: SharedPaneEvents,
  queries: {
    threads: {
      query: InboxUI.Threads,
      args: () => ({ input: {} }),
      restore: false,
    },
  },
}).make({
  init: () => null,
  update: {
    Relay: ($, { event }) => $.emit(event),
  },
  view: (h) => {
    const val = Option.getOrUndefined(AsyncResult.value(h.queries.threads));
    const allThreads = val === undefined ? EMPTY_THREADS : val.pages.flatMap((p) => p.entries);
    const loading =
      h.queries.threads._tag === "Initial" && h.queries.threads.waiting && val === undefined;

    const allowedAcc =
      h.props.allowedAccountIds === null ? null : new Set(h.props.allowedAccountIds);
    const allowedPlat =
      h.props.allowedPlatforms === null ? null : new Set(h.props.allowedPlatforms);
    const filteredThreads = allThreads.filter((row) => {
      if (allowedAcc !== null && !allowedAcc.has(row.socialAccountId)) {
        return false;
      }
      if (allowedPlat !== null && !allowedPlat.has(row.platform)) {
        return false;
      }
      return true;
    });

    const pivot = buildInboxPivot(
      filteredThreads,
      h.props.roster,
      h.props.config,
      h.props.sortBy,
      h.props.sortDir,
    );
    const drill = resolveDrilldown(pivot, h.props.selectedSlice, h.props.selectedSegment);
    const drillThreads =
      drill === null
        ? EMPTY_THREADS
        : filteredThreads.filter((row) => drill.recordIds.has(row.threadId));

    return InsightsWorkbench(h, {
      dataset: "inbox",
      config: h.props.config,
      isCustomized: h.props.isCustomized,
      pivot,
      heroFormatted: drill?.subsetFormatted ?? pivot.heroFormatted,
      heroUnit: drill?.subsetUnit ?? pivot.unitLabel,
      heroDelta: null,
      sortBy: h.props.sortBy,
      sortDir: h.props.sortDir,
      hoveredSlice: h.props.hoveredSlice,
      hoveredSegment: h.props.hoveredSegment,
      selectedSlice: h.props.selectedSlice,
      selectedSegment: h.props.selectedSegment,
      menuOpen: h.props.menuOpen,
      drilldown: drill?.header ?? null,
      drillPosts: EMPTY_POSTS,
      drillDays: EMPTY_DAYS,
      drillThreads,
      drillLinks: EMPTY_LINKS,
      inspectedShortLinkCode: null,
      roster: h.props.roster,
      loading,
      emptyWorkspace: !loading && allThreads.length === 0,
      onHover: (sliceKey, segmentKey) =>
        InboxPaneMsg.Relay({ event: SharedPaneEvents.Hovered({ sliceKey, segmentKey }) }),
      onSelect: (sliceKey, segmentKey) =>
        InboxPaneMsg.Relay({ event: SharedPaneEvents.Selected({ sliceKey, segmentKey }) }),
      onClearSelection: InboxPaneMsg.Relay({ event: SharedPaneEvents.ClearedSelection() }),
      onSort: (column) => InboxPaneMsg.Relay({ event: SharedPaneEvents.Sorted({ column }) }),
      onSetMenuOpen: (open) =>
        InboxPaneMsg.Relay({ event: SharedPaneEvents.SetMenuOpen({ open }) }),
      onCopyLink: InboxPaneMsg.Relay({ event: SharedPaneEvents.CopiedLink() }),
      onCopyMarkdown: (markdown) =>
        InboxPaneMsg.Relay({ event: SharedPaneEvents.CopiedMarkdown({ markdown }) }),
      onExportCsv: (csv) => InboxPaneMsg.Relay({ event: SharedPaneEvents.ExportedCsv({ csv }) }),
      onChangeMeasure: (value) =>
        InboxPaneMsg.Relay({ event: SharedPaneEvents.ChangedMeasure({ value }) }),
      onChangeSlice: (value) =>
        InboxPaneMsg.Relay({ event: SharedPaneEvents.ChangedSlice({ value }) }),
      onChangeGranularity: (value) =>
        InboxPaneMsg.Relay({ event: SharedPaneEvents.ChangedGranularity({ value }) }),
      onChangeSegment: (value) =>
        InboxPaneMsg.Relay({ event: SharedPaneEvents.ChangedSegment({ value }) }),
      onToggleAggregation: (value) =>
        InboxPaneMsg.Relay({ event: SharedPaneEvents.ToggledAggregation({ value }) }),
      onChangeChartStyle: (value) =>
        InboxPaneMsg.Relay({ event: SharedPaneEvents.ChangedChartStyle({ value }) }),
      onToggleHideEmpty: (checked) =>
        InboxPaneMsg.Relay({ event: SharedPaneEvents.ToggledHideEmpty({ checked }) }),
      onToggleLogScale: (checked) =>
        InboxPaneMsg.Relay({ event: SharedPaneEvents.ToggledLogScale({ checked }) }),
      onChangeColorMode: (value) =>
        InboxPaneMsg.Relay({ event: SharedPaneEvents.ChangedColorMode({ value }) }),
      onSaveDefault: InboxPaneMsg.Relay({ event: SharedPaneEvents.SavedDefault() }),
      onResetDefault: InboxPaneMsg.Relay({ event: SharedPaneEvents.ResetDefault() }),
      onOpenPost: () => InboxPaneMsg.Relay({ event: SharedPaneEvents.ClearedSelection() }),
      onInspectShortLink: () => InboxPaneMsg.Relay({ event: SharedPaneEvents.ClearedSelection() }),
    });
  },
});

const ShortLinksPaneProps = Schema.Struct({
  workspaceId: WorkspaceId,
  from: CalendarDay,
  to: CalendarDay,
  selectedAccountId: Schema.NullOr(SocialAccountId),
  config: InsightsConfigSchema,
  isCustomized: Schema.Boolean,
  sortBy: Schema.String,
  sortDir: InsightsSortDirSchema,
  hoveredSlice: Schema.NullOr(Schema.String),
  hoveredSegment: Schema.NullOr(Schema.String),
  selectedSlice: Schema.NullOr(Schema.String),
  selectedSegment: Schema.NullOr(Schema.String),
  menuOpen: Schema.Boolean,
  allowedAccountIds: Schema.NullOr(Schema.Array(Schema.String)),
  roster: Schema.Record(Schema.String, RosterSummarySchema),
});

const ShortLinksPaneMsg = UiSchema.TaggedEnum({
  Relay: { event: SharedPaneEvents },
  InspectedCode: { code: Schema.NullOr(Schema.String) },
  DetectedDenial: { tag: DenialTagSchema },
  PermissionDenied: {},
  QueryRecovered: {},
});

/**
 * Lazy Short Links Insights pane (`ShortLinksUI.List` + morphing per-day
 * `ShortLinkClicksInspector` drill-down, zero workspace settings toggle).
 */
export const ShortLinksInsightsPane = Html.component({
  name: "ShortLinksInsightsPane",
  restore: false,
  props: ShortLinksPaneProps,
  model: Schema.Struct({
    inspectedCode: Schema.NullOr(Schema.String),
    errorBanner: Schema.NullOr(Schema.String),
    handledDenial: Schema.NullOr(DenialTagSchema),
  }),
  message: ShortLinksPaneMsg,
  events: SharedPaneEvents,
  queries: {
    links: {
      query: ShortLinksUI.List,
      args: ({ props }) => ({
        input: {
          from: props.from,
          to: props.to,
          ...(props.selectedAccountId === null ? {} : { socialAccountId: props.selectedAccountId }),
          limit: 100,
        },
      }),
      restore: false,
      onChange: (result) => {
        if (AsyncResult.isFailure(result)) {
          const denial = extractInfiniteQueryDenialTag(result);
          if (denial !== null) {
            return ShortLinksPaneMsg.DetectedDenial({ tag: denial });
          }
          if (isRejectionQueryCause(result.cause, "MissingPermission")) {
            return ShortLinksPaneMsg.PermissionDenied();
          }
          return undefined;
        }
        return ShortLinksPaneMsg.QueryRecovered();
      },
    },
  },
}).make({
  init: () => ({ inspectedCode: null, errorBanner: null, handledDenial: null }),
  update: {
    Relay: ($, { event }) =>
      event._tag === "ClearedSelection" || event._tag === "Selected"
        ? $.evolve({ inspectedCode: null }).emit(event)
        : $.emit(event),

    InspectedCode: ($, { code }) => $.evolve({ inspectedCode: code }),

    DetectedDenial: ($, { tag }) => {
      if (tag === "SecondStepRequired") {
        return $.evolve({ errorBanner: t("common.secondStepRequired") });
      }
      if ($.model.handledDenial === tag) {
        return $.model;
      }
      const next = $.evolve({ handledDenial: tag });
      return tag === "Unauthorized"
        ? next.send(AuthProvider, AuthMessage.SignOutRequested())
        : next.emit(SharedPaneEvents.WorkspaceRevoked({ workspaceId: $.props.workspaceId }));
    },

    PermissionDenied: ($) => $.evolve({ errorBanner: t("analytics.error.permission") }),

    QueryRecovered: ($) =>
      $.model.handledDenial === null && $.model.errorBanner === null
        ? $.model
        : $.evolve({ handledDenial: null, errorBanner: null }),
  },
  view: (h, model) => {
    const val = Option.getOrUndefined(AsyncResult.value(h.queries.links));
    const allLinks = val === undefined ? EMPTY_LINKS : val.pages.flatMap((p) => p.entries);
    const loading =
      h.queries.links._tag === "Initial" && h.queries.links.waiting && val === undefined;

    const allowedAcc =
      h.props.allowedAccountIds === null ? null : new Set(h.props.allowedAccountIds);
    const filteredLinks =
      allowedAcc === null
        ? allLinks
        : allLinks.filter((row) => allowedAcc.has(row.socialAccountId));

    const pivot = buildShortLinksPivot(
      filteredLinks,
      h.props.roster,
      h.props.config,
      h.props.sortBy,
      h.props.sortDir,
    );
    const drill = resolveDrilldown(pivot, h.props.selectedSlice, h.props.selectedSegment);
    const drillLinks =
      drill === null ? EMPTY_LINKS : filteredLinks.filter((row) => drill.recordIds.has(row.code));
    let autoInspectedCode: ShortCode | null = null;
    if (model.inspectedCode !== null) {
      autoInspectedCode = drillLinks.find((l) => l.code === model.inspectedCode)?.code ?? null;
    } else if (drillLinks.length === 1) {
      autoInspectedCode = drillLinks[0]?.code ?? null;
    }

    return h.div.class("flex min-h-0 flex-1 flex-col overflow-hidden").children(
      model.errorBanner !== null &&
        AlertBanner(h, {
          key: "short-links-pane-alert",
          message: model.errorBanner,
          class: "mx-4 mt-2",
        }),
      InsightsWorkbench(h, {
        dataset: "short-links",
        config: h.props.config,
        isCustomized: h.props.isCustomized,
        pivot,
        heroFormatted: drill?.subsetFormatted ?? pivot.heroFormatted,
        heroUnit: drill?.subsetUnit ?? pivot.unitLabel,
        heroDelta: null,
        sortBy: h.props.sortBy,
        sortDir: h.props.sortDir,
        hoveredSlice: h.props.hoveredSlice,
        hoveredSegment: h.props.hoveredSegment,
        selectedSlice: h.props.selectedSlice,
        selectedSegment: h.props.selectedSegment,
        menuOpen: h.props.menuOpen,
        drilldown: drill?.header ?? null,
        drillPosts: EMPTY_POSTS,
        drillDays: EMPTY_DAYS,
        drillThreads: EMPTY_THREADS,
        drillLinks,
        inspectedShortLinkCode: autoInspectedCode,
        roster: h.props.roster,
        loading,
        emptyWorkspace: !loading && allLinks.length === 0,
        onHover: (sliceKey, segmentKey) =>
          ShortLinksPaneMsg.Relay({ event: SharedPaneEvents.Hovered({ sliceKey, segmentKey }) }),
        onSelect: (sliceKey, segmentKey) =>
          ShortLinksPaneMsg.Relay({ event: SharedPaneEvents.Selected({ sliceKey, segmentKey }) }),
        onClearSelection: ShortLinksPaneMsg.Relay({ event: SharedPaneEvents.ClearedSelection() }),
        onSort: (column) => ShortLinksPaneMsg.Relay({ event: SharedPaneEvents.Sorted({ column }) }),
        onSetMenuOpen: (open) =>
          ShortLinksPaneMsg.Relay({ event: SharedPaneEvents.SetMenuOpen({ open }) }),
        onCopyLink: ShortLinksPaneMsg.Relay({ event: SharedPaneEvents.CopiedLink() }),
        onCopyMarkdown: (markdown) =>
          ShortLinksPaneMsg.Relay({ event: SharedPaneEvents.CopiedMarkdown({ markdown }) }),
        onExportCsv: (csv) =>
          ShortLinksPaneMsg.Relay({ event: SharedPaneEvents.ExportedCsv({ csv }) }),
        onChangeMeasure: (value) =>
          ShortLinksPaneMsg.Relay({ event: SharedPaneEvents.ChangedMeasure({ value }) }),
        onChangeSlice: (value) =>
          ShortLinksPaneMsg.Relay({ event: SharedPaneEvents.ChangedSlice({ value }) }),
        onChangeGranularity: (value) =>
          ShortLinksPaneMsg.Relay({ event: SharedPaneEvents.ChangedGranularity({ value }) }),
        onChangeSegment: (value) =>
          ShortLinksPaneMsg.Relay({ event: SharedPaneEvents.ChangedSegment({ value }) }),
        onToggleAggregation: (value) =>
          ShortLinksPaneMsg.Relay({ event: SharedPaneEvents.ToggledAggregation({ value }) }),
        onChangeChartStyle: (value) =>
          ShortLinksPaneMsg.Relay({ event: SharedPaneEvents.ChangedChartStyle({ value }) }),
        onToggleHideEmpty: (checked) =>
          ShortLinksPaneMsg.Relay({ event: SharedPaneEvents.ToggledHideEmpty({ checked }) }),
        onToggleLogScale: (checked) =>
          ShortLinksPaneMsg.Relay({ event: SharedPaneEvents.ToggledLogScale({ checked }) }),
        onChangeColorMode: (value) =>
          ShortLinksPaneMsg.Relay({ event: SharedPaneEvents.ChangedColorMode({ value }) }),
        onSaveDefault: ShortLinksPaneMsg.Relay({ event: SharedPaneEvents.SavedDefault() }),
        onResetDefault: ShortLinksPaneMsg.Relay({ event: SharedPaneEvents.ResetDefault() }),
        onOpenPost: () => ShortLinksPaneMsg.Relay({ event: SharedPaneEvents.ClearedSelection() }),
        onInspectShortLink: (code) => ShortLinksPaneMsg.InspectedCode({ code }),
      }),
    );
  },
});
