import { Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { uiAlert, uiButton, uiCard, uiEmptyState, uiSkeleton } from "peal-ui/effect/primitives";
import { AnalyticsUI } from "#api/domain-ui.ts";
import { createTranslator } from "#i18n/translator.ts";
import { svgBarChart } from "#ui/widgets.ts";

const AnalyticsMsg = UiSchema.TaggedEnum({
  ChangedRange: { days: Schema.Number },
});

const rangeBounds = (days: number) => {
  const end = new Date();
  const start = new Date(end.getTime() - days * 86_400_000);

  return {
    from: start.toISOString().slice(0, 10),
    to: end.toISOString().slice(0, 10),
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
      args: ({ model, props }) => {
        const bounds = rangeBounds(model.days);

        return {
          input: {
            from: bounds.from,
            to: bounds.to,
            workspaceId: WorkspaceId.make(props.workspaceId),
          } as never,
        };
      },
      query: AnalyticsUI.Days,
    },
    summary: {
      args: ({ model, props }) => {
        const bounds = rangeBounds(model.days);

        return {
          input: {
            from: bounds.from,
            to: bounds.to,
            workspaceId: WorkspaceId.make(props.workspaceId),
          } as never,
        };
      },
      query: AnalyticsUI.Summary,
    },
  },
}).make({
  init: () => ({ days: 30 }),
  update: {
    ChangedRange: ($, { days }) => $.evolve({ days }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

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
      AsyncResult.match(h.queries.summary, {
        onFailure: () =>
          uiAlert(h, {
            description: tr.t("Analytics.page.loadFailed"),
            variant: "destructive",
          }),
        onInitial: () =>
          h.div
            .class("grid gap-4 sm:grid-cols-4")
            .children(
              uiSkeleton(h, "h-24 w-full"),
              uiSkeleton(h, "h-24 w-full"),
              uiSkeleton(h, "h-24 w-full"),
              uiSkeleton(h, "h-24 w-full"),
            ),
        onSuccess: ({ value }) => {
          const totals = value.totals as Record<string, number | undefined>;

          const metrics: readonly (readonly [string, number])[] = [
            [
              tr.t("Analytics.metric", { metric: "impressions" }),
              totals["views"] ?? totals["impressions"] ?? 0,
            ],
            [tr.t("Analytics.metric", { metric: "engagement" }), totals["engagements"] ?? 0],
            [tr.t("Analytics.metric", { metric: "likes" }), totals["likes"] ?? 0],
            [tr.t("Analytics.metric", { metric: "replies" }), totals["comments"] ?? 0],
          ];

          return h.div.class("grid gap-4 sm:grid-cols-4").children(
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
          );
        },
      }),
      // Daily engagement chart
      uiCard(h).children(
        h.h2.class("text-sm font-medium text-foreground").children(tr.t("Analytics.chart.title")),
        AsyncResult.match(h.queries.daily, {
          onFailure: () =>
            uiAlert(h, {
              description: tr.t("Analytics.page.loadFailed"),
              variant: "destructive",
            }),
          onInitial: () => uiSkeleton(h, "h-52 w-full"),
          onSuccess: ({ value }) => {
            const rows = value.days ?? [];

            return rows.length === 0
              ? uiEmptyState(h, { title: tr.t("Analytics.page.empty") })
              : svgBarChart(
                  h,
                  rows.map((row) => ({
                    label: row.day.slice(5),
                    value: row.views ?? row.reach ?? 0,
                  })),
                  { ariaLabel: tr.t("Analytics.chart.title") },
                );
          },
        }),
      ),
    );
  },
});
