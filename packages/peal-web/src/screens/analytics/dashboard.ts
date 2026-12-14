import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Command } from "effect/ui";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { t } from "#lib/i18n";

export const AnalyticsChartKindSchema = Schema.Literals(["area", "bar-horizontal", "bar-vertical"]);
export type AnalyticsChartKind = typeof AnalyticsChartKindSchema.Type;

export const AnalyticsChartDimensionSchema = Schema.Literals(["daily", "channel", "post"]);
export type AnalyticsChartDimension = typeof AnalyticsChartDimensionSchema.Type;

export const AnalyticsChartMetricSchema = Schema.Literals([
  "views",
  "reach",
  "followers",
  "impressions",
  "engagement",
  "posts",
]);
export type AnalyticsChartMetric = typeof AnalyticsChartMetricSchema.Type;

export const AnalyticsWidgetSpanSchema = Schema.Literals(["half", "full"]);
export type AnalyticsWidgetSpan = typeof AnalyticsWidgetSpanSchema.Type;

export const AnalyticsWidgetSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  kind: AnalyticsChartKindSchema,
  dimension: AnalyticsChartDimensionSchema,
  metric: AnalyticsChartMetricSchema,
  span: AnalyticsWidgetSpanSchema,
  channelId: Schema.NullOr(SocialAccountId),
});
export type AnalyticsWidget = typeof AnalyticsWidgetSchema.Type;

export const AnalyticsDashboardSchema = Schema.Struct({
  widgets: Schema.Array(AnalyticsWidgetSchema),
});
export type AnalyticsDashboard = typeof AnalyticsDashboardSchema.Type;

const AnalyticsDashboardJson = Schema.fromJsonString(AnalyticsDashboardSchema);

export interface ChartPresetSpec {
  readonly presetId: string;
  readonly title: string;
  readonly kind: AnalyticsChartKind;
  readonly dimension: AnalyticsChartDimension;
  readonly metric: AnalyticsChartMetric;
  readonly span: AnalyticsWidgetSpan;
}

export const defaultDashboardWidgets = (): ReadonlyArray<AnalyticsWidget> => [
  {
    id: "default-daily-views",
    title: t("analytics.widget.dailyViews"),
    kind: "area",
    dimension: "daily",
    metric: "views",
    span: "full",
    channelId: null,
  },
  {
    id: "default-channel-impressions",
    title: t("analytics.widget.channelImpressions"),
    kind: "bar-horizontal",
    dimension: "channel",
    metric: "impressions",
    span: "half",
    channelId: null,
  },
  {
    id: "default-channel-engagement",
    title: t("analytics.widget.channelEngagement"),
    kind: "bar-horizontal",
    dimension: "channel",
    metric: "engagement",
    span: "half",
    channelId: null,
  },
];

export const chartPresets = (): ReadonlyArray<ChartPresetSpec> => [
  {
    presetId: "daily-views",
    title: t("analytics.widget.dailyViews"),
    kind: "area",
    dimension: "daily",
    metric: "views",
    span: "full",
  },
  {
    presetId: "daily-reach",
    title: t("analytics.widget.dailyReach"),
    kind: "area",
    dimension: "daily",
    metric: "reach",
    span: "half",
  },
  {
    presetId: "follower-growth",
    title: t("analytics.widget.followerGrowth"),
    kind: "area",
    dimension: "daily",
    metric: "followers",
    span: "half",
  },
  {
    presetId: "daily-views-bars",
    title: t("analytics.widget.dailyViewsBars"),
    kind: "bar-vertical",
    dimension: "daily",
    metric: "views",
    span: "half",
  },
  {
    presetId: "channel-impressions",
    title: t("analytics.widget.channelImpressions"),
    kind: "bar-horizontal",
    dimension: "channel",
    metric: "impressions",
    span: "half",
  },
  {
    presetId: "channel-engagement",
    title: t("analytics.widget.channelEngagement"),
    kind: "bar-horizontal",
    dimension: "channel",
    metric: "engagement",
    span: "half",
  },
  {
    presetId: "channel-followers",
    title: t("analytics.widget.channelFollowers"),
    kind: "bar-horizontal",
    dimension: "channel",
    metric: "followers",
    span: "half",
  },
  {
    presetId: "top-posts-impressions",
    title: t("analytics.widget.topPostsImpressions"),
    kind: "bar-horizontal",
    dimension: "post",
    metric: "impressions",
    span: "half",
  },
  {
    presetId: "top-posts-engagement",
    title: t("analytics.widget.topPostsEngagement"),
    kind: "bar-horizontal",
    dimension: "post",
    metric: "engagement",
    span: "half",
  },
];

export const validMetricsForDimension = (
  dimension: AnalyticsChartDimension,
): ReadonlyArray<AnalyticsChartMetric> => {
  if (dimension === "daily") {
    return ["views", "reach", "followers"];
  }
  if (dimension === "channel") {
    return ["impressions", "engagement", "followers", "posts"];
  }
  return ["impressions", "engagement"];
};

export const validKindsForDimension = (
  dimension: AnalyticsChartDimension,
): ReadonlyArray<AnalyticsChartKind> =>
  dimension === "daily" ? ["area", "bar-vertical"] : ["bar-horizontal", "bar-vertical"];

export const defaultTitleForChart = (
  dimension: AnalyticsChartDimension,
  metric: AnalyticsChartMetric,
): string => {
  const match = chartPresets().find((p) => p.dimension === dimension && p.metric === metric);
  if (match !== undefined) {
    return match.title;
  }
  return `${metricLabelOf(metric)} · ${dimensionLabelOf(dimension)}`;
};

export const metricLabelOf = (metric: AnalyticsChartMetric): string => {
  const labels: Readonly<Record<AnalyticsChartMetric, string>> = {
    views: t("analytics.dialog.metricViews"),
    reach: t("analytics.dialog.metricReach"),
    followers: t("analytics.dialog.metricFollowers"),
    impressions: t("analytics.dialog.metricImpressions"),
    engagement: t("analytics.dialog.metricEngagement"),
    posts: t("analytics.dialog.metricPosts"),
  };
  return labels[metric];
};

export const dimensionLabelOf = (dimension: AnalyticsChartDimension): string => {
  const labels: Readonly<Record<AnalyticsChartDimension, string>> = {
    daily: t("analytics.dialog.dimDaily"),
    channel: t("analytics.dialog.dimChannel"),
    post: t("analytics.dialog.dimPost"),
  };
  return labels[dimension];
};

export const kindLabelOf = (kind: AnalyticsChartKind): string => {
  const labels: Readonly<Record<AnalyticsChartKind, string>> = {
    area: t("analytics.dialog.kindArea"),
    "bar-horizontal": t("analytics.dialog.kindBarHorizontal"),
    "bar-vertical": t("analytics.dialog.kindBarVertical"),
  };
  return labels[kind];
};

export const metricColorOf = (metric: AnalyticsChartMetric): string => {
  if (metric === "reach") {
    return "var(--peal-success)";
  }
  if (metric === "followers") {
    return "var(--peal-info)";
  }
  if (metric === "engagement") {
    return "var(--peal-warning)";
  }
  return "var(--peal-accent)";
};

export const reorderWidgets = (
  widgets: ReadonlyArray<AnalyticsWidget>,
  sourceId: string,
  targetIndex: number,
): ReadonlyArray<AnalyticsWidget> => {
  const fromIdx = widgets.findIndex((w) => w.id === sourceId);
  if (fromIdx === -1) {
    return widgets;
  }
  const bounded = Math.max(0, Math.min(widgets.length - 1, targetIndex));
  if (fromIdx === bounded) {
    return widgets;
  }
  const next = [...widgets];
  const [moved] = next.splice(fromIdx, 1);
  if (moved === undefined) {
    return widgets;
  }
  next.splice(bounded, 0, moved);
  return next;
};

export const stepWidget = (
  widgets: ReadonlyArray<AnalyticsWidget>,
  id: string,
  delta: -1 | 1,
): ReadonlyArray<AnalyticsWidget> => {
  const idx = widgets.findIndex((w) => w.id === id);
  if (idx === -1) {
    return widgets;
  }
  return reorderWidgets(widgets, id, idx + delta);
};

export const isDefaultDashboard = (widgets: ReadonlyArray<AnalyticsWidget>): boolean => {
  const defaults = defaultDashboardWidgets();
  if (widgets.length !== defaults.length) {
    return false;
  }
  return widgets.every((w, idx) => {
    const def = defaults[idx];
    return (
      def !== undefined &&
      w.id === def.id &&
      w.kind === def.kind &&
      w.dimension === def.dimension &&
      w.metric === def.metric &&
      w.span === def.span &&
      w.channelId === def.channelId
    );
  });
};

const storageKeyOf = (workspaceId: WorkspaceId): string =>
  `peal.analytics.dashboard.${workspaceId}`;

export const readStoredDashboard = (workspaceId: WorkspaceId): ReadonlyArray<AnalyticsWidget> => {
  try {
    const raw = globalThis.localStorage?.getItem(storageKeyOf(workspaceId));
    if (raw === null || raw === undefined) {
      return defaultDashboardWidgets();
    }
    const decoded = Schema.decodeOption(AnalyticsDashboardJson)(raw);
    if (Option.isSome(decoded)) {
      return decoded.value.widgets;
    }
  } catch {
    // Ignore restricted storage environments.
  }
  return defaultDashboardWidgets();
};

export const PersistAnalyticsDashboardCommand = Command.make(
  "peal/analytics/PersistDashboard",
  {
    args: {
      workspaceId: WorkspaceId,
      widgets: Schema.Array(AnalyticsWidgetSchema),
    },
  },
  ({ workspaceId, widgets }) =>
    Schema.encodeEffect(AnalyticsDashboardJson)({ widgets }).pipe(
      Effect.flatMap((encoded) =>
        Effect.sync(() => {
          try {
            globalThis.localStorage?.setItem(storageKeyOf(workspaceId), encoded);
          } catch {
            // Ignore storage quota or private-mode failures.
          }
        }),
      ),
      Effect.ignore,
    ),
);
