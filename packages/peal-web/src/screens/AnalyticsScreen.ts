import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, Router, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { engagementOf } from "peal-domain-analytics/Metrics";
import type {
  PostRow,
  SocialAccountDayRow,
  SocialAccountLine,
} from "peal-domain-analytics/Snapshots";
import type { ThreadRow } from "peal-domain-inbox/Thread/ThreadIndex";
import type { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { ListedLink } from "peal-domain-short-links/Clicks/LinkIndex";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import { CollectionHeader } from "#collection/CollectionHeader";
import { ActiveFilterCard, FilterMenuPopover, type FilterFacetView } from "#collection/FilterBar";
import {
  type FilterRule,
  FilterRuleSchema,
  applyFilters,
  removeFilterFacet,
  serializeFilters,
  toggleFilterOperator,
  toggleFilterValue,
} from "#collection/model";
import { t } from "#lib/i18n";
import { channelSummaryOf, platformMetaOf } from "#lib/platforms";
import { UrlSearchSync } from "#lib/url-search-sync";
import { AppRoute } from "#routes";
import { AnalyticsUI, SocialAccountsUI } from "#sync/domain";
import { DenialTagSchema, extractQueryDenialTag, isRejectionQueryCause } from "#sync/refusals";
import { AlertBanner } from "#ui/feedback";
import { ToastProvider, toastSuccess } from "#ui/toast";
import {
  InsightsAggregationSchema,
  InsightsChartStyleSchema,
  InsightsColorModeSchema,
  type InsightsConfig,
  InsightsConfigSchema,
  InsightsGranularitySchema,
  InsightsMeasureSchema,
  InsightsSegmentSchema,
  InsightsSliceSchema,
  InsightsSortDirSchema,
  ResetInsightsConfigCommand,
  SaveInsightsConfigCommand,
  buildAudiencePivot,
  buildPostsPivot,
  defaultConfigForDataset,
  isDateSlice,
  measureOptionsForDataset,
  readSavedInsightsConfig,
  segmentOptionsFor,
  sliceOptionsForDataset,
} from "./analytics/engine.ts";
import {
  CopyTextCommand,
  ExportCsvCommand,
  InboxInsightsPane,
  InsightsWorkbench,
  ShortLinksInsightsPane,
  resolveDrilldown,
} from "./analytics/InsightsWorkbench.ts";
import {
  type AnalyticsDataset,
  AnalyticsDatasetSchema,
  type RangeKey,
  RangeKeySchema,
  buildRosterSummaryMap,
  formatPeriodDelta,
  isRangeKey,
  parseAnalyticsUrlFilters,
  parseAnalyticsView,
  rangeFromFilterRules,
  rangeTabs,
  utcDayRangeFor,
} from "./analytics/shared.ts";

export { formatPeriodDelta } from "./analytics/shared.ts";

const EMPTY_ACCOUNTS: ReadonlyArray<SocialAccountLine> = [];
const EMPTY_DAYS: ReadonlyArray<SocialAccountDayRow> = [];
const EMPTY_POSTS: ReadonlyArray<PostRow> = [];
const EMPTY_THREADS: ReadonlyArray<ThreadRow> = [];
const EMPTY_LINKS: ReadonlyArray<ListedLink> = [];
const EMPTY_ROSTER: Readonly<Record<string, RosterEntry>> = {};

const analyticsDatasetTabs: ReadonlyArray<{
  readonly id: AnalyticsDataset;
  readonly label: string;
}> = [
  { id: "posts", label: t("analytics.tab.posts") },
  { id: "audience", label: t("analytics.tab.audience") },
  { id: "inbox", label: t("analytics.tab.inbox") },
  { id: "short-links", label: t("analytics.tab.shortLinks") },
];

const AnalyticsScreenProps = Schema.Struct({
  workspace: Schema.String,
  workspaceId: WorkspaceId,
  initialView: Schema.optionalKey(Schema.String),
  initialFilter: Schema.optionalKey(Schema.String),
});

const AnalyticsScreenModel = Schema.Struct({
  dataset: AnalyticsDatasetSchema,
  range: RangeKeySchema,
  anchorMs: Schema.Finite,
  rules: Schema.Array(FilterRuleSchema),
  config: InsightsConfigSchema,
  sortBy: Schema.String,
  sortDir: InsightsSortDirSchema,
  hoveredSlice: Schema.NullOr(Schema.String),
  hoveredSegment: Schema.NullOr(Schema.String),
  selectedSlice: Schema.NullOr(Schema.String),
  selectedSegment: Schema.NullOr(Schema.String),
  filterOpen: Schema.Boolean,
  menuOpen: Schema.Boolean,
  errorBanner: Schema.NullOr(Schema.String),
  handledDenial: Schema.NullOr(DenialTagSchema),
});

const AnalyticsScreenMsg = UiSchema.TaggedEnum({
  SyncedExternalSearch: {
    view: Schema.NullOr(Schema.String),
    filter: Schema.NullOr(Schema.String),
  },
  SelectedDataset: { dataset: AnalyticsDatasetSchema },
  SetFilterOpen: { open: Schema.Boolean },
  SetMenuOpen: { open: Schema.Boolean },
  ToggledFilterValue: { facet: Schema.String, value: Schema.String },
  ToggledFilterOperator: { facet: Schema.String },
  RemovedFilterFacet: { facet: Schema.String },
  ClearedFilters: {},
  HoveredCell: {
    sliceKey: Schema.NullOr(Schema.String),
    segmentKey: Schema.NullOr(Schema.String),
  },
  SelectedCell: {
    sliceKey: Schema.String,
    segmentKey: Schema.NullOr(Schema.String),
  },
  ClearedSelection: {},
  SortedTable: { column: Schema.String },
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
  CopiedLink: {},
  CopiedMarkdown: { markdown: Schema.String },
  ExportedCsv: { csv: Schema.String },
  CopySettled: { kind: Schema.Literals(["link", "markdown"]) },
  CsvSettled: {},
  OpenedPost: { postId: Schema.String },
  DetectedDenial: { tag: DenialTagSchema },
  PermissionDenied: {},
  QueryRecovered: {},
  DismissedError: {},
  ChildWorkspaceRevoked: { workspaceId: WorkspaceId },
});

const AnalyticsScreenEvents = UiSchema.TaggedEnum({
  WorkspaceRevoked: { workspaceId: WorkspaceId },
});

const replaceAnalyticsUrl = (
  workspace: string,
  dataset: AnalyticsDataset,
  rules: ReadonlyArray<FilterRule>,
) => {
  const filter = serializeFilters(rules);
  const search = {
    ...(dataset === "posts" ? {} : { view: dataset }),
    ...(filter === undefined ? {} : { filter }),
  };
  return Router.replace(
    AppRoute,
    AppRoute.WorkspaceAnalytics({
      params: { workspace },
      search,
    }),
  ).pipe(Command.asNoop);
};

const syncRangeRule = (
  rules: ReadonlyArray<FilterRule>,
  range: RangeKey,
): ReadonlyArray<FilterRule> => {
  const withoutRange = rules.filter((r) => r.facet !== "range");
  if (range === "30d") {
    return withoutRange;
  }
  return [{ facet: "range", operator: "is", values: [range] }, ...withoutRange];
};

interface AnalyticsFilterUpdate {
  readonly rules: ReadonlyArray<FilterRule>;
  readonly range: RangeKey;
}

const toggleAnalyticsFilter = (
  rules: ReadonlyArray<FilterRule>,
  facet: string,
  value: string,
): AnalyticsFilterUpdate => {
  if (facet === "range") {
    if (!isRangeKey(value)) {
      return { rules, range: rangeFromFilterRules(rules, "30d") };
    }
    const currentRange = rangeFromFilterRules(rules, "30d");
    const nextRange: RangeKey = currentRange === value ? "30d" : value;
    return { rules: syncRangeRule(rules, nextRange), range: nextRange };
  }
  const nextRules = toggleFilterValue(rules, facet, value);
  return { rules: nextRules, range: rangeFromFilterRules(nextRules, "30d") };
};

const buildAnalyticsFilterFacets = (
  accounts: ReadonlyArray<SocialAccountLine>,
  roster: Readonly<Record<string, RosterEntry>>,
  activeRange: RangeKey,
): ReadonlyArray<FilterFacetView> => {
  const seenPlatforms = new Set<string>();
  const platformOptions: Array<{
    readonly value: string;
    readonly label: string;
    readonly color: string;
    readonly count: number;
  }> = [];
  for (const acc of accounts) {
    if (!seenPlatforms.has(acc.platform)) {
      seenPlatforms.add(acc.platform);
      const meta = platformMetaOf(acc.platform);
      platformOptions.push({
        value: acc.platform,
        label: meta.label,
        color: meta.color,
        count: accounts.filter((a) => a.platform === acc.platform).length,
      });
    }
  }

  const accountOptions = accounts.map((acc) => {
    const summary = channelSummaryOf(acc.socialAccountId, roster);
    return {
      value: acc.socialAccountId,
      label: summary.label,
      color: summary.color,
      count: acc.totals.posts,
    };
  });

  return [
    {
      id: "range",
      label: t("analytics.range.label"),
      icon: "date",
      options: rangeTabs.map((tab) => ({
        value: tab.id,
        label: tab.label,
        count: activeRange === tab.id ? 1 : 0,
      })),
    },
    {
      id: "platform",
      label: t("analytics.filter.platform"),
      icon: "tag",
      options: platformOptions,
    },
    {
      id: "channel",
      label: t("analytics.filter.channel"),
      icon: "channel",
      options: accountOptions,
    },
  ];
};

const accountFilterFacetsForApply = (
  accounts: ReadonlyArray<SocialAccountLine>,
  roster: Readonly<Record<string, RosterEntry>>,
) => [
  {
    id: "platform",
    label: t("analytics.filter.platform"),
    icon: "tag" as const,
    options: [],
    extract: (item: SocialAccountLine) => [item.platform],
  },
  {
    id: "channel",
    label: t("analytics.filter.channel"),
    icon: "channel" as const,
    options: accounts.map((acc) => ({
      value: acc.socialAccountId,
      label: channelSummaryOf(acc.socialAccountId, roster).label,
    })),
    extract: (item: SocialAccountLine) => [item.socialAccountId],
  },
];

const isConfigDefault = (dataset: AnalyticsDataset, config: InsightsConfig): boolean => {
  const def = defaultConfigForDataset(dataset);
  return (
    config.measure === def.measure &&
    config.slice === def.slice &&
    config.granularity === def.granularity &&
    config.segment === def.segment &&
    config.chartStyle === def.chartStyle &&
    config.hideEmpty === def.hideEmpty &&
    config.logScale === def.logScale &&
    config.colorMode === def.colorMode &&
    config.aggregations.join(",") === def.aggregations.join(",")
  );
};

const previousTotalForMeasure = (
  measure: InsightsConfig["measure"],
  previousAccounts: ReadonlyArray<SocialAccountLine>,
): number | null => {
  if (previousAccounts.length === 0) {
    return null;
  }
  if (measure === "impressions") {
    const vals = previousAccounts.map((a) => a.totals.impressions);
    return vals.some((v) => v !== null) ? vals.reduce<number>((s, v) => s + (v ?? 0), 0) : null;
  }
  if (measure === "reach") {
    const vals = previousAccounts.map((a) => a.totals.reach);
    return vals.some((v) => v !== null) ? vals.reduce<number>((s, v) => s + (v ?? 0), 0) : null;
  }
  if (measure === "views") {
    const vals = previousAccounts.map((a) => a.totals.views);
    return vals.some((v) => v !== null) ? vals.reduce<number>((s, v) => s + (v ?? 0), 0) : null;
  }
  if (measure === "engagements") {
    return previousAccounts.reduce((s, a) => s + engagementOf(a.totals), 0);
  }
  if (measure === "post-count") {
    return previousAccounts.reduce((s, a) => s + a.totals.posts, 0);
  }
  return null;
};

/**
 * Peal Insights analytics workbench:
 * Composable `Measure × Slice × [by Granularity] × Segment / Aggregations`
 * query builder across Posts, Audience, Inbox (memory-only), and Short links,
 * with bidirectional chart<->table hover cross-highlighting, morphing right-rail
 * drill-down into underlying records, log scale, and clipboard-first exports.
 */
export const AnalyticsScreen = Html.component({
  name: "AnalyticsScreen",
  restore: false,
  props: AnalyticsScreenProps,
  model: AnalyticsScreenModel,
  message: AnalyticsScreenMsg,
  events: AnalyticsScreenEvents,
  queries: {
    comparison: {
      query: AnalyticsUI.Comparison,
      args: ({ model }) => ({ input: utcDayRangeFor(model.anchorMs, model.range) }),
      restore: false,
      onChange: (result) => {
        if (AsyncResult.isFailure(result)) {
          const denial = extractQueryDenialTag(result.cause);
          if (denial !== null) {
            return AnalyticsScreenMsg.DetectedDenial({ tag: denial });
          }
          if (isRejectionQueryCause(result.cause, "MissingPermission")) {
            return AnalyticsScreenMsg.PermissionDenied();
          }
          return undefined;
        }
        return AnalyticsScreenMsg.QueryRecovered();
      },
    },
    days: {
      query: AnalyticsUI.Days,
      args: ({ model }) => ({ input: utcDayRangeFor(model.anchorMs, model.range) }),
      restore: false,
      onChange: (result) => {
        if (!AsyncResult.isFailure(result)) {
          return undefined;
        }
        const denial = extractQueryDenialTag(result.cause);
        return denial === null ? undefined : AnalyticsScreenMsg.DetectedDenial({ tag: denial });
      },
    },
    posts: {
      query: AnalyticsUI.Posts,
      args: ({ model }) => {
        const range = utcDayRangeFor(model.anchorMs, model.range);
        return {
          input: {
            from: range.from,
            to: range.to,
            take: 50,
          },
        };
      },
      restore: false,
      onChange: (result) => {
        if (!AsyncResult.isFailure(result)) {
          return undefined;
        }
        const denial = extractQueryDenialTag(result.cause);
        return denial === null ? undefined : AnalyticsScreenMsg.DetectedDenial({ tag: denial });
      },
    },
    roster: {
      query: SocialAccountsUI.Roster,
      args: ({ props }) => ({ key: props.workspaceId }),
      restore: false,
    },
  },
}).make({
  init: ({ props }) => {
    const parsedView = parseAnalyticsView(props.initialView, "30d");
    const parsedRules = parseAnalyticsUrlFilters(props.initialFilter);
    const initialRange = rangeFromFilterRules(parsedRules, parsedView.range);
    const config = readSavedInsightsConfig(props.workspaceId, parsedView.dataset);
    return {
      dataset: parsedView.dataset,
      range: initialRange,
      anchorMs: DateTime.toEpochMillis(DateTime.nowUnsafe()),
      rules: syncRangeRule(parsedRules, initialRange),
      config,
      sortBy: isDateSlice(config.slice) ? "slice" : "total",
      sortDir: "desc",
      hoveredSlice: null,
      hoveredSegment: null,
      selectedSlice: null,
      selectedSegment: null,
      filterOpen: false,
      menuOpen: false,
      errorBanner: null,
      handledDenial: null,
    };
  },
  subscriptions: ({ model }) => [
    HtmlSubscription.keySequences(
      [
        {
          key: "f",
          message: AnalyticsScreenMsg.SetFilterOpen({ open: !model.filterOpen }),
        },
        ...(model.selectedSlice !== null
          ? [
              {
                key: "Escape",
                message: AnalyticsScreenMsg.ClearedSelection(),
              },
            ]
          : []),
      ],
      { preventDefault: true },
    ),
  ],
  update: {
    SyncedExternalSearch: ($, { view, filter }) => {
      const parsedView = parseAnalyticsView(view, "30d");
      const parsedRules = parseAnalyticsUrlFilters(filter);
      const nextRange = rangeFromFilterRules(parsedRules, parsedView.range);
      const nextRules = syncRangeRule(parsedRules, nextRange);
      const currentSerialized = serializeFilters($.model.rules) ?? "";
      const nextSerialized = serializeFilters(nextRules) ?? "";
      const datasetChanged = $.model.dataset !== parsedView.dataset;
      if (!datasetChanged && $.model.range === nextRange && currentSerialized === nextSerialized) {
        return $.model;
      }
      const nextConfig = datasetChanged
        ? readSavedInsightsConfig($.props.workspaceId, parsedView.dataset)
        : $.model.config;
      return $.evolve({
        dataset: parsedView.dataset,
        range: nextRange,
        rules: nextRules,
        config: nextConfig,
        ...(datasetChanged
          ? {
              sortBy: isDateSlice(nextConfig.slice) ? "slice" : "total",
              sortDir: "desc" as const,
              hoveredSlice: null,
              hoveredSegment: null,
              selectedSlice: null,
              selectedSegment: null,
              menuOpen: false,
            }
          : {}),
      });
    },

    SelectedDataset: ($, { dataset }) => {
      if ($.model.dataset === dataset) {
        return $.model;
      }
      const nextConfig = readSavedInsightsConfig($.props.workspaceId, dataset);
      return $.evolve({
        dataset,
        config: nextConfig,
        sortBy: isDateSlice(nextConfig.slice) ? "slice" : "total",
        sortDir: "desc",
        hoveredSlice: null,
        hoveredSegment: null,
        selectedSlice: null,
        selectedSegment: null,
        menuOpen: false,
        errorBanner: null,
      }).run(replaceAnalyticsUrl($.props.workspace, dataset, $.model.rules));
    },

    SetFilterOpen: ($, { open }) =>
      $.evolve({
        filterOpen: open,
        ...(open ? { menuOpen: false } : {}),
      }),

    SetMenuOpen: ($, { open }) =>
      $.evolve({
        menuOpen: open,
        ...(open ? { filterOpen: false } : {}),
      }),

    ToggledFilterValue: ($, { facet, value }) => {
      const next = toggleAnalyticsFilter($.model.rules, facet, value);
      return $.evolve({
        rules: next.rules,
        range: next.range,
        selectedSlice: null,
        selectedSegment: null,
        errorBanner: null,
      }).run(replaceAnalyticsUrl($.props.workspace, $.model.dataset, next.rules));
    },

    ToggledFilterOperator: ($, { facet }) => {
      if (facet === "range") {
        return $.model;
      }
      const nextRules = toggleFilterOperator($.model.rules, facet);
      return $.evolve({
        rules: nextRules,
        selectedSlice: null,
        selectedSegment: null,
      }).run(replaceAnalyticsUrl($.props.workspace, $.model.dataset, nextRules));
    },

    RemovedFilterFacet: ($, { facet }) => {
      const nextRules = removeFilterFacet($.model.rules, facet);
      const nextRange = rangeFromFilterRules(nextRules, "30d");
      return $.evolve({
        rules: nextRules,
        range: nextRange,
        selectedSlice: null,
        selectedSegment: null,
      }).run(replaceAnalyticsUrl($.props.workspace, $.model.dataset, nextRules));
    },

    ClearedFilters: ($) =>
      $.evolve({
        rules: [],
        range: "30d",
        selectedSlice: null,
        selectedSegment: null,
      }).run(replaceAnalyticsUrl($.props.workspace, $.model.dataset, [])),

    HoveredCell: ($, { sliceKey, segmentKey }) =>
      $.model.hoveredSlice === sliceKey && $.model.hoveredSegment === segmentKey
        ? $.model
        : $.evolve({ hoveredSlice: sliceKey, hoveredSegment: segmentKey }),

    SelectedCell: ($, { sliceKey, segmentKey }) => {
      const sameSelection =
        $.model.selectedSlice === sliceKey && $.model.selectedSegment === segmentKey;
      return $.evolve({
        selectedSlice: sameSelection ? null : sliceKey,
        selectedSegment: sameSelection ? null : segmentKey,
      });
    },

    ClearedSelection: ($) =>
      $.model.selectedSlice === null && $.model.selectedSegment === null
        ? $.model
        : $.evolve({ selectedSlice: null, selectedSegment: null }),

    SortedTable: ($, { column }) => {
      const nextDir = $.model.sortBy === column && $.model.sortDir === "desc" ? "asc" : "desc";
      return $.evolve({ sortBy: column, sortDir: nextDir });
    },

    ChangedMeasure: ($, { value }) => {
      const decoded = Schema.decodeUnknownOption(InsightsMeasureSchema)(value);
      const allowed = measureOptionsForDataset($.model.dataset).map((o) => o.id);
      if (Option.isNone(decoded) || !allowed.includes(decoded.value)) {
        return $.model;
      }
      const validSegments = segmentOptionsFor(
        $.model.dataset,
        decoded.value,
        $.model.config.slice,
      ).map((s) => s.id);
      let nextSegment = $.model.config.segment;
      if (!validSegments.includes(nextSegment)) {
        nextSegment = decoded.value === "engagements" ? "engagement-type" : "none";
      }
      return $.evolve({
        config: {
          ...$.model.config,
          measure: decoded.value,
          segment: nextSegment,
        },
        selectedSlice: null,
        selectedSegment: null,
      });
    },

    ChangedSlice: ($, { value }) => {
      const decoded = Schema.decodeUnknownOption(InsightsSliceSchema)(value);
      const allowed = sliceOptionsForDataset($.model.dataset).map((o) => o.id);
      if (Option.isNone(decoded) || !allowed.includes(decoded.value)) {
        return $.model;
      }
      const validSegments = segmentOptionsFor(
        $.model.dataset,
        $.model.config.measure,
        decoded.value,
      ).map((s) => s.id);
      const nextSegment = validSegments.includes($.model.config.segment)
        ? $.model.config.segment
        : "none";
      return $.evolve({
        config: {
          ...$.model.config,
          slice: decoded.value,
          segment: nextSegment,
          chartStyle: isDateSlice(decoded.value) && nextSegment === "none" ? "line" : "bars",
        },
        sortBy: isDateSlice(decoded.value) ? "slice" : "total",
        sortDir: "desc",
        selectedSlice: null,
        selectedSegment: null,
      });
    },

    ChangedGranularity: ($, { value }) => {
      const decoded = Schema.decodeUnknownOption(InsightsGranularitySchema)(value);
      if (Option.isNone(decoded)) {
        return $.model;
      }
      return $.evolve({
        config: { ...$.model.config, granularity: decoded.value },
        selectedSlice: null,
        selectedSegment: null,
      });
    },

    ChangedSegment: ($, { value }) => {
      const decoded = Schema.decodeUnknownOption(InsightsSegmentSchema)(value);
      if (Option.isNone(decoded)) {
        return $.model;
      }
      return $.evolve({
        config: {
          ...$.model.config,
          segment: decoded.value,
          chartStyle:
            decoded.value === "none" && isDateSlice($.model.config.slice)
              ? $.model.config.chartStyle
              : "bars",
        },
        selectedSlice: null,
        selectedSegment: null,
      });
    },

    ToggledAggregation: ($, { value }) => {
      const decoded = Schema.decodeUnknownOption(InsightsAggregationSchema)(value);
      if (Option.isNone(decoded)) {
        return $.model;
      }
      const current = $.model.config.aggregations;
      const exists = current.includes(decoded.value);
      if (exists && current.length <= 1) {
        return $.model;
      }
      const next = exists
        ? current.filter((a) => a !== decoded.value)
        : [...current, decoded.value];
      return $.evolve({
        config: { ...$.model.config, aggregations: next },
      });
    },

    ChangedChartStyle: ($, { value }) => {
      const decoded = Schema.decodeUnknownOption(InsightsChartStyleSchema)(value);
      if (Option.isNone(decoded)) {
        return $.model;
      }
      return $.evolve({
        config: { ...$.model.config, chartStyle: decoded.value },
      });
    },

    ToggledHideEmpty: ($, { checked }) =>
      $.evolve({
        config: { ...$.model.config, hideEmpty: checked },
        selectedSlice: null,
        selectedSegment: null,
      }),

    ToggledLogScale: ($, { checked }) =>
      $.evolve({
        config: { ...$.model.config, logScale: checked },
      }),

    ChangedColorMode: ($, { value }) => {
      const decoded = Schema.decodeUnknownOption(InsightsColorModeSchema)(value);
      if (Option.isNone(decoded)) {
        return $.model;
      }
      return $.evolve({
        config: { ...$.model.config, colorMode: decoded.value },
      });
    },

    SavedDefault: ($) =>
      $.run(
        SaveInsightsConfigCommand.make({
          workspaceId: $.props.workspaceId,
          dataset: $.model.dataset,
          config: $.model.config,
        }).pipe(Command.asNoop),
      ).send(
        ToastProvider,
        toastSuccess(`insights-save-${$.model.dataset}`, t("analytics.rail.savedDefault")),
      ),

    ResetDefault: ($) => {
      const def = defaultConfigForDataset($.model.dataset);
      return $.evolve({
        config: def,
        sortBy: isDateSlice(def.slice) ? "slice" : "total",
        sortDir: "desc",
        selectedSlice: null,
        selectedSegment: null,
        menuOpen: false,
      })
        .run(
          ResetInsightsConfigCommand.make({
            workspaceId: $.props.workspaceId,
            dataset: $.model.dataset,
          }).pipe(Command.asNoop),
        )
        .send(
          ToastProvider,
          toastSuccess(`insights-reset-${$.model.dataset}`, t("analytics.rail.resetDone")),
        );
    },

    CopiedLink: ($) => {
      const href = globalThis.location?.href ?? "";
      return $.evolve({ menuOpen: false }).run(
        CopyTextCommand.make({ text: href, kind: "link" }).pipe(
          Command.map((kind) => AnalyticsScreenMsg.CopySettled({ kind })),
        ),
      );
    },

    CopiedMarkdown: ($, { markdown }) =>
      $.evolve({ menuOpen: false }).run(
        CopyTextCommand.make({ text: markdown, kind: "markdown" }).pipe(
          Command.map((kind) => AnalyticsScreenMsg.CopySettled({ kind })),
        ),
      ),

    ExportedCsv: ($, { csv }) =>
      $.evolve({ menuOpen: false }).run(
        ExportCsvCommand.make({
          csv,
          filename: `peal-analytics-${$.model.dataset}.csv`,
        }).pipe(Command.map(() => AnalyticsScreenMsg.CsvSettled())),
      ),

    CopySettled: ($, { kind }) =>
      $.send(
        ToastProvider,
        toastSuccess(
          `insights-copy-${kind}`,
          kind === "link" ? t("analytics.export.copiedLink") : t("analytics.export.copiedMarkdown"),
        ),
      ),

    CsvSettled: ($) =>
      $.send(ToastProvider, toastSuccess("insights-csv", t("analytics.export.exportedCsv"))),

    OpenedPost: ($, { postId }) =>
      $.run(
        Router.push(
          AppRoute,
          AppRoute.WorkspacePosts({
            params: { workspace: $.props.workspace },
            search: { filter: `post:is:${postId}` },
          }),
        ).pipe(Command.asNoop),
      ),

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
        : next.emit(AnalyticsScreenEvents.WorkspaceRevoked({ workspaceId: $.props.workspaceId }));
    },

    PermissionDenied: ($) => $.evolve({ errorBanner: t("analytics.error.permission") }),

    QueryRecovered: ($) =>
      $.model.handledDenial === null ? $.model : $.evolve({ handledDenial: null }),

    DismissedError: ($) => $.evolve({ errorBanner: null }),

    ChildWorkspaceRevoked: ($, { workspaceId }) =>
      $.emit(AnalyticsScreenEvents.WorkspaceRevoked({ workspaceId })),
  },
  view: (h, model) => {
    const compared = Option.getOrUndefined(AsyncResult.value(h.queries.comparison));
    const daysVal = Option.getOrUndefined(AsyncResult.value(h.queries.days));
    const postsVal = Option.getOrUndefined(AsyncResult.value(h.queries.posts));
    const dayRows = daysVal?.days ?? EMPTY_DAYS;
    const postRows = postsVal?.posts ?? EMPTY_POSTS;
    const rosterSnap = Option.getOrUndefined(AsyncResult.value(h.queries.roster));
    const rosterState =
      rosterSnap === undefined ? undefined : Option.getOrUndefined(rosterSnap.state);
    const roster: Readonly<Record<string, RosterEntry>> = rosterState?.accounts ?? EMPTY_ROSTER;
    const rosterMap = buildRosterSummaryMap(roster);

    const allAccounts = compared?.current.socialAccounts ?? EMPTY_ACCOUNTS;
    const allPreviousAccounts = compared?.previous.socialAccounts ?? EMPTY_ACCOUNTS;
    const previousKept = compared?.previousKept ?? false;

    const rangeWindow = utcDayRangeFor(model.anchorMs, model.range);
    const facetViews = buildAnalyticsFilterFacets(allAccounts, roster, model.range);

    const accountFilterRules = model.rules.filter(
      (r) => r.facet === "channel" || r.facet === "platform",
    );
    const applyFacets = accountFilterFacetsForApply(allAccounts, roster);
    const filteredAccounts = applyFilters(allAccounts, accountFilterRules, applyFacets);
    const filteredPreviousAccounts = applyFilters(
      allPreviousAccounts,
      accountFilterRules,
      applyFacets,
    );
    const allowedAccountIds = new Set(filteredAccounts.map((a) => a.socialAccountId));
    const allowedAccountIdsList = accountFilterRules.length === 0 ? null : [...allowedAccountIds];

    const platformRule = model.rules.find((r) => r.facet === "platform" && r.operator === "is");
    const allowedPlatformsList = platformRule === undefined ? null : [...platformRule.values];

    const filteredDays =
      accountFilterRules.length === 0
        ? dayRows
        : dayRows.filter((row) => allowedAccountIds.has(row.socialAccountId));
    const filteredPosts =
      accountFilterRules.length === 0
        ? postRows
        : postRows.filter((row) => allowedAccountIds.has(row.socialAccountId));

    const singleFilteredAccountId =
      accountFilterRules.length > 0 && filteredAccounts.length === 1
        ? (filteredAccounts[0]?.socialAccountId ?? null)
        : null;

    const loadFailed = AsyncResult.isFailure(h.queries.comparison) && compared === undefined;
    const alertText = model.errorBanner ?? (loadFailed ? t("analytics.error.load") : null);
    const isCustomized = !isConfigDefault(model.dataset, model.config);

    const sharedPaneHandlers = {
      Hovered: ({
        sliceKey,
        segmentKey,
      }: {
        readonly sliceKey: string | null;
        readonly segmentKey: string | null;
      }) => AnalyticsScreenMsg.HoveredCell({ sliceKey, segmentKey }),
      Selected: ({
        sliceKey,
        segmentKey,
      }: {
        readonly sliceKey: string;
        readonly segmentKey: string | null;
      }) => AnalyticsScreenMsg.SelectedCell({ sliceKey, segmentKey }),
      ClearedSelection: () => AnalyticsScreenMsg.ClearedSelection(),
      Sorted: ({ column }: { readonly column: string }) =>
        AnalyticsScreenMsg.SortedTable({ column }),
      SetMenuOpen: ({ open }: { readonly open: boolean }) =>
        AnalyticsScreenMsg.SetMenuOpen({ open }),
      CopiedLink: () => AnalyticsScreenMsg.CopiedLink(),
      CopiedMarkdown: ({ markdown }: { readonly markdown: string }) =>
        AnalyticsScreenMsg.CopiedMarkdown({ markdown }),
      ExportedCsv: ({ csv }: { readonly csv: string }) => AnalyticsScreenMsg.ExportedCsv({ csv }),
      ChangedMeasure: ({ value }: { readonly value: string }) =>
        AnalyticsScreenMsg.ChangedMeasure({ value }),
      ChangedSlice: ({ value }: { readonly value: string }) =>
        AnalyticsScreenMsg.ChangedSlice({ value }),
      ChangedGranularity: ({ value }: { readonly value: string }) =>
        AnalyticsScreenMsg.ChangedGranularity({ value }),
      ChangedSegment: ({ value }: { readonly value: string }) =>
        AnalyticsScreenMsg.ChangedSegment({ value }),
      ToggledAggregation: ({ value }: { readonly value: string }) =>
        AnalyticsScreenMsg.ToggledAggregation({ value }),
      ChangedChartStyle: ({ value }: { readonly value: string }) =>
        AnalyticsScreenMsg.ChangedChartStyle({ value }),
      ToggledHideEmpty: ({ checked }: { readonly checked: boolean }) =>
        AnalyticsScreenMsg.ToggledHideEmpty({ checked }),
      ToggledLogScale: ({ checked }: { readonly checked: boolean }) =>
        AnalyticsScreenMsg.ToggledLogScale({ checked }),
      ChangedColorMode: ({ value }: { readonly value: string }) =>
        AnalyticsScreenMsg.ChangedColorMode({ value }),
      SavedDefault: () => AnalyticsScreenMsg.SavedDefault(),
      ResetDefault: () => AnalyticsScreenMsg.ResetDefault(),
      WorkspaceRevoked: ({ workspaceId }: { readonly workspaceId: WorkspaceId }) =>
        AnalyticsScreenMsg.ChildWorkspaceRevoked({ workspaceId }),
    };

    const renderBody = () => {
      if (model.dataset === "inbox") {
        return InboxInsightsPane(h, {
          key: `insights-inbox-${h.props.workspaceId}`,
          props: {
            workspaceId: h.props.workspaceId,
            config: model.config,
            isCustomized,
            sortBy: model.sortBy,
            sortDir: model.sortDir,
            hoveredSlice: model.hoveredSlice,
            hoveredSegment: model.hoveredSegment,
            selectedSlice: model.selectedSlice,
            selectedSegment: model.selectedSegment,
            menuOpen: model.menuOpen,
            allowedAccountIds: allowedAccountIdsList,
            allowedPlatforms: allowedPlatformsList,
            roster: rosterMap,
          },
          onEmit: sharedPaneHandlers,
        });
      }

      if (model.dataset === "short-links") {
        return ShortLinksInsightsPane(h, {
          key: `insights-short-links-${h.props.workspaceId}`,
          props: {
            workspaceId: h.props.workspaceId,
            from: rangeWindow.from,
            to: rangeWindow.to,
            selectedAccountId: singleFilteredAccountId,
            config: model.config,
            isCustomized,
            sortBy: model.sortBy,
            sortDir: model.sortDir,
            hoveredSlice: model.hoveredSlice,
            hoveredSegment: model.hoveredSegment,
            selectedSlice: model.selectedSlice,
            selectedSegment: model.selectedSegment,
            menuOpen: model.menuOpen,
            allowedAccountIds: allowedAccountIdsList,
            roster: rosterMap,
          },
          onEmit: sharedPaneHandlers,
        });
      }

      const loadingInitial =
        h.queries.comparison._tag === "Initial" &&
        h.queries.comparison.waiting &&
        compared === undefined;
      const hasPublishingData = allAccounts.length > 0 || dayRows.length > 0 || postRows.length > 0;

      const pivot =
        model.dataset === "audience"
          ? buildAudiencePivot(filteredDays, roster, model.config, model.sortBy, model.sortDir)
          : buildPostsPivot(
              filteredPosts,
              filteredAccounts,
              roster,
              model.config,
              model.sortBy,
              model.sortDir,
            );
      const drill = resolveDrilldown(pivot, model.selectedSlice, model.selectedSegment);

      const drillPosts =
        drill === null || model.dataset !== "posts"
          ? EMPTY_POSTS
          : filteredPosts.filter((row) => drill.recordIds.has(row.targetId));
      const drillDays =
        drill === null || model.dataset !== "audience"
          ? EMPTY_DAYS
          : filteredDays.filter((row) => drill.recordIds.has(`${row.socialAccountId}::${row.day}`));

      const heroDelta =
        drill === null && !pivot.isPercent
          ? formatPeriodDelta(
              pivot.heroTotal,
              previousTotalForMeasure(model.config.measure, filteredPreviousAccounts),
              previousKept,
            )
          : null;

      return InsightsWorkbench(h, {
        dataset: model.dataset,
        config: model.config,
        isCustomized,
        pivot,
        heroFormatted: drill?.subsetFormatted ?? pivot.heroFormatted,
        heroUnit: drill?.subsetUnit ?? pivot.unitLabel,
        heroDelta,
        sortBy: model.sortBy,
        sortDir: model.sortDir,
        hoveredSlice: model.hoveredSlice,
        hoveredSegment: model.hoveredSegment,
        selectedSlice: model.selectedSlice,
        selectedSegment: model.selectedSegment,
        menuOpen: model.menuOpen,
        drilldown: drill?.header ?? null,
        drillPosts,
        drillDays,
        drillThreads: EMPTY_THREADS,
        drillLinks: EMPTY_LINKS,
        inspectedShortLinkCode: null,
        roster: rosterMap,
        loading: loadingInitial,
        emptyWorkspace:
          !loadingInitial && !loadFailed && model.errorBanner === null && !hasPublishingData,
        onHover: (sliceKey, segmentKey) => AnalyticsScreenMsg.HoveredCell({ sliceKey, segmentKey }),
        onSelect: (sliceKey, segmentKey) =>
          AnalyticsScreenMsg.SelectedCell({ sliceKey, segmentKey }),
        onClearSelection: AnalyticsScreenMsg.ClearedSelection(),
        onSort: (column) => AnalyticsScreenMsg.SortedTable({ column }),
        onSetMenuOpen: (open) => AnalyticsScreenMsg.SetMenuOpen({ open }),
        onCopyLink: AnalyticsScreenMsg.CopiedLink(),
        onCopyMarkdown: (markdown) => AnalyticsScreenMsg.CopiedMarkdown({ markdown }),
        onExportCsv: (csv) => AnalyticsScreenMsg.ExportedCsv({ csv }),
        onChangeMeasure: (value) => AnalyticsScreenMsg.ChangedMeasure({ value }),
        onChangeSlice: (value) => AnalyticsScreenMsg.ChangedSlice({ value }),
        onChangeGranularity: (value) => AnalyticsScreenMsg.ChangedGranularity({ value }),
        onChangeSegment: (value) => AnalyticsScreenMsg.ChangedSegment({ value }),
        onToggleAggregation: (value) => AnalyticsScreenMsg.ToggledAggregation({ value }),
        onChangeChartStyle: (value) => AnalyticsScreenMsg.ChangedChartStyle({ value }),
        onToggleHideEmpty: (checked) => AnalyticsScreenMsg.ToggledHideEmpty({ checked }),
        onToggleLogScale: (checked) => AnalyticsScreenMsg.ToggledLogScale({ checked }),
        onChangeColorMode: (value) => AnalyticsScreenMsg.ChangedColorMode({ value }),
        onSaveDefault: AnalyticsScreenMsg.SavedDefault(),
        onResetDefault: AnalyticsScreenMsg.ResetDefault(),
        onOpenPost: (postId: PostId) => AnalyticsScreenMsg.OpenedPost({ postId }),
        onInspectShortLink: () => AnalyticsScreenMsg.ClearedSelection(),
      });
    };

    return h.div.class("flex h-full min-h-0 flex-1 flex-col bg-canvas").children(
      UrlSearchSync(h, {
        key: `analytics-url-sync-${h.props.initialView ?? "default"}-${h.props.initialFilter ?? ""}`,
        props: {
          view: h.props.initialView ?? null,
          filter: h.props.initialFilter ?? null,
        },
        onEmit: {
          Changed: ({ view, filter }) => AnalyticsScreenMsg.SyncedExternalSearch({ view, filter }),
        },
      }),
      CollectionHeader(h, {
        title: t("analytics.title"),
        tabs: analyticsDatasetTabs,
        activeTab: model.dataset,
        onSelectTab: (id) => {
          const decoded = Schema.decodeUnknownOption(AnalyticsDatasetSchema)(id);
          return Option.isSome(decoded)
            ? AnalyticsScreenMsg.SelectedDataset({ dataset: decoded.value })
            : AnalyticsScreenMsg.SelectedDataset({ dataset: "posts" });
        },
        filterControl: FilterMenuPopover(h, {
          key: "analytics-filter-popover",
          props: {
            open: model.filterOpen,
            facets: [...facetViews],
            rules: [...model.rules],
            triggerMode: "header",
          },
          onEmit: {
            RequestedOpen: () => AnalyticsScreenMsg.SetFilterOpen({ open: true }),
            RequestedClose: () => AnalyticsScreenMsg.SetFilterOpen({ open: false }),
            ToggledValue: ({ facet, value }) =>
              AnalyticsScreenMsg.ToggledFilterValue({ facet, value }),
          },
        }),
      }),
      AlertBanner(h, {
        key: "analytics-screen-alert",
        message: alertText,
        onDismiss: model.errorBanner === null ? undefined : AnalyticsScreenMsg.DismissedError(),
        class: "mx-4 mt-2",
      }),
      ActiveFilterCard(h, {
        key: "analytics-active-filters",
        props: { facets: [...facetViews], rules: [...model.rules] },
        onEmit: {
          ToggledOperator: ({ facet }) => AnalyticsScreenMsg.ToggledFilterOperator({ facet }),
          ToggledValue: ({ facet, value }) =>
            AnalyticsScreenMsg.ToggledFilterValue({ facet, value }),
          RemovedFacet: ({ facet }) => AnalyticsScreenMsg.RemovedFilterFacet({ facet }),
          ClearedAll: () => AnalyticsScreenMsg.ClearedFilters(),
        },
      }),
      renderBody(),
    );
  },
});
