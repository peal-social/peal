import { DateTime, Effect, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { CalendarDay, calendarDayOf } from "peal-domain-shared/CalendarDay";
import { uiButton, uiCard, uiEmptyState, uiSkeleton } from "peal-ui/effect/primitives";
import { AnalyticsUI } from "#api/domain-ui.ts";
import { readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { CurrentCalendarDayQuery } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { svgBarChart } from "#ui/widgets.ts";

const AnalyticsMsg = UiSchema.TaggedEnum({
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
  init: () => ({ days: 30 }),
  update: {
    ChangedRange: ($, { days }) => $.evolve({ days }),
    ClickedRetry: ($) => $.run(retryAnalyticsCmd.make().pipe(Command.asNoop)),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const summaryFailure = readFailureOf(h.queries.summary);
    const dailyFailure = readFailureOf(h.queries.daily);

    return h.div.class("mx-auto flex max-w-5xl flex-col gap-6 p-6").children(
      // Range selector
      h.div.class("flex items-center gap-1.5").children(
        ...[7, 30, 90].map((d) =>
          uiButton(h, {
            onPress: AnalyticsMsg.ChangedRange({ days: d }),
            size: "sm",
            variant: model.days === d ? "secondary" : "ghost",
          })
            .key(String(d))
            .children(`${String(d)}d`),
        ),
      ),
      // Summary KPIs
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
                .class("grid gap-4 sm:grid-cols-4")
                .children(
                  uiSkeleton(h, "h-24 w-full"),
                  uiSkeleton(h, "h-24 w-full"),
                  uiSkeleton(h, "h-24 w-full"),
                  uiSkeleton(h, "h-24 w-full"),
                ),
        onSome: (summary) => {
          const { totals } = summary;

          const metrics: readonly (readonly [string, number])[] = [
            [tr.t("Analytics.metric", { metric: "impressions" }), totals.impressions ?? 0],
            [
              tr.t("Analytics.metric", { metric: "engagement" }),
              totals.likes + totals.comments + totals.shares,
            ],
            [tr.t("Analytics.metric", { metric: "likes" }), totals.likes],
            [tr.t("Analytics.metric", { metric: "replies" }), totals.comments],
          ];

          return h.div.class("flex flex-col gap-3").children(
            AsyncResult.isFailure(h.queries.summary) &&
              readFailureAlert(h, summaryFailure, {
                fallbackKey: "Analytics.page.loadFailed",
                locale: h.props.locale,
                onRetry: AnalyticsMsg.ClickedRetry(),
                tr,
                workspaceId: h.props.workspaceId,
              }),
            h.div.class("grid gap-4 sm:grid-cols-4").children(
              ...metrics.map(([label, val]) =>
                uiCard(h)
                  .key(label)
                  .children(
                    h.span.class("text-xs text-muted-foreground").children(label),
                    h.span
                      .class("text-2xl font-semibold tabular-nums text-foreground")
                      .children(tr.number(val)),
                  ),
              ),
            ),
          );
        },
      }),
      // Daily engagement chart
      uiCard(h).children(
        h.h2.class("text-sm font-medium text-foreground").children(tr.t("Analytics.chart.title")),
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
            h.div.class("flex flex-col gap-3").children(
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
                : svgBarChart(
                    h,
                    daily.days.map((row) => ({
                      label: row.day.slice(5),
                      value: row.views ?? row.reach ?? 0,
                    })),
                    { ariaLabel: tr.t("Analytics.chart.title") },
                  ),
            ),
        }),
      ),
    );
  },
});
