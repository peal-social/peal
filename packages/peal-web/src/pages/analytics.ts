import { DateTime, Effect, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { CalendarDay, calendarDayOf } from "peal-domain-shared/CalendarDay";
import { platformMark } from "peal-ui/effect/brand-mark";
import { uiBarChart } from "peal-ui/effect/chart";
import {
  uiCard,
  uiEmptyState,
  uiMetricTile,
  uiSkeleton,
  uiTable,
  uiTableBody,
  uiTableCell,
  uiTableHead,
  uiTableHeader,
  uiTableRow,
  uiToggleGroup,
} from "peal-ui/effect/primitives";
import { uiViewBar } from "peal-ui/effect/workspace/view-bar";
import { AnalyticsUI } from "#api/domain-ui.ts";
import { readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { CurrentCalendarDayQuery } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";

const AnalyticsMsg = UiSchema.TaggedEnum({
  ChangedChartMode: { mode: Schema.Literals(["chart", "table"]) },
  ChangedRange: { days: Schema.Number },
  ClickedRetry: {},
});

const retryAnalyticsCmd = Command.make("Analytics/Retry", {}, () =>
  AnalyticsUI.Summary.invalidate().pipe(Effect.andThen(AnalyticsUI.Days.invalidate())),
);

const rangeBounds = (
  today: CalendarDay,
  days: number,
): { readonly from: CalendarDay; readonly to: CalendarDay } => {
  const endInstant = DateTime.makeUnsafe(`${today}T00:00:00Z`);
  const startInstant = DateTime.subtract(endInstant, { days });

  return {
    from: calendarDayOf(startInstant),
    to: today,
  };
};

export const AnalyticsPage = Html.component({
  message: AnalyticsMsg,
  model: Schema.Struct({
    chartMode: Schema.Literals(["chart", "table"]),
    days: Schema.Number,
  }),
  name: "AnalyticsPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    daily: {
      args: ({ model, queries }) => {
        const today = AsyncResult.value(queries.today);

        if (Option.isNone(today)) {
          return;
        }

        const bounds = rangeBounds(today.value, model.days);

        return {
          input: {
            from: bounds.from,
            to: bounds.to,
          },
        };
      },
      query: AnalyticsUI.Days,
    },
    summary: {
      args: ({ model, queries }) => {
        const today = AsyncResult.value(queries.today);

        if (Option.isNone(today)) {
          return;
        }

        const bounds = rangeBounds(today.value, model.days);

        return {
          input: {
            from: bounds.from,
            to: bounds.to,
          },
        };
      },
      query: AnalyticsUI.Summary,
    },
    today: {
      args: () => ({}),
      query: CurrentCalendarDayQuery,
    },
  },
}).make({
  init: () => ({ chartMode: "chart", days: 30 }),
  update: {
    ChangedChartMode: ($, { mode }) => $.evolve({ chartMode: mode }),
    ChangedRange: ($, { days }) => $.evolve({ days }),
    ClickedRetry: ($) => $.run(retryAnalyticsCmd.make().pipe(Command.asNoop)),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const summaryFailure = readFailureOf(h.queries.summary);
    const dailyFailure = readFailureOf(h.queries.daily);
    const daySuffix = h.props.locale === "fr" ? "j" : "d";

    return h.div.class("flex min-h-0 min-w-0 flex-1 flex-col").children(
      uiViewBar(h, {
        left: uiToggleGroup(h, {
          ariaLabel: tr.t("Lists.period"),
          items: [
            { label: `7${daySuffix}`, value: "7" },
            { label: `30${daySuffix}`, value: "30" },
            { label: `90${daySuffix}`, value: "90" },
          ],
          key: "analytics-range",
          onChange: (values) => {
            const parsed = Number(values[0] ?? "30");

            return AnalyticsMsg.ChangedRange({
              days: parsed === 7 || parsed === 90 ? parsed : 30,
            });
          },
          value: [String(model.days)],
          variant: "pill",
        }),
        right: h.span
          .class("font-mono text-xs tabular-nums text-ink-tertiary")
          .children(tr.t("Lists.lastDays", { days: model.days })),
      }),
      h.div.class("mx-auto flex w-full min-w-0 max-w-5xl flex-col gap-5 p-6").children(
        // Summary organic KPIs (STRICT: organic metrics only — never summed with paid metrics)
        Option.match(AsyncResult.value(h.queries.summary), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.summary)
              ? readFailureAlert(h, summaryFailure, {
                  fallbackKey: "Analytics.page.loadFailed",
                  locale: h.props.locale,
                  onRetry: AnalyticsMsg.ClickedRetry(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : h.div
                  .class("grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-4")
                  .children(
                    uiSkeleton(h, "h-20 w-full"),
                    uiSkeleton(h, "h-20 w-full"),
                    uiSkeleton(h, "h-20 w-full"),
                    uiSkeleton(h, "h-20 w-full"),
                  ),
          onSome: (summary) => {
            const { socialAccounts, totals } = summary;

            const metrics: readonly (readonly [string, string])[] = [
              [
                tr.t("Analytics.metric", { metric: "impressions" }),
                totals.impressions === null ? "—" : tr.number(totals.impressions),
              ],
              [
                tr.t("Analytics.metric", { metric: "engagement" }),
                tr.number(totals.likes + totals.comments + totals.shares),
              ],
              [tr.t("Analytics.metric", { metric: "likes" }), tr.number(totals.likes)],
              [tr.t("Analytics.metric", { metric: "replies" }), tr.number(totals.comments)],
            ];

            return h.div.class("flex min-w-0 flex-col gap-4").children(
              AsyncResult.isFailure(h.queries.summary) &&
                readFailureAlert(h, summaryFailure, {
                  fallbackKey: "Analytics.page.loadFailed",
                  locale: h.props.locale,
                  onRetry: AnalyticsMsg.ClickedRetry(),
                  tr,
                  workspaceId: h.props.workspaceId,
                }),
              h.div.class("grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-4").children(
                ...metrics.map(([label, val]) =>
                  uiMetricTile(h, {
                    label,
                    value: val,
                  }),
                ),
              ),
              totals.impressions === null &&
                totals.posts > 0 &&
                h.p
                  .class("text-xs text-ink-tertiary")
                  .children(tr.t("Analytics.page.noImpressions")),
              socialAccounts.length > 0 &&
                uiTable(
                  h,
                  { className: "text-xs" },
                  uiTableHeader(
                    h,
                    uiTableRow(
                      h,
                      undefined,
                      uiTableHead(h, undefined, tr.t("Platforms.columns.platform")),
                      uiTableHead(h, "text-right", tr.t("Analytics.metric", { metric: "posts" })),
                      uiTableHead(
                        h,
                        "text-right",
                        tr.t("Analytics.metric", { metric: "followers" }),
                      ),
                      uiTableHead(h, "text-right", tr.t("Analytics.metric", { metric: "likes" })),
                      uiTableHead(h, "text-right", tr.t("Analytics.metric", { metric: "replies" })),
                      uiTableHead(h, "text-right", tr.t("Analytics.metric", { metric: "reposts" })),
                    ),
                  ),
                  uiTableBody(
                    h,
                    ...socialAccounts.map((acc) =>
                      uiTableRow(
                        h,
                        undefined,
                        uiTableCell(
                          h,
                          "font-medium text-foreground",
                          h.span
                            .class("inline-flex items-center gap-2")
                            .children(
                              platformMark(h, acc.platform, "size-3.5 shrink-0"),
                              tr.t("ChannelsPage.platform", { platform: acc.platform }),
                            ),
                        ),
                        uiTableCell(
                          h,
                          "text-right font-mono tabular-nums",
                          tr.number(acc.totals.posts),
                        ),
                        uiTableCell(
                          h,
                          "text-right font-mono tabular-nums",
                          acc.followers === null ? "—" : tr.number(acc.followers),
                        ),
                        uiTableCell(
                          h,
                          "text-right font-mono tabular-nums",
                          tr.number(acc.totals.likes),
                        ),
                        uiTableCell(
                          h,
                          "text-right font-mono tabular-nums",
                          tr.number(acc.totals.comments),
                        ),
                        uiTableCell(
                          h,
                          "text-right font-mono tabular-nums",
                          tr.number(acc.totals.shares),
                        ),
                      ).key(acc.socialAccountId),
                    ),
                  ),
                ),
            );
          },
        }),
        // Daily organic engagement chart / table powered by peal-ui/effect/chart
        uiCard(h, "min-w-0 gap-3 p-4").children(
          h.div.class("flex flex-wrap items-center justify-between gap-2").children(
            h.div
              .class("flex min-w-0 flex-col gap-0.5")
              .children(
                h.h2
                  .class("text-sm font-medium text-foreground")
                  .children(tr.t("Analytics.chart.title")),
                h.p
                  .class("text-xs text-ink-tertiary")
                  .children(tr.t("Analytics.chart.description")),
              ),
            uiToggleGroup(h, {
              ariaLabel: tr.t("Analytics.chart.views"),
              items: [
                { label: tr.t("Analytics.chart.chart"), value: "chart" },
                { label: tr.t("Analytics.chart.table"), value: "table" },
              ],
              key: "analytics-chart-mode",
              onChange: (values) =>
                AnalyticsMsg.ChangedChartMode({
                  mode: values[0] === "table" ? "table" : "chart",
                }),
              value: [model.chartMode],
              variant: "pill",
            }),
          ),
          Option.match(AsyncResult.value(h.queries.daily), {
            onNone: () =>
              AsyncResult.isFailure(h.queries.daily)
                ? readFailureAlert(h, dailyFailure, {
                    fallbackKey: "Analytics.page.loadFailed",
                    locale: h.props.locale,
                    onRetry: AnalyticsMsg.ClickedRetry(),
                    tr,
                    workspaceId: h.props.workspaceId,
                  })
                : uiSkeleton(h, "h-52 w-full"),
            onSome: (daily) =>
              h.div.class("flex min-w-0 flex-col gap-3").children(
                AsyncResult.isFailure(h.queries.daily) &&
                  readFailureAlert(h, dailyFailure, {
                    fallbackKey: "Analytics.page.loadFailed",
                    locale: h.props.locale,
                    onRetry: AnalyticsMsg.ClickedRetry(),
                    tr,
                    workspaceId: h.props.workspaceId,
                  }),
                daily.days.length === 0
                  ? uiEmptyState(h, { title: tr.t("Analytics.page.empty") })
                  : model.chartMode === "table"
                    ? uiTable(
                        h,
                        { className: "text-xs" },
                        uiTableHeader(
                          h,
                          uiTableRow(
                            h,
                            undefined,
                            uiTableHead(h, undefined, tr.t("Analytics.chart.day")),
                            uiTableHead(h, undefined, tr.t("Platforms.columns.platform")),
                            uiTableHead(
                              h,
                              "text-right",
                              tr.t("Analytics.metric", { metric: "followers" }),
                            ),
                            uiTableHead(
                              h,
                              "text-right",
                              tr.t("Analytics.metric", { metric: "views" }),
                            ),
                            uiTableHead(
                              h,
                              "text-right",
                              tr.t("Analytics.metric", { metric: "reach" }),
                            ),
                          ),
                        ),
                        uiTableBody(
                          h,
                          ...daily.days.map((row) =>
                            uiTableRow(
                              h,
                              undefined,
                              uiTableCell(h, "font-mono tabular-nums", row.day),
                              uiTableCell(
                                h,
                                undefined,
                                tr.t("ChannelsPage.platform", { platform: row.platform }),
                              ),
                              uiTableCell(
                                h,
                                "text-right font-mono tabular-nums",
                                row.followers === null ? "—" : tr.number(row.followers),
                              ),
                              uiTableCell(
                                h,
                                "text-right font-mono tabular-nums",
                                row.views === null ? "—" : tr.number(row.views),
                              ),
                              uiTableCell(
                                h,
                                "text-right font-mono tabular-nums",
                                row.reach === null ? "—" : tr.number(row.reach),
                              ),
                            ).key(`${row.socialAccountId}-${row.day}`),
                          ),
                        ),
                      )
                    : h.div.class("min-w-0 overflow-hidden").children(
                        uiBarChart(
                          h,
                          daily.days.map((row) => ({
                            label: row.day.slice(5),
                            value: row.views ?? row.reach ?? 0,
                          })),
                          { ariaLabel: tr.t("Analytics.chart.title"), height: 220 },
                        ),
                      ),
              ),
          }),
        ),
      ),
    );
  },
});
