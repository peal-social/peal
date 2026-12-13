import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { ExternalLink } from "lucide";
import { engagementOf, engagementRateOf } from "peal-domain-analytics/Metrics";
import type { SocialAccountDayRow, Totals } from "peal-domain-analytics/Snapshots";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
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
import { AnalyticsUI, SocialAccountsUI } from "#sync/domain";
import { DenialTagSchema, extractQueryDenialTag, isRejectionQueryCause } from "#sync/refusals";
import { Badge, BadgeDot } from "#ui/badge";
import { Button } from "#ui/button";
import { Empty } from "#ui/empty";
import { EmptyAnalyticsIllustration } from "#ui/empty-illustrations";
import { AlertBanner } from "#ui/feedback";

const RangeKeySchema = Schema.Literals(["7d", "30d", "90d"]);
type RangeKey = typeof RangeKeySchema.Type;

const rangeTabs: ReadonlyArray<{
  readonly id: RangeKey;
  readonly label: string;
  readonly days: number;
}> = [
  { id: "7d", label: t("analytics.range.7d"), days: 7 },
  { id: "30d", label: t("analytics.range.30d"), days: 30 },
  { id: "90d", label: t("analytics.range.90d"), days: 90 },
];

const normalizeRange = (raw: string | null | undefined): RangeKey =>
  raw === "7d" || raw === "30d" || raw === "90d" ? raw : "30d";

const rangeDaysOf = (range: RangeKey): number =>
  rangeTabs.find((tab) => tab.id === range)?.days ?? 30;

const utcDayRangeFor = (
  anchorMs: number,
  range: RangeKey,
): { readonly from: CalendarDay; readonly to: CalendarDay } => {
  const days = rangeDaysOf(range);
  const end = DateTime.makeUnsafe(anchorMs);
  const start = DateTime.subtract(end, { days: days - 1 });
  return {
    from: CalendarDay.make(DateTime.formatIsoDateUtc(start)),
    to: CalendarDay.make(DateTime.formatIsoDateUtc(end)),
  };
};

const formatCount = (value: number | null): string =>
  value === null ? t("analytics.notReported") : value.toLocaleString("en-US");

const formatRate = (rate: number | null): string =>
  rate === null ? t("analytics.notReported") : `${rate.toFixed(2)}%`;

/**
 * Computes period-over-period percentage change ONLY when `previousKept` is true
 * and both current and previous counts are non-null (and previous > 0), never
 * fabricating growth from missing retention or null platform metrics.
 */
export const formatPeriodDelta = (
  current: number | null,
  previous: number | null,
  previousKept: boolean,
): { readonly text: string; readonly positive: boolean } | null => {
  if (!previousKept || current === null || previous === null || previous <= 0) {
    return null;
  }
  const pct = Math.round(((current - previous) / previous) * 100);
  if (pct === 0) {
    return { text: "0%", positive: true };
  }
  return { text: `${pct > 0 ? "+" : ""}${pct}%`, positive: pct > 0 };
};

interface DailyPoint {
  readonly day: string;
  readonly value: number | null;
}

const aggregateDailyMetric = (
  rows: ReadonlyArray<SocialAccountDayRow>,
  metric: "views" | "reach",
): ReadonlyArray<DailyPoint> => {
  const buckets = new Map<string, { sum: number; hasValue: boolean }>();
  for (const row of rows) {
    const existing = buckets.get(row.day) ?? { sum: 0, hasValue: false };
    const val = metric === "views" ? row.views : row.reach;
    if (val !== null) {
      existing.sum += val;
      existing.hasValue = true;
    }
    buckets.set(row.day, existing);
  }
  return [...buckets.entries()]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([day, agg]) => ({ day, value: agg.hasValue ? agg.sum : null }));
};

const renderTrendSvg = <Msg>(
  h: Html.H<Msg>,
  points: ReadonlyArray<DailyPoint>,
  metricLabel: string,
) => {
  const present = points.filter(
    (p): p is { readonly day: string; readonly value: number } => p.value !== null,
  );
  if (present.length === 0) {
    return h.p
      .class("m-0 py-8 text-center text-xs text-ink-tertiary")
      .children(t("analytics.chartEmpty"));
  }
  const width = 640;
  const height = 148;
  const padX = 16;
  const padY = 16;
  const plotW = width - padX * 2;
  const plotH = height - padY * 2;
  const maxVal = Math.max(1, ...present.map((p) => p.value));
  const stepX = present.length === 1 ? 0 : plotW / (present.length - 1);

  const coords = present.map((pt, idx) => ({
    x: present.length === 1 ? padX + plotW / 2 : padX + idx * stepX,
    y: padY + plotH - (pt.value / maxVal) * plotH,
    day: pt.day,
    value: pt.value,
  }));

  const lineD = coords
    .map((c, idx) => `${idx === 0 ? "M" : "L"}${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(" ");
  const areaD =
    coords.length > 1
      ? `${lineD} L${coords[coords.length - 1]!.x.toFixed(1)} ${(padY + plotH).toFixed(1)} L${coords[0]!.x.toFixed(1)} ${(padY + plotH).toFixed(1)} Z`
      : "";

  return h.div.class("flex flex-col gap-2").children(
    h
      .el("svg")
      .attrs({
        role: "img",
        "aria-label":
          present.length === 1
            ? t("analytics.chartSummaryOne", { metric: metricLabel })
            : t("analytics.chartSummary", { metric: metricLabel, count: present.length }),
        viewBox: `0 0 ${width} ${height}`,
        class: "h-[150px] w-full overflow-visible",
      })
      .children(
        h.el("line").attrs({
          x1: String(padX),
          y1: String(padY + plotH),
          x2: String(width - padX),
          y2: String(padY + plotH),
          stroke: "var(--peal-border-hairline)",
          "stroke-width": "1",
        }),
        areaD === ""
          ? undefined
          : h.el("path").attrs({
              d: areaD,
              fill: "var(--peal-accent)",
              "fill-opacity": "0.12",
            }),
        coords.length > 1
          ? h.el("path").attrs({
              d: lineD,
              fill: "none",
              stroke: "var(--peal-accent)",
              "stroke-width": "2",
              "stroke-linecap": "round",
              "stroke-linejoin": "round",
            })
          : undefined,
        ...coords.map((pt) =>
          h.el("circle").attrs({
            cx: pt.x.toFixed(1),
            cy: pt.y.toFixed(1),
            r: "3",
            fill: "var(--peal-accent)",
          }),
        ),
      ),
    h.div
      .class("flex items-center justify-between text-[11px] text-ink-tertiary tabular-nums")
      .children(
        h.span.children(present[0]!.day),
        h.span.children(
          `${metricLabel}: ${present.reduce((sum, pt) => sum + pt.value, 0).toLocaleString("en-US")}`,
        ),
        h.span.children(present[present.length - 1]!.day),
      ),
  );
};

const AnalyticsScreenProps = Schema.Struct({
  workspace: Schema.String,
  workspaceId: WorkspaceId,
  initialView: Schema.optionalKey(Schema.String),
});

const AnalyticsScreenModel = Schema.Struct({
  range: RangeKeySchema,
  anchorMs: Schema.Finite,
  selectedAccountId: Schema.NullOr(SocialAccountId),
  chartMetric: Schema.Literals(["views", "reach"]),
  errorBanner: Schema.NullOr(Schema.String),
  handledDenial: Schema.NullOr(DenialTagSchema),
});

const AnalyticsScreenMsg = UiSchema.TaggedEnum({
  SyncedExternalSearch: { view: Schema.NullOr(Schema.String) },
  SelectedRange: { range: RangeKeySchema },
  SelectedChannel: { accountId: Schema.NullOr(SocialAccountId) },
  SelectedChartMetric: { metric: Schema.Literals(["views", "reach"]) },
  DetectedDenial: { tag: DenialTagSchema },
  PermissionDenied: {},
  QueryRecovered: {},
  DismissedError: {},
});

const AnalyticsScreenEvents = UiSchema.TaggedEnum({
  WorkspaceRevoked: { workspaceId: WorkspaceId },
});

/**
 * Live Analytics screen backed by `AnalyticsUI.Comparison`, `AnalyticsUI.Days`,
 * and `AnalyticsUI.Posts`. Strictly preserves null-vs-zero semantics and only
 * computes period-over-period deltas when `previousKept` is true.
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
  init: ({ props }) => ({
    range: normalizeRange(props.initialView),
    anchorMs: DateTime.toEpochMillis(DateTime.nowUnsafe()),
    selectedAccountId: null,
    chartMetric: "views",
    errorBanner: null,
    handledDenial: null,
  }),
  update: {
    SyncedExternalSearch: ($, { view }) => {
      const nextRange = normalizeRange(view);
      return $.model.range === nextRange ? $.model : $.evolve({ range: nextRange });
    },
    SelectedRange: ($, { range }) =>
      $.evolve({ range, errorBanner: null }).run(
        Router.replace(
          AppRoute,
          AppRoute.WorkspaceAnalytics({
            params: { workspace: $.props.workspace },
            search: range === "30d" ? {} : { view: range },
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
    const chartPoints = aggregateDailyMetric(filteredDays, model.chartMetric);
    const publishedPosts = [...(postsVal?.posts ?? [])].toSorted(
      (a, b) => DateTime.toEpochMillis(b.publishedAt) - DateTime.toEpochMillis(a.publishedAt),
    );

    const hasAnyData = accounts.length > 0 || publishedPosts.length > 0 || filteredDays.length > 0;

    const renderKpiCard = (
      label: string,
      value: string,
      delta: { readonly text: string; readonly positive: boolean } | null,
    ) =>
      h.div
        .class(
          "flex flex-col gap-1 rounded-control border-[0.5px] border-hairline bg-surface-subtle p-3",
        )
        .children(
          h.span.class("text-[11px] font-medium text-ink-tertiary").children(label),
          h.div
            .class("flex items-baseline justify-between gap-2")
            .children(
              h.span
                .class("text-lg font-semibold tracking-[-0.02em] text-ink-primary tabular-nums")
                .children(value),
              delta === null
                ? undefined
                : h.span
                    .class(
                      cn(
                        "rounded-full px-1.5 py-0.5 text-[11px] font-medium tabular-nums",
                        delta.positive
                          ? "bg-success-soft text-success-text"
                          : "bg-danger-soft text-danger-text",
                      ),
                    )
                    .children(delta.text),
            ),
        );

    const buildKpis = (current: Totals, previous: Totals | undefined) => {
      const curEngagement = engagementOf(current);
      const prevEngagement = previous === undefined ? null : engagementOf(previous);
      return [
        renderKpiCard(
          t("analytics.kpi.posts"),
          formatCount(current.posts),
          formatPeriodDelta(current.posts, previous?.posts ?? null, previousKept),
        ),
        renderKpiCard(
          t("analytics.kpi.impressions"),
          formatCount(current.impressions),
          formatPeriodDelta(current.impressions, previous?.impressions ?? null, previousKept),
        ),
        renderKpiCard(
          t("analytics.kpi.reach"),
          formatCount(current.reach),
          formatPeriodDelta(current.reach, previous?.reach ?? null, previousKept),
        ),
        renderKpiCard(
          t("analytics.kpi.engagement"),
          formatCount(curEngagement),
          formatPeriodDelta(curEngagement, prevEngagement, previousKept),
        ),
        renderKpiCard(
          t("analytics.kpi.engagementRate"),
          formatRate(engagementRateOf(current)),
          null,
        ),
      ];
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
            h.div
              .class("flex min-w-0 items-center gap-1.5")
              .children(
                SidebarDrawerTrigger(h, { key: "analytics-sidebar-trigger", props: {} }),
                h.h1
                  .class("m-0 truncate pl-1.5 text-[13px] font-medium text-ink-primary")
                  .children(t("analytics.title")),
              ),
            h.div.class("flex items-center gap-1").children(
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
        accounts.length === 0
          ? undefined
          : h.div
              .class(
                "flex items-center gap-1.5 overflow-x-auto border-b-[0.5px] border-hairline px-2 py-2",
              )
              .children(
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
              ),
      ),
      AlertBanner(h, {
        message: alertText,
        onDismiss: model.errorBanner === null ? undefined : AnalyticsScreenMsg.DismissedError(),
        class: "mx-2 mt-1.5",
      }),
      h.div
        .class(
          "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 py-3 " +
            "pb-[calc(5.5rem+env(safe-area-inset-bottom))] tablet:pb-6",
        )
        .children(
          compLoading
            ? h.div
                .attrs({ role: "status", "aria-live": "polite" })
                .class("flex flex-1 items-center justify-center p-8 text-xs text-ink-tertiary")
                .children(t("analytics.loading"))
            : !hasAnyData
              ? Empty(h, {
                  illustration: EmptyAnalyticsIllustration(h),
                  title: t("analytics.emptyTitle"),
                  description: t("analytics.emptyDescription"),
                })
              : h.div.class("flex flex-col gap-4").children(
                  selectedCurrent === undefined
                    ? undefined
                    : h.section
                        .attr("aria-label", t("analytics.title"))
                        .class("grid grid-cols-2 gap-2.5 tablet:grid-cols-3 desktop:grid-cols-5")
                        .children(...buildKpis(selectedCurrent, selectedPrevious)),
                  h.section
                    .class(
                      "flex flex-col gap-2 rounded-control border-[0.5px] border-hairline bg-canvas p-3",
                    )
                    .children(
                      h.div.class("flex flex-wrap items-center justify-between gap-2").children(
                        h.h2
                          .class("m-0 text-[13px] font-medium text-ink-primary")
                          .children(t("analytics.chartTitle")),
                        h.div.class("flex items-center gap-1").children(
                          Button(h, {
                            variant: model.chartMetric === "views" ? "pill-active" : "pill-ghost",
                            size: "pill",
                            onPress: AnalyticsScreenMsg.SelectedChartMetric({ metric: "views" }),
                          })
                            .attr("aria-pressed", model.chartMetric === "views" ? "true" : "false")
                            .children(t("analytics.chartMetricViews")),
                          Button(h, {
                            variant: model.chartMetric === "reach" ? "pill-active" : "pill-ghost",
                            size: "pill",
                            onPress: AnalyticsScreenMsg.SelectedChartMetric({ metric: "reach" }),
                          })
                            .attr("aria-pressed", model.chartMetric === "reach" ? "true" : "false")
                            .children(t("analytics.chartMetricReach")),
                        ),
                      ),
                      renderTrendSvg(
                        h,
                        chartPoints,
                        model.chartMetric === "views"
                          ? t("analytics.chartMetricViews")
                          : t("analytics.chartMetricReach"),
                      ),
                    ),
                  accounts.length === 0
                    ? undefined
                    : h.section
                        .class(
                          "flex flex-col gap-2 rounded-control border-[0.5px] border-hairline bg-canvas p-3",
                        )
                        .children(
                          h.h2
                            .class("m-0 text-[13px] font-medium text-ink-primary")
                            .children(t("analytics.channelsTitle")),
                          h.div.class("w-full overflow-x-auto").children(
                            h.table.class("w-full border-collapse text-left text-xs").children(
                              h.thead.children(
                                h.tr
                                  .class("border-b-[0.5px] border-hairline text-ink-tertiary")
                                  .children(
                                    h.th
                                      .attr("scope", "col")
                                      .class("py-1.5 pr-3 font-medium")
                                      .children(t("analytics.channels.channel")),
                                    h.th
                                      .attr("scope", "col")
                                      .class("py-1.5 px-2 text-right font-medium")
                                      .children(t("analytics.channels.followers")),
                                    h.th
                                      .attr("scope", "col")
                                      .class("py-1.5 px-2 text-right font-medium")
                                      .children(t("analytics.channels.posts")),
                                    h.th
                                      .attr("scope", "col")
                                      .class("py-1.5 px-2 text-right font-medium")
                                      .children(t("analytics.channels.impressions")),
                                    h.th
                                      .attr("scope", "col")
                                      .class("py-1.5 pl-2 text-right font-medium")
                                      .children(t("analytics.channels.engagement")),
                                  ),
                              ),
                              h.tbody.children(
                                ...accounts.map((line) => {
                                  const summary = channelSummaryOf(line.socialAccountId, roster);
                                  const platform = platformMetaOf(line.platform);
                                  return h.tr
                                    .key(`ch-row-${line.socialAccountId}`)
                                    .class("border-b-[0.5px] border-hairline last:border-b-0")
                                    .children(
                                      h.td
                                        .class("py-2 pr-3")
                                        .children(
                                          Badge(h).children(
                                            BadgeDot(h, platform.color),
                                            summary.label,
                                          ),
                                        ),
                                      h.td
                                        .class("py-2 px-2 text-right text-ink-primary tabular-nums")
                                        .children(formatCount(line.followers)),
                                      h.td
                                        .class("py-2 px-2 text-right text-ink-primary tabular-nums")
                                        .children(formatCount(line.totals.posts)),
                                      h.td
                                        .class("py-2 px-2 text-right text-ink-primary tabular-nums")
                                        .children(formatCount(line.totals.impressions)),
                                      h.td
                                        .class("py-2 pl-2 text-right text-ink-primary tabular-nums")
                                        .children(formatCount(engagementOf(line.totals))),
                                    );
                                }),
                              ),
                            ),
                          ),
                        ),
                  h.section
                    .class(
                      "flex flex-col gap-2 rounded-control border-[0.5px] border-hairline bg-canvas p-3",
                    )
                    .children(
                      h.h2
                        .class("m-0 text-[13px] font-medium text-ink-primary")
                        .children(t("analytics.postsTitle")),
                      publishedPosts.length === 0
                        ? h.p
                            .class("m-0 py-4 text-xs text-ink-tertiary")
                            .children(t("analytics.postsEmpty"))
                        : h.div.class("w-full overflow-x-auto").children(
                            h.table.class("w-full border-collapse text-left text-xs").children(
                              h.thead.children(
                                h.tr
                                  .class("border-b-[0.5px] border-hairline text-ink-tertiary")
                                  .children(
                                    h.th
                                      .attr("scope", "col")
                                      .class("py-1.5 pr-3 font-medium")
                                      .children(t("analytics.posts.post")),
                                    h.th
                                      .attr("scope", "col")
                                      .class("py-1.5 px-2 font-medium")
                                      .children(t("analytics.posts.published")),
                                    h.th
                                      .attr("scope", "col")
                                      .class("py-1.5 px-2 text-right font-medium")
                                      .children(t("analytics.posts.impressions")),
                                    h.th
                                      .attr("scope", "col")
                                      .class("py-1.5 px-2 text-right font-medium")
                                      .children(t("analytics.posts.engagement")),
                                    h.th
                                      .attr("scope", "col")
                                      .class("py-1.5 pl-2 text-right font-medium")
                                      .children(t("analytics.posts.rate")),
                                  ),
                              ),
                              h.tbody.children(
                                ...publishedPosts.map((row) => {
                                  const platform = platformMetaOf(row.platform);
                                  const safeLink =
                                    row.permalink === null ? null : webAddress(row.permalink);
                                  const rate =
                                    row.latest === null ? null : engagementRateOf(row.latest);
                                  const eng = row.latest === null ? null : engagementOf(row.latest);
                                  const postCode = shortEntityCode(row.postId ?? row.targetId);
                                  return h.tr
                                    .key(`post-an-${row.targetId}`)
                                    .class("border-b-[0.5px] border-hairline last:border-b-0")
                                    .children(
                                      h.td.class("py-2 pr-3").children(
                                        h.div.class("flex items-center gap-1.5").children(
                                          Badge(h).children(BadgeDot(h, platform.color), postCode),
                                          safeLink === null
                                            ? undefined
                                            : h.a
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
                                                .children(
                                                  icon(h, ExternalLink, { class: "size-3.5" }),
                                                ),
                                        ),
                                      ),
                                      h.td
                                        .class("py-2 px-2 text-ink-secondary tabular-nums")
                                        .children(
                                          formatShortDate(DateTime.toEpochMillis(row.publishedAt)),
                                        ),
                                      h.td
                                        .class("py-2 px-2 text-right text-ink-primary tabular-nums")
                                        .children(formatCount(row.latest?.impressions ?? null)),
                                      h.td
                                        .class("py-2 px-2 text-right text-ink-primary tabular-nums")
                                        .children(formatCount(eng)),
                                      h.td
                                        .class("py-2 pl-2 text-right text-ink-primary tabular-nums")
                                        .children(formatRate(rate)),
                                    );
                                }),
                              ),
                            ),
                          ),
                    ),
                ),
        ),
    );
  },
});
