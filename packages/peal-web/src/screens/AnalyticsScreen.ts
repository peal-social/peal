import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, Router, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { Calendar, ChevronDown, ExternalLink, Plus, RotateCcw } from "lucide";
import { engagementOf, engagementRateOf } from "peal-domain-analytics/Metrics";
import type { PostRow, SocialAccountLine, Totals } from "peal-domain-analytics/Snapshots";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import { CollectionHeader } from "#collection/CollectionHeader";
import { DisplayPopover } from "#collection/DisplayPopover";
import { ActiveFilterCard, FilterMenuPopover, buildFacetViews } from "#collection/FilterBar";
import type { CollectionIcon } from "#collection/icons";
import {
  type CollectionDisplay,
  CollectionDisplaySchema,
  type FacetSpec,
  type FilterRule,
  FilterRuleSchema,
  applyFilters,
  removeFilterFacet,
  serializeFilters,
  toggleArrayValue,
  toggleFilterOperator,
  toggleFilterValue,
} from "#collection/model";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { formatShortDate } from "#lib/intl-cache";
import { channelSummaryOf, platformMetaOf, shortEntityCode, webAddress } from "#lib/platforms";
import { UrlSearchSync } from "#lib/url-search-sync";
import { AppRoute } from "#routes";
import { NotificationsPopover } from "#shell/NotificationsPopover";
import { AnalyticsUI, SocialAccountsUI } from "#sync/domain";
import { DenialTagSchema, extractQueryDenialTag, isRejectionQueryCause } from "#sync/refusals";
import { Badge, BadgeDot } from "#ui/badge";
import { Button } from "#ui/button";
import { Card } from "#ui/card";
import { Sparkline } from "#ui/chart";
import { Empty } from "#ui/empty";
import { EmptyAnalyticsIllustration } from "#ui/empty-illustrations";
import { AlertBanner } from "#ui/feedback";
import { Menu, MenuItem, MenuPopup, MenuPositioner, MenuTrigger } from "#ui/menu";
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "#ui/table";
import { ToastProvider, toastSuccess } from "#ui/toast";
import { AddChartDialog } from "./analytics/AddChartDialog.ts";
import { ChartWidgetCard } from "./analytics/ChartWidgetCard.ts";
import {
  AnalyticsWidgetSchema,
  PersistAnalyticsDashboardCommand,
  defaultDashboardWidgets,
  isDefaultDashboard,
  readStoredDashboard,
  reorderWidgets,
} from "./analytics/dashboard.ts";
import {
  type AnalyticsTab,
  AnalyticsTabSchema,
  ChartMetricSchema,
  type PeriodDelta,
  type RangeKey,
  RangeKeySchema,
  aggregateAccountTotals,
  formatCount,
  formatPeriodDelta,
  formatRate,
  parseAnalyticsUrlFilters,
  parseAnalyticsView,
  rangeTabs,
  sortPublishedPosts,
  sparklineSeriesOf,
  utcDayRangeFor,
} from "./analytics/shared.ts";
import { ShortLinksTab, buildRosterSummaryMap } from "./analytics/ShortLinksTab.ts";

export { formatPeriodDelta } from "./analytics/shared.ts";

const DEFAULT_DISPLAY: CollectionDisplay = {
  layout: "board",
  groupBy: "none",
  orderBy: "published",
  orderDirection: "desc",
  showEmptyGroups: false,
  properties: ["kpis", "sparklines", "channels", "posts"],
};

const analyticsLayoutOptions = [
  { id: "board", label: t("analytics.layout.grid"), icon: "board" as const },
  { id: "list", label: t("analytics.layout.stack"), icon: "list" as const },
];

const analyticsSortOptions = [
  { id: "published", label: t("analytics.sort.published") },
  { id: "impressions", label: t("analytics.sort.impressions") },
  { id: "engagement", label: t("analytics.sort.engagement") },
  { id: "rate", label: t("analytics.sort.rate") },
];

const analyticsPropertyOptions = [
  { id: "kpis", label: t("analytics.prop.kpis") },
  { id: "sparklines", label: t("analytics.prop.sparklines") },
  { id: "channels", label: t("analytics.prop.channels") },
  { id: "posts", label: t("analytics.prop.posts") },
];

const analyticsViewTabs: ReadonlyArray<{ readonly id: AnalyticsTab; readonly label: string }> = [
  { id: "overview", label: t("analytics.tab.overview") },
  { id: "short-links", label: t("analytics.tab.shortLinks") },
];

const AnalyticsScreenProps = Schema.Struct({
  workspace: Schema.String,
  workspaceId: WorkspaceId,
  initialView: Schema.optionalKey(Schema.String),
  initialFilter: Schema.optionalKey(Schema.String),
});

const AnalyticsScreenModel = Schema.Struct({
  tab: AnalyticsTabSchema,
  range: RangeKeySchema,
  anchorMs: Schema.Finite,
  rules: Schema.Array(FilterRuleSchema),
  display: CollectionDisplaySchema,
  filterOpen: Schema.Boolean,
  displayOpen: Schema.Boolean,
  rangeMenuOpen: Schema.Boolean,
  addChartOpen: Schema.Boolean,
  widgets: Schema.Array(AnalyticsWidgetSchema),
  nextWidgetSeq: Schema.Int,
  draggingWidgetId: Schema.NullOr(Schema.String),
  dragOverWidgetId: Schema.NullOr(Schema.String),
  errorBanner: Schema.NullOr(Schema.String),
  handledDenial: Schema.NullOr(DenialTagSchema),
});

const AnalyticsScreenMsg = UiSchema.TaggedEnum({
  SyncedExternalSearch: {
    view: Schema.NullOr(Schema.String),
    filter: Schema.NullOr(Schema.String),
  },
  SelectedTab: { tab: AnalyticsTabSchema },
  SelectedRange: { range: RangeKeySchema },
  SetRangeMenuOpen: { open: Schema.Boolean },
  SetFilterOpen: { open: Schema.Boolean },
  SetDisplayOpen: { open: Schema.Boolean },
  ToggledFilterValue: { facet: Schema.String, value: Schema.String },
  ToggledFilterOperator: { facet: Schema.String },
  RemovedFilterFacet: { facet: Schema.String },
  ClearedFilters: {},
  ChangedLayout: { layout: Schema.String },
  ChangedOrderBy: { orderBy: Schema.String },
  ToggledOrderDirection: {},
  ToggledProperty: { property: Schema.String },
  SetAddChartOpen: { open: Schema.Boolean },
  AddedWidget: { widget: AnalyticsWidgetSchema },
  RemovedWidget: { id: Schema.String },
  ToggledWidgetSpan: { id: Schema.String },
  ChangedWidgetDailyMetric: { id: Schema.String, metric: ChartMetricSchema },
  ResetWidgets: {},
  StartedDragWidget: { id: Schema.String },
  EndedDragWidget: {},
  EnteredDragOverWidget: { id: Schema.String },
  LeftDragOverWidget: { id: Schema.String },
  DroppedWidget: { sourceId: Schema.String, targetIndex: Schema.Finite },
  DetectedDenial: { tag: DenialTagSchema },
  ChildWorkspaceRevoked: { workspaceId: WorkspaceId },
  PermissionDenied: {},
  QueryRecovered: {},
  DismissedError: {},
});

const AnalyticsScreenEvents = UiSchema.TaggedEnum({
  WorkspaceRevoked: { workspaceId: WorkspaceId },
});

const buildAnalyticsSearch = (
  tab: AnalyticsTab,
  range: RangeKey,
  rules: ReadonlyArray<FilterRule>,
) => {
  const filter = serializeFilters(rules);
  let view: string | undefined;
  if (tab === "short-links") {
    view = "short-links";
  } else if (range !== "30d") {
    view = range;
  }
  return {
    ...(view === undefined ? {} : { view }),
    ...(filter === undefined ? {} : { filter }),
  };
};

const replaceAnalyticsUrl = (
  workspace: string,
  tab: AnalyticsTab,
  range: RangeKey,
  rules: ReadonlyArray<FilterRule>,
) =>
  Router.replace(
    AppRoute,
    AppRoute.WorkspaceAnalytics({
      params: { workspace },
      search: buildAnalyticsSearch(tab, range, rules),
    }),
  ).pipe(Command.asNoop);

const buildAnalyticsFacets = (
  accounts: ReadonlyArray<SocialAccountLine>,
  roster: Readonly<Record<string, RosterEntry>>,
): ReadonlyArray<FacetSpec<SocialAccountLine> & { readonly icon: CollectionIcon }> => {
  const channelOptions = accounts.map((acc) => {
    const summary = channelSummaryOf(acc.socialAccountId, roster);
    return {
      value: acc.socialAccountId,
      label: summary.label,
      color: summary.color,
    };
  });

  const seenPlatforms = new Set<string>();
  const platformOptions: Array<{
    readonly value: string;
    readonly label: string;
    readonly color: string;
  }> = [];
  for (const acc of accounts) {
    if (!seenPlatforms.has(acc.platform)) {
      seenPlatforms.add(acc.platform);
      const meta = platformMetaOf(acc.platform);
      platformOptions.push({ value: acc.platform, label: meta.label, color: meta.color });
    }
  }

  return [
    {
      id: "channel",
      label: t("analytics.filter.channel"),
      icon: "channel",
      options: channelOptions,
      extract: (item) => [item.socialAccountId],
    },
    {
      id: "platform",
      label: t("analytics.filter.platform"),
      icon: "tag",
      options: platformOptions,
      extract: (item) => [item.platform],
    },
  ];
};

const renderKpiCard = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly label: string;
    readonly value: string;
    readonly delta: PeriodDelta | null;
    readonly sparkline?: ReadonlyArray<number> | undefined;
    readonly sparklineColor?: string | undefined;
  },
) =>
  Card(h, {
    class: "flex flex-col justify-between gap-2 rounded-control bg-surface-subtle p-3 shadow-none",
  }).children(
    h.div
      .class("flex items-center justify-between gap-1.5")
      .children(
        h.span.class("text-[11px] font-medium text-ink-tertiary").children(options.label),
        options.delta !== null &&
          h.span
            .class(
              cn(
                "rounded-full px-1.5 py-0.5 text-[11px] font-medium tabular-nums",
                options.delta.positive
                  ? "bg-success-soft text-success-text"
                  : "bg-danger-soft text-danger-text",
              ),
            )
            .children(options.delta.text),
      ),
    h.div.class("flex items-end justify-between gap-2").children(
      h.span
        .class("text-lg font-semibold tracking-[-0.02em] text-ink-primary tabular-nums")
        .children(options.value),
      options.sparkline !== undefined &&
        options.sparkline.length >= 2 &&
        Sparkline(h, {
          values: options.sparkline,
          color: options.sparklineColor,
        }),
    ),
  );

const renderChannelsTable = <Msg>(
  h: Html.H<Msg>,
  accounts: ReadonlyArray<SocialAccountLine>,
  roster: Readonly<Record<string, RosterEntry>>,
) =>
  TableContainer(h, {
    label: t("analytics.channelsTitle"),
    class: "rounded-none border-0 bg-transparent",
  }).children(
    Table(h, { class: "text-xs" }).children(
      TableHeader(h).children(
        TableRow(h, { class: "hover:bg-transparent" }).children(
          TableHead(h, { class: "h-7 px-0 pr-3" }).children(t("analytics.channels.channel")),
          TableHead(h, { class: "h-7 px-2 text-right" }).children(
            t("analytics.channels.followers"),
          ),
          TableHead(h, { class: "h-7 px-2 text-right" }).children(t("analytics.channels.posts")),
          TableHead(h, { class: "h-7 px-2 text-right" }).children(
            t("analytics.channels.impressions"),
          ),
          TableHead(h, { class: "h-7 pr-0 pl-2 text-right" }).children(
            t("analytics.channels.engagement"),
          ),
        ),
      ),
      TableBody(h).children(
        ...accounts.map((line) => {
          const summary = channelSummaryOf(line.socialAccountId, roster);
          const platform = platformMetaOf(line.platform);
          return TableRow(h)
            .key(`ch-row-${line.socialAccountId}`)
            .children(
              TableCell(h, { class: "px-0 pr-3 text-xs" }).children(
                Badge(h).children(BadgeDot(h, platform.color), summary.label),
              ),
              TableCell(h, { class: "px-2 text-right text-xs tabular-nums" }).children(
                formatCount(line.followers),
              ),
              TableCell(h, { class: "px-2 text-right text-xs tabular-nums" }).children(
                formatCount(line.totals.posts),
              ),
              TableCell(h, { class: "px-2 text-right text-xs tabular-nums" }).children(
                formatCount(line.totals.impressions),
              ),
              TableCell(h, { class: "pr-0 pl-2 text-right text-xs tabular-nums" }).children(
                formatCount(engagementOf(line.totals)),
              ),
            );
        }),
      ),
    ),
  );

const renderPublishedPostsTable = <Msg>(h: Html.H<Msg>, publishedPosts: ReadonlyArray<PostRow>) =>
  publishedPosts.length === 0
    ? h.p.class("m-0 py-4 text-xs text-ink-tertiary").children(t("analytics.postsEmpty"))
    : TableContainer(h, {
        label: t("analytics.postsTitle"),
        class: "rounded-none border-0 bg-transparent",
      }).children(
        Table(h, { class: "text-xs" }).children(
          TableHeader(h).children(
            TableRow(h, { class: "hover:bg-transparent" }).children(
              TableHead(h, { class: "h-7 px-0 pr-3" }).children(t("analytics.posts.post")),
              TableHead(h, { class: "h-7 px-2" }).children(t("analytics.posts.published")),
              TableHead(h, { class: "h-7 px-2 text-right" }).children(
                t("analytics.posts.impressions"),
              ),
              TableHead(h, { class: "h-7 px-2 text-right" }).children(
                t("analytics.posts.engagement"),
              ),
              TableHead(h, { class: "h-7 pr-0 pl-2 text-right" }).children(
                t("analytics.posts.rate"),
              ),
            ),
          ),
          TableBody(h).children(
            ...publishedPosts.map((row) => {
              const platform = platformMetaOf(row.platform);
              const safeLink = row.permalink === null ? null : webAddress(row.permalink);
              const rate = row.latest === null ? null : engagementRateOf(row.latest);
              const eng = row.latest === null ? null : engagementOf(row.latest);
              const postCode = shortEntityCode(row.postId ?? row.targetId);
              return TableRow(h)
                .key(`post-an-${row.targetId}`)
                .children(
                  TableCell(h, { class: "px-0 pr-3 text-xs" }).children(
                    h.div.class("flex items-center gap-1.5").children(
                      Badge(h).children(BadgeDot(h, platform.color), postCode),
                      safeLink !== null &&
                        h.a
                          .attrs({
                            href: safeLink,
                            target: "_blank",
                            rel: "noopener noreferrer",
                            "aria-label": t("analytics.posts.open", {
                              title: `${platform.label} ${postCode}`,
                            }),
                          })
                          .class(
                            "inline-flex size-6 items-center justify-center rounded-control " +
                              "text-ink-tertiary hover:bg-surface-active hover:text-ink-primary",
                          )
                          .children(icon(h, ExternalLink, { class: "size-3.5" })),
                    ),
                  ),
                  TableCell(h, { class: "px-2 text-xs text-ink-secondary tabular-nums" }).children(
                    formatShortDate(DateTime.toEpochMillis(row.publishedAt)),
                  ),
                  TableCell(h, { class: "px-2 text-right text-xs tabular-nums" }).children(
                    formatCount(row.latest?.impressions ?? null),
                  ),
                  TableCell(h, { class: "px-2 text-right text-xs tabular-nums" }).children(
                    formatCount(eng),
                  ),
                  TableCell(h, { class: "pr-0 pl-2 text-right text-xs tabular-nums" }).children(
                    formatRate(rate),
                  ),
                );
            }),
          ),
        ),
      );

const renderRangeSelectorMenu = (
  h: Html.H<typeof AnalyticsScreenMsg.Type>,
  range: RangeKey,
  open: boolean,
) => {
  const activeLabel = rangeTabs.find((tab) => tab.id === range)?.label ?? t("analytics.range.30d");
  return Menu(h, {
    key: "analytics-range-menu",
    props: {
      open,
      side: "bottom",
      align: "end",
      sideOffset: 6,
      items: rangeTabs.map((tab) => ({ value: tab.id, label: tab.label })),
    },
    onEmit: {
      Highlighted: () => undefined,
      RequestedOpen: () => AnalyticsScreenMsg.SetRangeMenuOpen({ open: true }),
      RequestedClose: () => AnalyticsScreenMsg.SetRangeMenuOpen({ open: false }),
      RequestedQuery: () => undefined,
      Picked: ({ value }) => {
        const decoded = Schema.decodeUnknownOption(RangeKeySchema)(value);
        return Option.isSome(decoded)
          ? AnalyticsScreenMsg.SelectedRange({ range: decoded.value })
          : undefined;
      },
      Settled: () => undefined,
    },
    view: (menu) =>
      h.div.class("inline-flex").children(
        MenuTrigger(h, menu, {
          variant: "pill",
          size: "pill",
          class: "gap-1.5 text-ink-secondary hover:text-ink-primary",
        })
          .attr("aria-label", t("analytics.range.label"))
          .children(
            icon(h, Calendar, { class: "size-3 text-ink-tertiary" }),
            h.span.children(activeLabel),
            icon(h, ChevronDown, { class: "size-3 text-ink-tertiary" }),
          ),
        menu.mounted &&
          MenuPositioner(h, menu).children(
            MenuPopup(h, menu).children(
              ...rangeTabs.map((tab) => MenuItem(h, menu, { value: tab.id }).children(tab.label)),
            ),
          ),
      ),
  });
};

/**
 * Live Analytics screen following the unified `CollectionHeader` + `FilterBar`
 * + `DisplayPopover` shell pattern, with a user-customizable draggable chart
 * dashboard (`+ New chart`), URL-shareable filters, and the `ShortLinksTab`.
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
    const initial = parseAnalyticsView(props.initialView);
    const widgets = readStoredDashboard(props.workspaceId);
    return {
      tab: initial.tab,
      range: initial.range,
      anchorMs: DateTime.toEpochMillis(DateTime.nowUnsafe()),
      rules: parseAnalyticsUrlFilters(props.initialFilter),
      display: DEFAULT_DISPLAY,
      filterOpen: false,
      displayOpen: false,
      rangeMenuOpen: false,
      addChartOpen: false,
      widgets,
      nextWidgetSeq: widgets.length + 1,
      draggingWidgetId: null,
      dragOverWidgetId: null,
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
      ],
      { preventDefault: true },
    ),
  ],
  update: {
    SyncedExternalSearch: ($, { view, filter }) => {
      const parsed = parseAnalyticsView(view, $.model.range);
      const nextRules = parseAnalyticsUrlFilters(filter);
      const currentSerialized = serializeFilters($.model.rules) ?? "";
      const nextSerialized = serializeFilters(nextRules) ?? "";
      if (
        $.model.tab === parsed.tab &&
        $.model.range === parsed.range &&
        currentSerialized === nextSerialized
      ) {
        return $.model;
      }
      return $.evolve({ tab: parsed.tab, range: parsed.range, rules: nextRules });
    },

    SelectedTab: ($, { tab }) =>
      $.evolve({ tab, errorBanner: null }).run(
        replaceAnalyticsUrl($.props.workspace, tab, $.model.range, $.model.rules),
      ),

    SelectedRange: ($, { range }) =>
      $.evolve({ range, rangeMenuOpen: false, errorBanner: null }).run(
        replaceAnalyticsUrl($.props.workspace, $.model.tab, range, $.model.rules),
      ),

    SetRangeMenuOpen: ($, { open }) =>
      $.evolve({
        rangeMenuOpen: open,
        ...(open ? { filterOpen: false, displayOpen: false } : {}),
      }),

    SetFilterOpen: ($, { open }) =>
      $.evolve({
        filterOpen: open,
        ...(open ? { displayOpen: false, rangeMenuOpen: false } : {}),
      }),

    SetDisplayOpen: ($, { open }) =>
      $.evolve({
        displayOpen: open,
        ...(open ? { filterOpen: false, rangeMenuOpen: false } : {}),
      }),

    ToggledFilterValue: ($, { facet, value }) => {
      const nextRules = toggleFilterValue($.model.rules, facet, value);
      return $.evolve({ rules: nextRules }).run(
        replaceAnalyticsUrl($.props.workspace, $.model.tab, $.model.range, nextRules),
      );
    },

    ToggledFilterOperator: ($, { facet }) => {
      const nextRules = toggleFilterOperator($.model.rules, facet);
      return $.evolve({ rules: nextRules }).run(
        replaceAnalyticsUrl($.props.workspace, $.model.tab, $.model.range, nextRules),
      );
    },

    RemovedFilterFacet: ($, { facet }) => {
      const nextRules = removeFilterFacet($.model.rules, facet);
      return $.evolve({ rules: nextRules }).run(
        replaceAnalyticsUrl($.props.workspace, $.model.tab, $.model.range, nextRules),
      );
    },

    ClearedFilters: ($) =>
      $.evolve({ rules: [] }).run(
        replaceAnalyticsUrl($.props.workspace, $.model.tab, $.model.range, []),
      ),

    ChangedLayout: ($, { layout }) => $.evolve({ display: { ...$.model.display, layout } }),

    ChangedOrderBy: ($, { orderBy }) => $.evolve({ display: { ...$.model.display, orderBy } }),

    ToggledOrderDirection: ($) =>
      $.evolve({
        display: {
          ...$.model.display,
          orderDirection: $.model.display.orderDirection === "asc" ? "desc" : "asc",
        },
      }),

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
        ...(open ? { filterOpen: false, displayOpen: false, rangeMenuOpen: false } : {}),
      }),

    AddedWidget: ($, { widget }) => {
      const nextWidgets = [...$.model.widgets, widget];
      const base = $.evolve({
        widgets: nextWidgets,
        nextWidgetSeq: $.model.nextWidgetSeq + 1,
        addChartOpen: false,
        tab: "overview",
      });
      return base
        .run(
          PersistAnalyticsDashboardCommand.make({
            workspaceId: $.props.workspaceId,
            widgets: nextWidgets,
          }).pipe(Command.asNoop),
        )
        .send(ToastProvider, toastSuccess(`chart-add-${widget.id}`, t("analytics.widget.added")));
    },

    RemovedWidget: ($, { id }) => {
      const nextWidgets = $.model.widgets.filter((w) => w.id !== id);
      return $.evolve({ widgets: nextWidgets })
        .run(
          PersistAnalyticsDashboardCommand.make({
            workspaceId: $.props.workspaceId,
            widgets: nextWidgets,
          }).pipe(Command.asNoop),
        )
        .send(ToastProvider, toastSuccess(`chart-rm-${id}`, t("analytics.widget.removed")));
    },

    ToggledWidgetSpan: ($, { id }) => {
      const nextWidgets = $.model.widgets.map((w) =>
        w.id === id ? { ...w, span: w.span === "full" ? ("half" as const) : ("full" as const) } : w,
      );
      return $.evolve({ widgets: nextWidgets }).run(
        PersistAnalyticsDashboardCommand.make({
          workspaceId: $.props.workspaceId,
          widgets: nextWidgets,
        }).pipe(Command.asNoop),
      );
    },

    ChangedWidgetDailyMetric: ($, { id, metric }) => {
      const nextWidgets = $.model.widgets.map((w) => (w.id === id ? { ...w, metric } : w));
      return $.evolve({ widgets: nextWidgets }).run(
        PersistAnalyticsDashboardCommand.make({
          workspaceId: $.props.workspaceId,
          widgets: nextWidgets,
        }).pipe(Command.asNoop),
      );
    },

    ResetWidgets: ($) => {
      const nextWidgets = defaultDashboardWidgets();
      return $.evolve({ widgets: nextWidgets, addChartOpen: false })
        .run(
          PersistAnalyticsDashboardCommand.make({
            workspaceId: $.props.workspaceId,
            widgets: nextWidgets,
          }).pipe(Command.asNoop),
        )
        .send(ToastProvider, toastSuccess("chart-reset", t("analytics.widget.resetDone")));
    },

    StartedDragWidget: ($, { id }) => $.evolve({ draggingWidgetId: id }),

    EndedDragWidget: ($) => $.evolve({ draggingWidgetId: null, dragOverWidgetId: null }),

    EnteredDragOverWidget: ($, { id }) =>
      $.model.dragOverWidgetId === id ? $.model : $.evolve({ dragOverWidgetId: id }),

    LeftDragOverWidget: ($, { id }) =>
      $.model.dragOverWidgetId === id ? $.evolve({ dragOverWidgetId: null }) : $.model,

    DroppedWidget: ($, { sourceId, targetIndex }) => {
      const nextWidgets = reorderWidgets($.model.widgets, sourceId, targetIndex);
      return $.evolve({
        widgets: nextWidgets,
        draggingWidgetId: null,
        dragOverWidgetId: null,
      }).run(
        PersistAnalyticsDashboardCommand.make({
          workspaceId: $.props.workspaceId,
          widgets: nextWidgets,
        }).pipe(Command.asNoop),
      );
    },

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

    ChildWorkspaceRevoked: ($, { workspaceId }) =>
      $.emit(AnalyticsScreenEvents.WorkspaceRevoked({ workspaceId })),

    PermissionDenied: ($) => $.evolve({ errorBanner: t("analytics.error.permission") }),

    QueryRecovered: ($) =>
      $.model.handledDenial === null ? $.model : $.evolve({ handledDenial: null }),

    DismissedError: ($) => $.evolve({ errorBanner: null }),
  },
  view: (h, model) => {
    const compRes = h.queries.comparison;
    const compVal = Option.getOrUndefined(AsyncResult.value(compRes));
    const daysVal = Option.getOrUndefined(AsyncResult.value(h.queries.days));
    const postsVal = Option.getOrUndefined(AsyncResult.value(h.queries.posts));
    const rosterSnap = Option.getOrUndefined(AsyncResult.value(h.queries.roster));
    const roster: Readonly<Record<string, RosterEntry>> =
      rosterSnap === undefined
        ? {}
        : Option.getOrElse(rosterSnap.state, () => ({ accounts: {} })).accounts;

    const compFailed = AsyncResult.isFailure(compRes) && compVal === undefined;
    const compLoading = compRes._tag === "Initial" && compRes.waiting;
    const alertText = model.errorBanner ?? (compFailed ? t("analytics.error.load") : null);

    const allAccounts = compVal?.current.socialAccounts ?? [];
    const facets = buildAnalyticsFacets(allAccounts, roster);
    const facetViews = buildFacetViews(allAccounts, model.rules, facets);
    const filteredAccounts = applyFilters(allAccounts, model.rules, facets);
    const filteredAccountIds = new Set(filteredAccounts.map((acc) => acc.socialAccountId));
    const hasFilterRules = model.rules.length > 0;

    let selectedCurrent: Totals | undefined;
    let selectedPrevious: Totals | undefined;
    if (compVal !== undefined) {
      selectedCurrent = hasFilterRules
        ? aggregateAccountTotals(filteredAccounts)
        : compVal.current.totals;
      selectedPrevious = hasFilterRules
        ? aggregateAccountTotals(
            compVal.previous.socialAccounts.filter((acc) =>
              filteredAccountIds.has(acc.socialAccountId),
            ),
          )
        : compVal.previous.totals;
    }
    const previousKept = compVal?.previousKept ?? false;

    const filteredDays = (daysVal?.days ?? []).filter(
      (row) => !hasFilterRules || filteredAccountIds.has(row.socialAccountId),
    );
    const filteredPosts = sortPublishedPosts(
      (postsVal?.posts ?? []).filter(
        (row) => !hasFilterRules || filteredAccountIds.has(row.socialAccountId),
      ),
      model.display.orderBy,
      model.display.orderDirection,
    );

    const showKpis = model.display.properties.includes("kpis");
    const showSparklines = model.display.properties.includes("sparklines");
    const showChannels = model.display.properties.includes("channels");
    const showPosts = model.display.properties.includes("posts");
    const stackLayout = model.display.layout === "list";

    const viewsSparkline = showSparklines ? sparklineSeriesOf(filteredDays, "views") : undefined;
    const reachSparkline = showSparklines ? sparklineSeriesOf(filteredDays, "reach") : undefined;
    const hasAnyData =
      allAccounts.length > 0 || filteredPosts.length > 0 || filteredDays.length > 0;
    const dayRange = utcDayRangeFor(model.anchorMs, model.range);
    const singleFilteredAccountId =
      hasFilterRules && filteredAccounts.length === 1
        ? (filteredAccounts[0]?.socialAccountId ?? null)
        : null;

    const buildKpis = (current: Totals, previous: Totals | undefined) => {
      const curEngagement = engagementOf(current);
      const prevEngagement = previous === undefined ? null : engagementOf(previous);
      return [
        renderKpiCard(h, {
          label: t("analytics.kpi.posts"),
          value: formatCount(current.posts),
          delta: formatPeriodDelta(current.posts, previous?.posts ?? null, previousKept),
        }),
        renderKpiCard(h, {
          label: t("analytics.kpi.impressions"),
          value: formatCount(current.impressions),
          delta: formatPeriodDelta(
            current.impressions,
            previous?.impressions ?? null,
            previousKept,
          ),
          sparkline: current.impressions === null ? undefined : viewsSparkline,
          sparklineColor: "var(--peal-accent)",
        }),
        renderKpiCard(h, {
          label: t("analytics.kpi.reach"),
          value: formatCount(current.reach),
          delta: formatPeriodDelta(current.reach, previous?.reach ?? null, previousKept),
          sparkline: current.reach === null ? undefined : reachSparkline,
          sparklineColor: "var(--peal-success)",
        }),
        renderKpiCard(h, {
          label: t("analytics.kpi.engagement"),
          value: formatCount(curEngagement),
          delta: formatPeriodDelta(curEngagement, prevEngagement, previousKept),
        }),
        renderKpiCard(h, {
          label: t("analytics.kpi.engagementRate"),
          value: formatRate(engagementRateOf(current)),
          delta: null,
        }),
      ];
    };

    const renderOverviewBody = () => {
      if (compLoading) {
        return h.div
          .attrs({ role: "status", "aria-live": "polite" })
          .class("flex flex-1 items-center justify-center p-8 text-xs text-ink-tertiary")
          .children(t("analytics.loading"));
      }
      if (!hasAnyData) {
        return Empty(h, {
          illustration: EmptyAnalyticsIllustration(h),
          title: t("analytics.emptyTitle"),
          description: t("analytics.emptyDescription"),
        });
      }

      return h.div.class("flex flex-col gap-4").children(
        showKpis &&
          selectedCurrent !== undefined &&
          h.section
            .attr("aria-label", t("analytics.title"))
            .class("grid grid-cols-2 gap-2.5 tablet:grid-cols-3 desktop:grid-cols-5")
            .children(...buildKpis(selectedCurrent, selectedPrevious)),
        model.widgets.length === 0
          ? Card(h, {
              class:
                "flex flex-col items-center justify-center gap-2.5 rounded-control p-6 shadow-none",
            }).children(
              h.p
                .class("m-0 text-xs font-medium text-ink-primary")
                .children(t("analytics.widget.emptyTitle")),
              h.p
                .class("m-0 text-xs text-ink-tertiary")
                .children(t("analytics.widget.emptyDescription")),
              h.div.class("mt-1 flex items-center gap-2").children(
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
            )
          : h.section
              .attr("aria-label", t("analytics.chartTitle"))
              .class(cn("grid grid-cols-1 gap-3.5", !stackLayout && "desktop:grid-cols-2"))
              .children(
                ...model.widgets.map((widget, index) =>
                  ChartWidgetCard(h, {
                    widget,
                    index,
                    stackLayout,
                    dragging: model.draggingWidgetId === widget.id,
                    dragOver:
                      model.dragOverWidgetId === widget.id && model.draggingWidgetId !== widget.id,
                    accounts: filteredAccounts,
                    days: filteredDays,
                    posts: filteredPosts,
                    roster,
                    onStartDrag: AnalyticsScreenMsg.StartedDragWidget({ id: widget.id }),
                    onEndDrag: AnalyticsScreenMsg.EndedDragWidget(),
                    onDragOver: AnalyticsScreenMsg.EnteredDragOverWidget({ id: widget.id }),
                    onDragLeave: AnalyticsScreenMsg.LeftDragOverWidget({ id: widget.id }),
                    onDrop: (sourceId) =>
                      AnalyticsScreenMsg.DroppedWidget({ sourceId, targetIndex: index }),
                    onChangeDailyMetric: (metric) =>
                      AnalyticsScreenMsg.ChangedWidgetDailyMetric({ id: widget.id, metric }),
                    onToggleSpan: AnalyticsScreenMsg.ToggledWidgetSpan({ id: widget.id }),
                    onRemove: AnalyticsScreenMsg.RemovedWidget({ id: widget.id }),
                  }),
                ),
              ),
        showChannels &&
          filteredAccounts.length !== 0 &&
          h.section.class("flex flex-col gap-2").children(
            Card(h, {
              class: "flex flex-col gap-2 rounded-control p-3 shadow-none",
            }).children(
              h.h2
                .class("m-0 text-[13px] font-medium text-ink-primary")
                .children(t("analytics.channelsTitle")),
              renderChannelsTable(h, filteredAccounts, roster),
            ),
          ),
        showPosts &&
          h.section.class("flex flex-col gap-2").children(
            Card(h, {
              class: "flex flex-col gap-2 rounded-control p-3 shadow-none",
            }).children(
              h.h2
                .class("m-0 text-[13px] font-medium text-ink-primary")
                .children(t("analytics.postsTitle")),
              renderPublishedPostsTable(h, filteredPosts),
            ),
          ),
      );
    };

    return h.div.class("flex min-h-0 flex-1 flex-col").children(
      UrlSearchSync(h, {
        key: `analytics-url-sync-${h.props.initialView ?? ""}-${h.props.initialFilter ?? ""}`,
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
        notificationsControl: NotificationsPopover(h, {
          key: "analytics-notifications",
          props: { workspace: h.props.workspace },
        }),
        primaryAction: {
          label: t("analytics.addChart"),
          onPress: AnalyticsScreenMsg.SetAddChartOpen({ open: true }),
        },
        tabs: analyticsViewTabs,
        activeTab: model.tab,
        onSelectTab: (id) => {
          const decoded = Schema.decodeUnknownOption(AnalyticsTabSchema)(id);
          return AnalyticsScreenMsg.SelectedTab({
            tab: Option.isSome(decoded) ? decoded.value : "overview",
          });
        },
        extraControls: renderRangeSelectorMenu(h, model.range, model.rangeMenuOpen),
        filterControl: FilterMenuPopover(h, {
          key: "analytics-filter-menu",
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
            layouts: analyticsLayoutOptions,
            groupOptions: [],
            sortOptions: analyticsSortOptions,
            propertyOptions: analyticsPropertyOptions,
          },
          onEmit: {
            RequestedOpen: () => AnalyticsScreenMsg.SetDisplayOpen({ open: true }),
            RequestedClose: () => AnalyticsScreenMsg.SetDisplayOpen({ open: false }),
            ChangedLayout: ({ layout }) => AnalyticsScreenMsg.ChangedLayout({ layout }),
            ChangedGroupBy: () => undefined,
            ChangedOrderBy: ({ orderBy }) => AnalyticsScreenMsg.ChangedOrderBy({ orderBy }),
            ToggledOrderDirection: () => AnalyticsScreenMsg.ToggledOrderDirection(),
            SetShowEmptyGroups: () => undefined,
            ToggledProperty: ({ property }) => AnalyticsScreenMsg.ToggledProperty({ property }),
          },
        }),
      }),
      ActiveFilterCard(h, {
        key: "analytics-active-filters",
        props: {
          facets: [...facetViews],
          rules: [...model.rules],
        },
        onEmit: {
          ToggledOperator: ({ facet }) => AnalyticsScreenMsg.ToggledFilterOperator({ facet }),
          ToggledValue: ({ facet, value }) =>
            AnalyticsScreenMsg.ToggledFilterValue({ facet, value }),
          RemovedFacet: ({ facet }) => AnalyticsScreenMsg.RemovedFilterFacet({ facet }),
          ClearedAll: () => AnalyticsScreenMsg.ClearedFilters(),
        },
      }),
      model.tab === "short-links"
        ? ShortLinksTab(h, {
            key: `short-links-tab-${h.props.workspaceId}`,
            props: {
              workspaceId: h.props.workspaceId,
              from: dayRange.from,
              to: dayRange.to,
              selectedAccountId: singleFilteredAccountId,
              rosterMap: buildRosterSummaryMap(roster),
            },
            onEmit: {
              WorkspaceRevoked: ({ workspaceId }) =>
                AnalyticsScreenMsg.ChildWorkspaceRevoked({ workspaceId }),
            },
          })
        : h.div
            .class(
              "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 py-3 " +
                "pb-[calc(5.5rem+env(safe-area-inset-bottom))] tablet:pb-6",
            )
            .children(
              AlertBanner(h, {
                key: "analytics-overview-alert",
                message: alertText,
                onDismiss:
                  model.errorBanner === null ? undefined : AnalyticsScreenMsg.DismissedError(),
              }),
              renderOverviewBody(),
            ),
      AddChartDialog(h, {
        key: "analytics-add-chart-dialog",
        props: {
          open: model.addChartOpen,
          customized: !isDefaultDashboard(model.widgets),
          channels: allAccounts.map((acc) => ({
            id: acc.socialAccountId,
            label: channelSummaryOf(acc.socialAccountId, roster).label,
          })),
          nextSeq: model.nextWidgetSeq,
        },
        onEmit: {
          Closed: () => AnalyticsScreenMsg.SetAddChartOpen({ open: false }),
          AddedWidget: ({ widget }) => AnalyticsScreenMsg.AddedWidget({ widget }),
          ResetDefaults: () => AnalyticsScreenMsg.ResetWidgets(),
        },
      }),
    );
  },
});
