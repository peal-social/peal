import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, Router, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { Plus, RotateCcw } from "lucide";
import type {
  PostRow,
  SocialAccountDayRow,
  SocialAccountLine,
} from "peal-domain-analytics/Snapshots";
import type { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import { CollectionHeader } from "#collection/CollectionHeader";
import { DisplayPopover } from "#collection/DisplayPopover";
import { ActiveFilterCard, FilterMenuPopover, type FilterFacetView } from "#collection/FilterBar";
import {
  type CollectionDisplay,
  CollectionDisplaySchema,
  type FilterRule,
  FilterRuleSchema,
  applyFilters,
  removeFilterFacet,
  serializeFilters,
  toggleArrayValue,
  toggleFilterOperator,
  toggleFilterValue,
} from "#collection/model";
import { SplitInspector } from "#collection/SplitInspector";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { channelSummaryOf, platformMetaOf } from "#lib/platforms";
import { UrlSearchSync } from "#lib/url-search-sync";
import { AppRoute } from "#routes";
import { AnalyticsUI, SocialAccountsUI } from "#sync/domain";
import { DenialTagSchema, extractQueryDenialTag, isRejectionQueryCause } from "#sync/refusals";
import { Button } from "#ui/button";
import { Empty } from "#ui/empty";
import { EmptyAnalyticsIllustration } from "#ui/empty-illustrations";
import { AlertBanner } from "#ui/feedback";
import {
  type WidgetColSpan,
  WidgetColSpanSchema,
  type WidgetRowSpan,
  WidgetRowSpanSchema,
} from "#ui/resize-handle";
import { ToastProvider, toastSuccess } from "#ui/toast";
import { AddChartDialog } from "./analytics/AddChartDialog.ts";
import { ChartWidgetCard } from "./analytics/ChartWidgetCard.ts";
import {
  AnalyticsChartMetricSchema,
  type AnalyticsWidget,
  AnalyticsWidgetSchema,
  PersistAnalyticsDashboardCommand,
  defaultDashboardWidgets,
  isDefaultDashboard,
  readStoredDashboard,
  reorderWidgets,
  validMetricsForDimension,
} from "./analytics/dashboard.ts";
import {
  type AnalyticsViewTab,
  AnalyticsViewTabSchema,
  type RangeKey,
  RangeKeySchema,
  buildRosterSummaryMap,
  isRangeKey,
  parseAnalyticsUrlFilters,
  parseAnalyticsView,
  rangeFromFilterRules,
  rangeTabs,
  shortLinkPath,
  utcDayRangeFor,
} from "./analytics/shared.ts";
import {
  type SelectedShortLink,
  SelectedShortLinkSchema,
  ShortLinkClicksInspector,
} from "./analytics/ShortLinksTab.ts";

export { formatPeriodDelta } from "./analytics/shared.ts";

const EMPTY_ACCOUNTS: ReadonlyArray<SocialAccountLine> = [];
const EMPTY_DAYS: ReadonlyArray<SocialAccountDayRow> = [];
const EMPTY_POSTS: ReadonlyArray<PostRow> = [];
const EMPTY_ROSTER: Readonly<Record<string, RosterEntry>> = {};

const DEFAULT_DISPLAY: CollectionDisplay = {
  layout: "board",
  groupBy: "none",
  orderBy: "impressions",
  orderDirection: "desc",
  showEmptyGroups: false,
  properties: ["sparklines"],
};

const analyticsViewTabs: ReadonlyArray<{ readonly id: AnalyticsViewTab; readonly label: string }> =
  [
    { id: "overview", label: t("analytics.tab.overview") },
    { id: "posting", label: t("analytics.tab.posting") },
    { id: "inbox", label: t("analytics.tab.inbox") },
    { id: "short-links", label: t("analytics.tab.shortLinks") },
  ];

const analyticsPropertyOptions = [{ id: "sparklines", label: t("analytics.prop.sparklines") }];

const AnalyticsScreenProps = Schema.Struct({
  workspace: Schema.String,
  workspaceId: WorkspaceId,
  initialView: Schema.optionalKey(Schema.String),
  initialFilter: Schema.optionalKey(Schema.String),
});

const AnalyticsScreenModel = Schema.Struct({
  tab: AnalyticsViewTabSchema,
  range: RangeKeySchema,
  anchorMs: Schema.Finite,
  rules: Schema.Array(FilterRuleSchema),
  display: CollectionDisplaySchema,
  widgets: Schema.Array(AnalyticsWidgetSchema),
  nextWidgetSeq: Schema.Int,
  filterOpen: Schema.Boolean,
  displayOpen: Schema.Boolean,
  addChartOpen: Schema.Boolean,
  editingWidgetId: Schema.NullOr(Schema.String),
  openFilterWidgetId: Schema.NullOr(Schema.String),
  openMenuWidgetId: Schema.NullOr(Schema.String),
  renamingWidgetId: Schema.NullOr(Schema.String),
  renameDraft: Schema.String,
  selectedShortLink: Schema.NullOr(SelectedShortLinkSchema),
  errorBanner: Schema.NullOr(Schema.String),
  handledDenial: Schema.NullOr(DenialTagSchema),
});

const AnalyticsScreenMsg = UiSchema.TaggedEnum({
  SyncedExternalSearch: {
    view: Schema.NullOr(Schema.String),
    filter: Schema.NullOr(Schema.String),
  },
  SelectedTab: { tab: AnalyticsViewTabSchema },
  SetFilterOpen: { open: Schema.Boolean },
  SetDisplayOpen: { open: Schema.Boolean },
  ToggledFilterValue: { facet: Schema.String, value: Schema.String },
  ToggledFilterOperator: { facet: Schema.String },
  RemovedFilterFacet: { facet: Schema.String },
  ClearedFilters: {},
  ToggledProperty: { property: Schema.String },
  SetAddChartOpen: { open: Schema.Boolean },
  StartedConfigureWidget: { id: Schema.String },
  AddedWidget: { widget: AnalyticsWidgetSchema },
  UpdatedWidget: { widget: AnalyticsWidgetSchema },
  DuplicatedWidget: { id: Schema.String },
  RemovedWidget: { id: Schema.String },
  SortedWidgetTable: { id: Schema.String, column: Schema.String },
  ResizedWidget: {
    id: Schema.String,
    colSpan: WidgetColSpanSchema,
    rowSpan: WidgetRowSpanSchema,
    commit: Schema.Boolean,
  },
  ReorderedWidget: {
    sourceId: Schema.String,
    targetIndex: Schema.Int,
    commit: Schema.Boolean,
  },
  SetWidgetFilterOpen: { id: Schema.String, open: Schema.Boolean },
  ToggledWidgetFilter: { id: Schema.String, facet: Schema.String, value: Schema.String },
  SetWidgetMenuOpen: { id: Schema.String, open: Schema.Boolean },
  StartedRenameWidget: { id: Schema.String, currentTitle: Schema.String },
  UpdatedRenameDraft: { value: Schema.String },
  CommittedRenameWidget: { id: Schema.String },
  CancelledRenameWidget: {},
  ResetWidgets: {},
  SelectedShortLink: { link: Schema.NullOr(SelectedShortLinkSchema) },
  OpenedPost: { postId: Schema.String },
  DetectedDenial: { tag: DenialTagSchema },
  PermissionDenied: {},
  QueryRecovered: {},
  DismissedError: {},
  ShortLinksWorkspaceRevoked: { workspaceId: WorkspaceId },
});

const AnalyticsScreenEvents = UiSchema.TaggedEnum({
  WorkspaceRevoked: { workspaceId: WorkspaceId },
});

const replaceAnalyticsUrl = (
  workspace: string,
  tab: AnalyticsViewTab,
  rules: ReadonlyArray<FilterRule>,
) => {
  const filter = serializeFilters(rules);
  const search = {
    ...(tab === "overview" ? {} : { view: tab }),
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

const clearWidgetFilterValue = (widget: AnalyticsWidget): AnalyticsWidget => ({
  id: widget.id,
  title: widget.title,
  kind: widget.kind,
  dimension: widget.dimension,
  metric: widget.metric,
  colSpan: widget.colSpan,
  rowSpan: widget.rowSpan,
  channelId: widget.channelId,
  platform: widget.platform,
  ...(widget.sortBy === undefined ? {} : { sortBy: widget.sortBy }),
  ...(widget.sortDir === undefined ? {} : { sortDir: widget.sortDir }),
});

const updateWidgetFromFilter = (
  widget: AnalyticsWidget,
  facet: string,
  value: string,
): AnalyticsWidget => {
  if (facet === "metric") {
    const decoded = Schema.decodeUnknownOption(AnalyticsChartMetricSchema)(value);
    if (
      Option.isSome(decoded) &&
      validMetricsForDimension(widget.dimension).includes(decoded.value)
    ) {
      return { ...widget, metric: decoded.value };
    }
  }
  if (
    (facet === "state" && widget.dimension === "inbox" && widget.kind === "table") ||
    (facet === "status" && widget.dimension === "short-links" && widget.kind === "table")
  ) {
    return widget.filterValue === value
      ? clearWidgetFilterValue(widget)
      : { ...widget, filterValue: value };
  }
  return widget;
};

const defaultTableSortColumn = (widget: AnalyticsWidget): string => {
  if (widget.dimension === "inbox") {
    return "lastActivity";
  }
  if (widget.dimension === "short-links") {
    return "clicks";
  }
  return "impressions";
};

const toggleWidgetTableSort = (widget: AnalyticsWidget, column: string): AnalyticsWidget => {
  const currentCol = widget.sortBy ?? defaultTableSortColumn(widget);
  const currentDir = widget.sortDir ?? "desc";
  const nextDir = currentCol === column && currentDir === "desc" ? "asc" : "desc";
  return { ...widget, sortBy: column, sortDir: nextDir };
};

/**
 * Customizable Analytics dashboard with four default views (`Overview`,
 * `Posting`, `Inbox`, and `Short links`), per-view widget customization,
 * calibrated 8-direction resize, silky pointer drag-to-reorder, per-widget
 * filters, and URL-shareable Date / Platform / Account filters.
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
    const storedWidgets = readStoredDashboard(props.workspaceId, parsedView.tab);
    return {
      tab: parsedView.tab,
      range: initialRange,
      anchorMs: DateTime.toEpochMillis(DateTime.nowUnsafe()),
      rules: syncRangeRule(parsedRules, initialRange),
      display: DEFAULT_DISPLAY,
      widgets: [...storedWidgets],
      nextWidgetSeq: storedWidgets.length + 1,
      filterOpen: false,
      displayOpen: false,
      addChartOpen: false,
      editingWidgetId: null,
      openFilterWidgetId: null,
      openMenuWidgetId: null,
      renamingWidgetId: null,
      renameDraft: "",
      selectedShortLink: null,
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
        {
          key: "v",
          message: AnalyticsScreenMsg.SetDisplayOpen({ open: !model.displayOpen }),
        },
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
      const tabChanged = $.model.tab !== parsedView.tab;
      if (!tabChanged && $.model.range === nextRange && currentSerialized === nextSerialized) {
        return $.model;
      }
      const nextWidgets = tabChanged
        ? [...readStoredDashboard($.props.workspaceId, parsedView.tab)]
        : $.model.widgets;
      return $.evolve({
        tab: parsedView.tab,
        range: nextRange,
        rules: nextRules,
        widgets: nextWidgets,
        nextWidgetSeq: tabChanged ? nextWidgets.length + 1 : $.model.nextWidgetSeq,
        ...(tabChanged
          ? {
              editingWidgetId: null,
              openFilterWidgetId: null,
              openMenuWidgetId: null,
              renamingWidgetId: null,
              selectedShortLink: null,
            }
          : {}),
      });
    },

    SelectedTab: ($, { tab }) => {
      if ($.model.tab === tab) {
        return $.model;
      }
      const nextWidgets = [...readStoredDashboard($.props.workspaceId, tab)];
      return $.evolve({
        tab,
        widgets: nextWidgets,
        nextWidgetSeq: nextWidgets.length + 1,
        editingWidgetId: null,
        openFilterWidgetId: null,
        openMenuWidgetId: null,
        renamingWidgetId: null,
        selectedShortLink: null,
        errorBanner: null,
      }).run(replaceAnalyticsUrl($.props.workspace, tab, $.model.rules));
    },

    SetFilterOpen: ($, { open }) =>
      $.evolve({
        filterOpen: open,
        ...(open ? { displayOpen: false, openMenuWidgetId: null, openFilterWidgetId: null } : {}),
      }),

    SetDisplayOpen: ($, { open }) =>
      $.evolve({
        displayOpen: open,
        ...(open ? { filterOpen: false, openMenuWidgetId: null, openFilterWidgetId: null } : {}),
      }),

    ToggledFilterValue: ($, { facet, value }) => {
      const next = toggleAnalyticsFilter($.model.rules, facet, value);
      return $.evolve({ rules: next.rules, range: next.range, errorBanner: null }).run(
        replaceAnalyticsUrl($.props.workspace, $.model.tab, next.rules),
      );
    },

    ToggledFilterOperator: ($, { facet }) => {
      if (facet === "range") {
        return $.model;
      }
      const nextRules = toggleFilterOperator($.model.rules, facet);
      return $.evolve({ rules: nextRules }).run(
        replaceAnalyticsUrl($.props.workspace, $.model.tab, nextRules),
      );
    },

    RemovedFilterFacet: ($, { facet }) => {
      const nextRules = removeFilterFacet($.model.rules, facet);
      const nextRange = rangeFromFilterRules(nextRules, "30d");
      return $.evolve({ rules: nextRules, range: nextRange }).run(
        replaceAnalyticsUrl($.props.workspace, $.model.tab, nextRules),
      );
    },

    ClearedFilters: ($) =>
      $.evolve({ rules: [], range: "30d" }).run(
        replaceAnalyticsUrl($.props.workspace, $.model.tab, []),
      ),

    ToggledProperty: ($, { property }) =>
      $.evolve({
        display: {
          ...$.model.display,
          properties: toggleArrayValue($.model.display.properties, property),
        },
      }),

    SetAddChartOpen: ($, { open }) =>
      $.evolve({
        addChartOpen: open,
        editingWidgetId: null,
        ...(open ? { filterOpen: false, displayOpen: false, openMenuWidgetId: null } : {}),
      }),

    StartedConfigureWidget: ($, { id }) =>
      $.evolve({
        addChartOpen: true,
        editingWidgetId: id,
        filterOpen: false,
        displayOpen: false,
        openMenuWidgetId: null,
        openFilterWidgetId: null,
      }),

    AddedWidget: ($, { widget }) => {
      const nextWidgets = [...$.model.widgets, widget];
      return $.evolve({
        widgets: nextWidgets,
        nextWidgetSeq: $.model.nextWidgetSeq + 1,
        addChartOpen: false,
        editingWidgetId: null,
      })
        .run(
          PersistAnalyticsDashboardCommand.make({
            workspaceId: $.props.workspaceId,
            view: $.model.tab,
            widgets: nextWidgets,
          }).pipe(Command.asNoop),
        )
        .send(ToastProvider, toastSuccess(`widget-add-${widget.id}`, t("analytics.widget.added")));
    },

    UpdatedWidget: ($, { widget }) => {
      const nextWidgets = $.model.widgets.map((w) => (w.id === widget.id ? widget : w));
      return $.evolve({
        widgets: nextWidgets,
        addChartOpen: false,
        editingWidgetId: null,
      })
        .run(
          PersistAnalyticsDashboardCommand.make({
            workspaceId: $.props.workspaceId,
            view: $.model.tab,
            widgets: nextWidgets,
          }).pipe(Command.asNoop),
        )
        .send(
          ToastProvider,
          toastSuccess(`widget-update-${widget.id}`, t("analytics.widget.updated")),
        );
    },

    DuplicatedWidget: ($, { id }) => {
      const idx = $.model.widgets.findIndex((w) => w.id === id);
      const source = idx >= 0 ? $.model.widgets[idx] : undefined;
      if (source === undefined) {
        return $.model;
      }
      const copyId = `widget-${$.model.nextWidgetSeq}`;
      const copy: AnalyticsWidget = {
        ...source,
        id: copyId,
        title: `${source.title} (copy)`,
      };
      const nextWidgets = [
        ...$.model.widgets.slice(0, idx + 1),
        copy,
        ...$.model.widgets.slice(idx + 1),
      ];
      return $.evolve({
        widgets: nextWidgets,
        nextWidgetSeq: $.model.nextWidgetSeq + 1,
        openMenuWidgetId: null,
      })
        .run(
          PersistAnalyticsDashboardCommand.make({
            workspaceId: $.props.workspaceId,
            view: $.model.tab,
            widgets: nextWidgets,
          }).pipe(Command.asNoop),
        )
        .send(
          ToastProvider,
          toastSuccess(`widget-dup-${copyId}`, t("analytics.widget.duplicated")),
        );
    },

    RemovedWidget: ($, { id }) => {
      const nextWidgets = $.model.widgets.filter((w) => w.id !== id);
      return $.evolve({
        widgets: nextWidgets,
        editingWidgetId: $.model.editingWidgetId === id ? null : $.model.editingWidgetId,
        openMenuWidgetId: $.model.openMenuWidgetId === id ? null : $.model.openMenuWidgetId,
        openFilterWidgetId: $.model.openFilterWidgetId === id ? null : $.model.openFilterWidgetId,
        renamingWidgetId: $.model.renamingWidgetId === id ? null : $.model.renamingWidgetId,
      })
        .run(
          PersistAnalyticsDashboardCommand.make({
            workspaceId: $.props.workspaceId,
            view: $.model.tab,
            widgets: nextWidgets,
          }).pipe(Command.asNoop),
        )
        .send(ToastProvider, toastSuccess(`widget-rm-${id}`, t("analytics.widget.removed")));
    },

    SortedWidgetTable: ($, { id, column }) => {
      const nextWidgets = $.model.widgets.map((w) =>
        w.id === id ? toggleWidgetTableSort(w, column) : w,
      );
      return $.evolve({ widgets: nextWidgets }).run(
        PersistAnalyticsDashboardCommand.make({
          workspaceId: $.props.workspaceId,
          view: $.model.tab,
          widgets: nextWidgets,
        }).pipe(Command.asNoop),
      );
    },

    ResizedWidget: ($, { id, colSpan, rowSpan, commit }) => {
      const target = $.model.widgets.find((w) => w.id === id);
      if (target === undefined) {
        return $.model;
      }
      if (!commit && target.colSpan === colSpan && target.rowSpan === rowSpan) {
        return $.model;
      }
      const nextWidgets = $.model.widgets.map((w) =>
        w.id === id ? { ...w, colSpan, rowSpan } : w,
      );
      const next = $.evolve({ widgets: nextWidgets });
      return commit
        ? next.run(
            PersistAnalyticsDashboardCommand.make({
              workspaceId: $.props.workspaceId,
              view: $.model.tab,
              widgets: nextWidgets,
            }).pipe(Command.asNoop),
          )
        : next;
    },

    ReorderedWidget: ($, { sourceId, targetIndex, commit }) => {
      const nextWidgets = [...reorderWidgets($.model.widgets, sourceId, targetIndex)];
      const next = $.evolve({ widgets: nextWidgets });
      return commit
        ? next.run(
            PersistAnalyticsDashboardCommand.make({
              workspaceId: $.props.workspaceId,
              view: $.model.tab,
              widgets: nextWidgets,
            }).pipe(Command.asNoop),
          )
        : next;
    },

    SetWidgetFilterOpen: ($, { id, open }) => {
      let nextFilterId = $.model.openFilterWidgetId;
      if (open) {
        nextFilterId = id;
      } else if (nextFilterId === id) {
        nextFilterId = null;
      }
      return $.evolve({
        openFilterWidgetId: nextFilterId,
        ...(open ? { filterOpen: false, displayOpen: false, openMenuWidgetId: null } : {}),
      });
    },

    ToggledWidgetFilter: ($, { id, facet, value }) => {
      const nextWidgets = $.model.widgets.map((w) =>
        w.id === id ? updateWidgetFromFilter(w, facet, value) : w,
      );
      return $.evolve({ widgets: nextWidgets }).run(
        PersistAnalyticsDashboardCommand.make({
          workspaceId: $.props.workspaceId,
          view: $.model.tab,
          widgets: nextWidgets,
        }).pipe(Command.asNoop),
      );
    },

    SetWidgetMenuOpen: ($, { id, open }) => {
      let nextMenuId = $.model.openMenuWidgetId;
      if (open) {
        nextMenuId = id;
      } else if (nextMenuId === id) {
        nextMenuId = null;
      }
      return $.evolve({
        openMenuWidgetId: nextMenuId,
        ...(open ? { filterOpen: false, displayOpen: false, openFilterWidgetId: null } : {}),
      });
    },

    StartedRenameWidget: ($, { id, currentTitle }) =>
      $.evolve({
        openMenuWidgetId: null,
        renamingWidgetId: id,
        renameDraft: currentTitle,
      }),

    UpdatedRenameDraft: ($, { value }) => $.evolve({ renameDraft: value }),

    CommittedRenameWidget: ($, { id }) => {
      const trimmed = $.model.renameDraft.trim();
      if (trimmed.length === 0) {
        return $.evolve({ renamingWidgetId: null, renameDraft: "" });
      }
      const nextWidgets = $.model.widgets.map((w) => (w.id === id ? { ...w, title: trimmed } : w));
      return $.evolve({
        widgets: nextWidgets,
        renamingWidgetId: null,
        renameDraft: "",
      })
        .run(
          PersistAnalyticsDashboardCommand.make({
            workspaceId: $.props.workspaceId,
            view: $.model.tab,
            widgets: nextWidgets,
          }).pipe(Command.asNoop),
        )
        .send(ToastProvider, toastSuccess(`widget-rename-${id}`, t("analytics.widget.renamed")));
    },

    CancelledRenameWidget: ($) => $.evolve({ renamingWidgetId: null, renameDraft: "" }),

    ResetWidgets: ($) => {
      const nextWidgets = [...defaultDashboardWidgets($.model.tab)];
      return $.evolve({
        widgets: nextWidgets,
        addChartOpen: false,
        editingWidgetId: null,
        openMenuWidgetId: null,
        openFilterWidgetId: null,
        renamingWidgetId: null,
      })
        .run(
          PersistAnalyticsDashboardCommand.make({
            workspaceId: $.props.workspaceId,
            view: $.model.tab,
            widgets: nextWidgets,
          }).pipe(Command.asNoop),
        )
        .send(ToastProvider, toastSuccess("widgets-reset", t("analytics.widget.resetDone")));
    },

    SelectedShortLink: ($, { link }) =>
      $.evolve({
        selectedShortLink:
          link !== null && $.model.selectedShortLink?.code === link.code ? null : link,
      }),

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

    ShortLinksWorkspaceRevoked: ($, { workspaceId }) =>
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
    const platformRule = model.rules.find((r) => r.facet === "platform" && r.operator === "is");
    const globalSinglePlatform =
      platformRule !== undefined && platformRule.values.length === 1
        ? (platformRule.values[0] ?? null)
        : null;

    const showSparklines = model.display.properties.includes("sparklines");
    const requiresPublishingData = model.tab === "overview" || model.tab === "posting";
    const loadingInitial =
      requiresPublishingData &&
      h.queries.comparison._tag === "Initial" &&
      h.queries.comparison.waiting &&
      compared === undefined;
    const loadFailed = AsyncResult.isFailure(h.queries.comparison) && compared === undefined;
    const alertText = model.errorBanner ?? (loadFailed ? t("analytics.error.load") : null);
    const hasPublishingData = allAccounts.length > 0 || dayRows.length > 0 || postRows.length > 0;
    const showEmptyWorkspaceState =
      requiresPublishingData &&
      !loadingInitial &&
      !loadFailed &&
      model.errorBanner === null &&
      !hasPublishingData;
    const isCustomized = !isDefaultDashboard(model.widgets, model.tab);

    const dialogChannels = allAccounts.map((acc) => ({
      id: acc.socialAccountId,
      label: channelSummaryOf(acc.socialAccountId, roster).label,
    }));
    const editingWidget =
      model.editingWidgetId === null
        ? null
        : (model.widgets.find((w) => w.id === model.editingWidgetId) ?? null);

    const selectedShortLink = model.selectedShortLink;
    const selectedShortLinkChannel =
      selectedShortLink === null
        ? null
        : (rosterMap[selectedShortLink.socialAccountId] ?? {
            label: selectedShortLink.socialAccountId.slice(0, 8),
            color: "var(--peal-accent)",
          });

    const primaryContent = h.div
      .class(
        "flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-3 " +
          "pb-[calc(5.5rem+env(safe-area-inset-bottom))] tablet:pb-8",
      )
      .children(
        AlertBanner(h, {
          key: "analytics-overview-alert",
          message: alertText,
          onDismiss: model.errorBanner === null ? undefined : AnalyticsScreenMsg.DismissedError(),
        }),
        loadingInitial &&
          h.div
            .class("py-12 text-center text-xs text-ink-tertiary")
            .children(t("analytics.loading")),
        showEmptyWorkspaceState &&
          h.div
            .class("mx-auto flex w-full max-w-[420px] flex-1 items-center justify-center py-8")
            .children(
              Empty(h, {
                illustration: EmptyAnalyticsIllustration(h),
                title: t("analytics.emptyTitle"),
                description: t("analytics.emptyDescription"),
              }),
            ),
        !loadingInitial &&
          !showEmptyWorkspaceState &&
          model.widgets.length === 0 &&
          h.div
            .class("mx-auto flex w-full max-w-[420px] flex-1 items-center justify-center py-8")
            .children(
              Empty(h, {
                illustration: EmptyAnalyticsIllustration(h),
                title: t("analytics.widget.emptyTitle"),
                description: t("analytics.widget.emptyDescription"),
                action: h.div.class("flex items-center gap-2").children(
                  Button(h, {
                    variant: "default",
                    size: "sm",
                    onPress: AnalyticsScreenMsg.SetAddChartOpen({ open: true }),
                  }).children(icon(h, Plus, { class: "size-3.5" }), t("analytics.addChart")),
                  Button(h, {
                    variant: "secondary",
                    size: "sm",
                    onPress: AnalyticsScreenMsg.ResetWidgets(),
                  }).children(
                    icon(h, RotateCcw, { class: "size-3.5" }),
                    t("analytics.widget.resetDefaults"),
                  ),
                ),
              }),
            ),
        !loadingInitial &&
          !showEmptyWorkspaceState &&
          model.widgets.length > 0 &&
          h.div
            .attr("data-analytics-grid", "true")
            .class(
              "grid grid-cols-1 gap-3 desktop:grid-cols-12 desktop:auto-rows-[minmax(116px,auto)]",
            )
            .children(
              ...model.widgets.map((widget, index) =>
                ChartWidgetCard(h, {
                  widget,
                  index,
                  workspaceId: h.props.workspaceId,
                  from: rangeWindow.from,
                  to: rangeWindow.to,
                  filterOpen: model.openFilterWidgetId === widget.id,
                  menuOpen: model.openMenuWidgetId === widget.id,
                  renaming: model.renamingWidgetId === widget.id,
                  renameDraft: model.renamingWidgetId === widget.id ? model.renameDraft : "",
                  showSparklines,
                  accounts: filteredAccounts,
                  previousAccounts: filteredPreviousAccounts,
                  previousKept,
                  days: filteredDays,
                  posts: filteredPosts,
                  roster,
                  rosterMap,
                  globalSingleAccountId: singleFilteredAccountId,
                  globalSinglePlatform,
                  selectedShortLinkCode: selectedShortLink?.code ?? null,
                  onReorder: (sourceId, targetIndex, commit) =>
                    AnalyticsScreenMsg.ReorderedWidget({ sourceId, targetIndex, commit }),
                  onSetFilterOpen: (open) =>
                    AnalyticsScreenMsg.SetWidgetFilterOpen({ id: widget.id, open }),
                  onToggleWidgetFilter: (facet, value) =>
                    AnalyticsScreenMsg.ToggledWidgetFilter({ id: widget.id, facet, value }),
                  onSortTable: (column) =>
                    AnalyticsScreenMsg.SortedWidgetTable({ id: widget.id, column }),
                  onResize: (colSpan: WidgetColSpan, rowSpan: WidgetRowSpan, commit: boolean) =>
                    AnalyticsScreenMsg.ResizedWidget({ id: widget.id, colSpan, rowSpan, commit }),
                  onSetMenuOpen: (open) =>
                    AnalyticsScreenMsg.SetWidgetMenuOpen({ id: widget.id, open }),
                  onConfigure: AnalyticsScreenMsg.StartedConfigureWidget({ id: widget.id }),
                  onDuplicate: AnalyticsScreenMsg.DuplicatedWidget({ id: widget.id }),
                  onStartRename: AnalyticsScreenMsg.StartedRenameWidget({
                    id: widget.id,
                    currentTitle: widget.title,
                  }),
                  onUpdateRenameDraft: (value) => AnalyticsScreenMsg.UpdatedRenameDraft({ value }),
                  onCommitRename: AnalyticsScreenMsg.CommittedRenameWidget({ id: widget.id }),
                  onCancelRename: AnalyticsScreenMsg.CancelledRenameWidget(),
                  onRemove: AnalyticsScreenMsg.RemovedWidget({ id: widget.id }),
                  onOpenPost: (postId: PostId) => AnalyticsScreenMsg.OpenedPost({ postId }),
                  onSelectShortLink: (link: SelectedShortLink) =>
                    AnalyticsScreenMsg.SelectedShortLink({ link }),
                  onWorkspaceRevoked: (workspaceId) =>
                    AnalyticsScreenMsg.ShortLinksWorkspaceRevoked({ workspaceId }),
                }),
              ),
            ),
      );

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
        tabs: analyticsViewTabs,
        activeTab: model.tab,
        onSelectTab: (id) => {
          const decoded = Schema.decodeUnknownOption(AnalyticsViewTabSchema)(id);
          return Option.isSome(decoded)
            ? AnalyticsScreenMsg.SelectedTab({ tab: decoded.value })
            : AnalyticsScreenMsg.SelectedTab({ tab: "overview" });
        },
        primaryAction: {
          label: t("analytics.addChart"),
          onPress: AnalyticsScreenMsg.SetAddChartOpen({ open: true }),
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
        displayControl: DisplayPopover(h, {
          key: "analytics-display-popover",
          props: {
            open: model.displayOpen,
            display: model.display,
            layouts: [],
            groupOptions: [],
            sortOptions: [],
            propertyOptions: analyticsPropertyOptions,
          },
          onEmit: {
            RequestedOpen: () => AnalyticsScreenMsg.SetDisplayOpen({ open: true }),
            RequestedClose: () => AnalyticsScreenMsg.SetDisplayOpen({ open: false }),
            ChangedLayout: () => undefined,
            ChangedGroupBy: () => undefined,
            ChangedOrderBy: () => undefined,
            ToggledOrderDirection: () => undefined,
            SetShowEmptyGroups: () => undefined,
            ToggledProperty: ({ property }) => AnalyticsScreenMsg.ToggledProperty({ property }),
          },
        }),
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
      h.div.class("flex min-h-0 flex-1 overflow-hidden").children(
        primaryContent,
        SplitInspector(h, {
          key: "analytics-short-links-inspector",
          props: {
            open: selectedShortLink !== null,
            title: selectedShortLink === null ? "" : shortLinkPath(selectedShortLink.code),
            ...(selectedShortLink === null ? {} : { subtitle: selectedShortLink.destination }),
          },
          onEmit: {
            RequestedClose: () => AnalyticsScreenMsg.SelectedShortLink({ link: null }),
            SelectedTab: () => undefined,
          },
          slots: {
            body:
              selectedShortLink !== null && selectedShortLinkChannel !== null
                ? ShortLinkClicksInspector(h, {
                    key: `short-link-inspector-${selectedShortLink.code}`,
                    props: {
                      code: selectedShortLink.code,
                      channelLabel: selectedShortLinkChannel.label,
                      channelColor: selectedShortLinkChannel.color,
                      fallbackDestination: selectedShortLink.destination,
                      fallbackCreatedMs: selectedShortLink.createdAtMs,
                      fallbackDisabled: selectedShortLink.disabled,
                    },
                  })
                : undefined,
          },
        }),
      ),
      AddChartDialog(h, {
        key: `analytics-add-chart-dialog-${model.editingWidgetId ?? "new"}`,
        props: {
          open: model.addChartOpen,
          customized: isCustomized,
          channels: dialogChannels,
          nextSeq: model.nextWidgetSeq,
          editingWidget,
        },
        onEmit: {
          Closed: () => AnalyticsScreenMsg.SetAddChartOpen({ open: false }),
          AddedWidget: ({ widget }) => AnalyticsScreenMsg.AddedWidget({ widget }),
          UpdatedWidget: ({ widget }) => AnalyticsScreenMsg.UpdatedWidget({ widget }),
          ResetDefaults: () => AnalyticsScreenMsg.ResetWidgets(),
        },
      }),
    );
  },
});
