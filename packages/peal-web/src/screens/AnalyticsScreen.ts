import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { ExternalLink } from "lucide";
import { engagementOf, engagementRateOf } from "peal-domain-analytics/Metrics";
import type { PostRow, SocialAccountLine, Totals } from "peal-domain-analytics/Snapshots";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { formatShortDate } from "#lib/intl-cache";
import { channelSummaryOf, platformMetaOf, shortEntityCode, webAddress } from "#lib/platforms";
import { UrlSearchSync } from "#lib/url-search-sync";
import { AppRoute } from "#routes";
import { SidebarDrawerTrigger } from "#shell/Navigation";
import { NotificationsPopover } from "#shell/NotificationsPopover";
import { AnalyticsUI, SocialAccountsUI } from "#sync/domain";
import { DenialTagSchema, extractQueryDenialTag, isRejectionQueryCause } from "#sync/refusals";
import { Badge, BadgeDot } from "#ui/badge";
import { Button } from "#ui/button";
import { Card } from "#ui/card";
import { AreaLineChart, BarChart, Sparkline } from "#ui/chart";
import { Empty } from "#ui/empty";
import { EmptyAnalyticsIllustration } from "#ui/empty-illustrations";
import { AlertBanner } from "#ui/feedback";
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "#ui/table";
import {
  type AnalyticsTab,
  AnalyticsTabSchema,
  type ChartMetric,
  ChartMetricSchema,
  type PeriodDelta,
  type RangeKey,
  RangeKeySchema,
  aggregateDailyMetric,
  buildChannelComparisonBars,
  formatCount,
  formatPeriodDelta,
  formatRate,
  parseAnalyticsView,
  rangeTabs,
  sparklineSeriesOf,
  toAreaChartPoints,
  utcDayRangeFor,
} from "./analytics/shared.ts";
import { ShortLinksTab, buildRosterSummaryMap } from "./analytics/ShortLinksTab.ts";

export { formatPeriodDelta } from "./analytics/shared.ts";

const AnalyticsScreenProps = Schema.Struct({
  workspace: Schema.String,
  workspaceId: WorkspaceId,
  initialView: Schema.optionalKey(Schema.String),
});

const AnalyticsScreenModel = Schema.Struct({
  tab: AnalyticsTabSchema,
  range: RangeKeySchema,
  anchorMs: Schema.Finite,
  selectedAccountId: Schema.NullOr(SocialAccountId),
  chartMetric: ChartMetricSchema,
  errorBanner: Schema.NullOr(Schema.String),
  handledDenial: Schema.NullOr(DenialTagSchema),
});

const AnalyticsScreenMsg = UiSchema.TaggedEnum({
  SyncedExternalSearch: { view: Schema.NullOr(Schema.String) },
  SelectedTab: { tab: AnalyticsTabSchema },
  SelectedRange: { range: RangeKeySchema },
  SelectedChannel: { accountId: Schema.NullOr(SocialAccountId) },
  SelectedChartMetric: { metric: ChartMetricSchema },
  DetectedDenial: { tag: DenialTagSchema },
  ChildWorkspaceRevoked: { workspaceId: WorkspaceId },
  PermissionDenied: {},
  QueryRecovered: {},
  DismissedError: {},
});

const AnalyticsScreenEvents = UiSchema.TaggedEnum({
  WorkspaceRevoked: { workspaceId: WorkspaceId },
});

const chartMetricLabelOf = (metric: ChartMetric): string => {
  if (metric === "views") {
    return t("analytics.chartMetricViews");
  }
  if (metric === "reach") {
    return t("analytics.chartMetricReach");
  }
  return t("analytics.chartMetricFollowers");
};

const chartMetricColorOf = (metric: ChartMetric): string => {
  if (metric === "reach") {
    return "var(--peal-success)";
  }
  if (metric === "followers") {
    return "var(--peal-info)";
  }
  return "var(--peal-accent)";
};

const buildAnalyticsSearch = (tab: AnalyticsTab, range: RangeKey) => {
  if (tab === "short-links") {
    return { view: "short-links" };
  }
  return range === "30d" ? {} : { view: range };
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

/**
 * Live Analytics screen backed by `AnalyticsUI.Comparison`, `AnalyticsUI.Days`,
 * `AnalyticsUI.Posts`, and `ShortLinksTab`. Strictly preserves null-vs-zero
 * semantics and only computes period-over-period deltas when `previousKept` is true.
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
            ...(model.selectedAccountId === null
              ? {}
              : { socialAccountId: model.selectedAccountId }),
            take: 25,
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
    return {
      tab: initial.tab,
      range: initial.range,
      anchorMs: DateTime.toEpochMillis(DateTime.nowUnsafe()),
      selectedAccountId: null,
      chartMetric: "views",
      errorBanner: null,
      handledDenial: null,
    };
  },
  update: {
    SyncedExternalSearch: ($, { view }) => {
      const parsed = parseAnalyticsView(view, $.model.range);
      if ($.model.tab === parsed.tab && $.model.range === parsed.range) {
        return $.model;
      }
      return $.evolve({ tab: parsed.tab, range: parsed.range });
    },

    SelectedTab: ($, { tab }) =>
      $.evolve({ tab, errorBanner: null }).run(
        Router.replace(
          AppRoute,
          AppRoute.WorkspaceAnalytics({
            params: { workspace: $.props.workspace },
            search: buildAnalyticsSearch(tab, $.model.range),
          }),
        ).pipe(Command.asNoop),
      ),

    SelectedRange: ($, { range }) =>
      $.evolve({ range, errorBanner: null }).run(
        Router.replace(
          AppRoute,
          AppRoute.WorkspaceAnalytics({
            params: { workspace: $.props.workspace },
            search: buildAnalyticsSearch($.model.tab, range),
          }),
        ).pipe(Command.asNoop),
      ),

    SelectedChannel: ($, { accountId }) => $.evolve({ selectedAccountId: accountId }),

    SelectedChartMetric: ($, { metric }) => $.evolve({ chartMetric: metric }),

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

    const accounts = compVal?.current.socialAccounts ?? [];
    const selectedCurrent =
      model.selectedAccountId === null
        ? compVal?.current.totals
        : accounts.find((a) => a.socialAccountId === model.selectedAccountId)?.totals;
    const selectedPrevious =
      model.selectedAccountId === null
        ? compVal?.previous.totals
        : compVal?.previous.socialAccounts.find(
            (a) => a.socialAccountId === model.selectedAccountId,
          )?.totals;
    const previousKept = compVal?.previousKept ?? false;

    const filteredDays = (daysVal?.days ?? []).filter(
      (row) => model.selectedAccountId === null || row.socialAccountId === model.selectedAccountId,
    );
    const chartPoints = toAreaChartPoints(aggregateDailyMetric(filteredDays, model.chartMetric));
    const viewsSparkline = sparklineSeriesOf(filteredDays, "views");
    const reachSparkline = sparklineSeriesOf(filteredDays, "reach");
    const channelBars =
      model.selectedAccountId === null ? buildChannelComparisonBars(accounts, roster) : [];
    const publishedPosts = [...(postsVal?.posts ?? [])].toSorted(
      (a, b) => DateTime.toEpochMillis(b.publishedAt) - DateTime.toEpochMillis(a.publishedAt),
    );
    const hasAnyData = accounts.length > 0 || publishedPosts.length > 0 || filteredDays.length > 0;
    const dayRange = utcDayRangeFor(model.anchorMs, model.range);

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

    const metricLabel = chartMetricLabelOf(model.chartMetric);
    const chartAriaLabel =
      chartPoints.length === 1
        ? t("analytics.chartSummaryOne", { metric: metricLabel })
        : t("analytics.chartSummary", { metric: metricLabel, count: chartPoints.length });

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
        selectedCurrent !== undefined &&
          h.section
            .attr("aria-label", t("analytics.title"))
            .class("grid grid-cols-2 gap-2.5 tablet:grid-cols-3 desktop:grid-cols-5")
            .children(...buildKpis(selectedCurrent, selectedPrevious)),
        h.section.class("flex flex-col gap-2").children(
          Card(h, {
            class: "flex flex-col gap-2 rounded-control p-3 shadow-none",
          }).children(
            h.div.class("flex flex-wrap items-center justify-between gap-2").children(
              h.h2
                .class("m-0 text-[13px] font-medium text-ink-primary")
                .children(t("analytics.chartTitle")),
              h.div.class("flex items-center gap-1").children(
                ...(["views", "reach", "followers"] as const).map((metric) =>
                  Button(h, {
                    variant: model.chartMetric === metric ? "pill-active" : "pill-ghost",
                    size: "pill",
                    onPress: AnalyticsScreenMsg.SelectedChartMetric({ metric }),
                  })
                    .key(`metric-${metric}`)
                    .attr("aria-pressed", model.chartMetric === metric ? "true" : "false")
                    .children(chartMetricLabelOf(metric)),
                ),
              ),
            ),
            AreaLineChart(h, {
              key: `analytics-trend-${model.chartMetric}`,
              props: {
                points: [...chartPoints],
                ariaLabel: chartAriaLabel,
                seriesLabel: metricLabel,
                emptyLabel: t("analytics.chartEmpty"),
                color: chartMetricColorOf(model.chartMetric),
                height: 196,
              },
            }),
          ),
        ),
        channelBars.length >= 2 &&
          h.section.class("flex flex-col gap-2").children(
            Card(h, {
              class: "flex flex-col gap-2 rounded-control p-3 shadow-none",
            }).children(
              h.h2
                .class("m-0 text-[13px] font-medium text-ink-primary")
                .children(t("analytics.channelCompareTitle")),
              BarChart(h, {
                key: "analytics-channel-compare",
                props: {
                  items: [...channelBars],
                  ariaLabel: t("analytics.channelCompareLabel"),
                  valueLabel: t("analytics.channels.impressions"),
                  emptyLabel: t("analytics.chartEmpty"),
                  orientation: "horizontal",
                },
              }),
            ),
          ),
        accounts.length !== 0 &&
          h.section.class("flex flex-col gap-2").children(
            Card(h, {
              class: "flex flex-col gap-2 rounded-control p-3 shadow-none",
            }).children(
              h.h2
                .class("m-0 text-[13px] font-medium text-ink-primary")
                .children(t("analytics.channelsTitle")),
              renderChannelsTable(h, accounts, roster),
            ),
          ),
        h.section.class("flex flex-col gap-2").children(
          Card(h, {
            class: "flex flex-col gap-2 rounded-control p-3 shadow-none",
          }).children(
            h.h2
              .class("m-0 text-[13px] font-medium text-ink-primary")
              .children(t("analytics.postsTitle")),
            renderPublishedPostsTable(h, publishedPosts),
          ),
        ),
      );
    };

    return h.div.class("flex min-h-0 flex-1 flex-col").children(
      UrlSearchSync(h, {
        key: `analytics-url-sync-${h.props.initialView ?? ""}`,
        props: { view: h.props.initialView ?? null },
        onEmit: {
          Changed: ({ view }) => AnalyticsScreenMsg.SyncedExternalSearch({ view }),
        },
      }),
      h.header.class("flex shrink-0 flex-col bg-canvas").children(
        h.div
          .class(
            "flex h-[44px] items-center justify-between gap-2 border-b-[0.5px] border-hairline px-2",
          )
          .children(
            h.div.class("flex min-w-0 items-center gap-1.5").children(
              SidebarDrawerTrigger(h, { key: "analytics-sidebar-trigger", props: {} }),
              h.h1
                .class("m-0 shrink-0 pl-1.5 text-[13px] font-medium text-ink-primary")
                .children(t("analytics.title")),
              h.div
                .attr("role", "group")
                .attr("aria-label", t("analytics.title"))
                .class("ml-1.5 flex items-center gap-1")
                .children(
                  Button(h, {
                    variant: model.tab === "overview" ? "pill-active" : "pill-ghost",
                    size: "pill",
                    onPress: AnalyticsScreenMsg.SelectedTab({ tab: "overview" }),
                  })
                    .attr("aria-pressed", model.tab === "overview" ? "true" : "false")
                    .children(t("analytics.tab.overview")),
                  Button(h, {
                    variant: model.tab === "short-links" ? "pill-active" : "pill-ghost",
                    size: "pill",
                    onPress: AnalyticsScreenMsg.SelectedTab({ tab: "short-links" }),
                  })
                    .attr("aria-pressed", model.tab === "short-links" ? "true" : "false")
                    .children(t("analytics.tab.shortLinks")),
                ),
            ),
            h.div.class("flex shrink-0 items-center gap-1").children(
              NotificationsPopover(h, {
                key: "analytics-notifications",
                props: { workspace: h.props.workspace },
              }),
            ),
          ),
        h.div
          .class(
            "flex items-center justify-between gap-2 border-b-[0.5px] border-hairline px-2 py-2",
          )
          .children(
            h.div.class("flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto").children(
              ...(accounts.length !== 0
                ? [
                    Button(h, {
                      variant: model.selectedAccountId === null ? "pill-active" : "pill",
                      size: "pill",
                      onPress: AnalyticsScreenMsg.SelectedChannel({ accountId: null }),
                    })
                      .attr("aria-pressed", model.selectedAccountId === null ? "true" : "false")
                      .children(t("analytics.allChannels")),
                    ...accounts.map((acc) => {
                      const summary = channelSummaryOf(acc.socialAccountId, roster);
                      const active = model.selectedAccountId === acc.socialAccountId;
                      return Button(h, {
                        variant: active ? "pill-active" : "pill",
                        size: "pill",
                        onPress: AnalyticsScreenMsg.SelectedChannel({
                          accountId: acc.socialAccountId,
                        }),
                      })
                        .key(`filter-acc-${acc.socialAccountId}`)
                        .attr("aria-pressed", active ? "true" : "false")
                        .children(BadgeDot(h, summary.color), summary.label);
                    }),
                  ]
                : []),
            ),
            h.div
              .class("flex shrink-0 items-center gap-1 border-l-[0.5px] border-hairline pl-2")
              .children(
                ...rangeTabs.map((tab) =>
                  Button(h, {
                    variant: model.range === tab.id ? "pill-active" : "pill-ghost",
                    size: "pill",
                    onPress: AnalyticsScreenMsg.SelectedRange({ range: tab.id }),
                  })
                    .key(`range-${tab.id}`)
                    .attr("aria-pressed", model.range === tab.id ? "true" : "false")
                    .children(tab.label),
                ),
              ),
          ),
      ),
      model.tab === "short-links"
        ? ShortLinksTab(h, {
            key: `short-links-tab-${h.props.workspaceId}`,
            props: {
              workspaceId: h.props.workspaceId,
              from: dayRange.from,
              to: dayRange.to,
              selectedAccountId: model.selectedAccountId,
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
    );
  },
});
