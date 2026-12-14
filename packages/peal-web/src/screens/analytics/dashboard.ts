import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Command } from "effect/ui";
import { Platform as AnalyticsPlatform } from "peal-domain-analytics/Platform";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { t } from "#lib/i18n";
import {
  type WidgetColSpan,
  WidgetColSpanSchema,
  type WidgetRowSpan,
  WidgetRowSpanSchema,
} from "#ui/resize-handle";

export const AnalyticsChartKindSchema = Schema.Literals([
  "kpi",
  "area",
  "bar-horizontal",
  "bar-vertical",
  "table",
]);
export type AnalyticsChartKind = typeof AnalyticsChartKindSchema.Type;

export const AnalyticsChartDimensionSchema = Schema.Literals([
  "kpi",
  "daily",
  "channel",
  "post",
  "short-links",
]);
export type AnalyticsChartDimension = typeof AnalyticsChartDimensionSchema.Type;

export const AnalyticsChartMetricSchema = Schema.Literals([
  "views",
  "reach",
  "followers",
  "impressions",
  "engagement",
  "engagement-rate",
  "posts",
]);
export type AnalyticsChartMetric = typeof AnalyticsChartMetricSchema.Type;

export const AnalyticsWidgetSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  kind: AnalyticsChartKindSchema,
  dimension: AnalyticsChartDimensionSchema,
  metric: AnalyticsChartMetricSchema,
  colSpan: WidgetColSpanSchema,
  rowSpan: WidgetRowSpanSchema,
  channelId: Schema.NullOr(SocialAccountId),
  platform: Schema.NullOr(AnalyticsPlatform),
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
  readonly colSpan: WidgetColSpan;
  readonly rowSpan: WidgetRowSpan;
}

export const defaultDashboardWidgets = (): ReadonlyArray<AnalyticsWidget> => [
  {
    id: "default-kpi-impressions",
    title: t("analytics.kpi.impressions"),
    kind: "kpi",
    dimension: "kpi",
    metric: "impressions",
    colSpan: 3,
    rowSpan: 1,
    channelId: null,
    platform: null,
  },
  {
    id: "default-kpi-reach",
    title: t("analytics.kpi.reach"),
    kind: "kpi",
    dimension: "kpi",
    metric: "reach",
    colSpan: 3,
    rowSpan: 1,
    channelId: null,
    platform: null,
  },
  {
    id: "default-kpi-engagement",
    title: t("analytics.kpi.engagement"),
    kind: "kpi",
    dimension: "kpi",
    metric: "engagement",
    colSpan: 3,
    rowSpan: 1,
    channelId: null,
    platform: null,
  },
  {
    id: "default-kpi-rate",
    title: t("analytics.kpi.engagementRate"),
    kind: "kpi",
    dimension: "kpi",
    metric: "engagement-rate",
    colSpan: 3,
    rowSpan: 1,
    channelId: null,
    platform: null,
  },
  {
    id: "default-daily-views",
    title: t("analytics.widget.dailyViews"),
    kind: "area",
    dimension: "daily",
    metric: "views",
    colSpan: 12,
    rowSpan: 2,
    channelId: null,
    platform: null,
  },
  {
    id: "default-channel-impressions",
    title: t("analytics.widget.channelImpressions"),
    kind: "bar-horizontal",
    dimension: "channel",
    metric: "impressions",
    colSpan: 6,
    rowSpan: 2,
    channelId: null,
    platform: null,
  },
  {
    id: "default-channel-engagement",
    title: t("analytics.widget.channelEngagement"),
    kind: "bar-horizontal",
    dimension: "channel",
    metric: "engagement",
    colSpan: 6,
    rowSpan: 2,
    channelId: null,
    platform: null,
  },
  {
    id: "default-channel-breakdown",
    title: t("analytics.widget.channelBreakdown"),
    kind: "table",
    dimension: "channel",
    metric: "impressions",
    colSpan: 12,
    rowSpan: 2,
    channelId: null,
    platform: null,
  },
  {
    id: "default-published-posts",
    title: t("analytics.widget.publishedPosts"),
    kind: "table",
    dimension: "post",
    metric: "impressions",
    colSpan: 12,
    rowSpan: 2,
    channelId: null,
    platform: null,
  },
  {
    id: "default-short-links",
    title: t("analytics.widget.shortLinks"),
    kind: "table",
    dimension: "short-links",
    metric: "posts",
    colSpan: 12,
    rowSpan: 2,
    channelId: null,
    platform: null,
  },
];

export const chartPresets = (): ReadonlyArray<ChartPresetSpec> => [
  {
    presetId: "kpi-posts",
    title: t("analytics.kpi.posts"),
    kind: "kpi",
    dimension: "kpi",
    metric: "posts",
    colSpan: 3,
    rowSpan: 1,
  },
  {
    presetId: "kpi-impressions",
    title: t("analytics.kpi.impressions"),
    kind: "kpi",
    dimension: "kpi",
    metric: "impressions",
    colSpan: 3,
    rowSpan: 1,
  },
  {
    presetId: "kpi-reach",
    title: t("analytics.kpi.reach"),
    kind: "kpi",
    dimension: "kpi",
    metric: "reach",
    colSpan: 3,
    rowSpan: 1,
  },
  {
    presetId: "kpi-engagement",
    title: t("analytics.kpi.engagement"),
    kind: "kpi",
    dimension: "kpi",
    metric: "engagement",
    colSpan: 3,
    rowSpan: 1,
  },
  {
    presetId: "daily-views",
    title: t("analytics.widget.dailyViews"),
    kind: "area",
    dimension: "daily",
    metric: "views",
    colSpan: 12,
    rowSpan: 2,
  },
  {
    presetId: "daily-reach",
    title: t("analytics.widget.dailyReach"),
    kind: "area",
    dimension: "daily",
    metric: "reach",
    colSpan: 6,
    rowSpan: 2,
  },
  {
    presetId: "follower-growth",
    title: t("analytics.widget.followerGrowth"),
    kind: "area",
    dimension: "daily",
    metric: "followers",
    colSpan: 6,
    rowSpan: 2,
  },
  {
    presetId: "channel-impressions",
    title: t("analytics.widget.channelImpressions"),
    kind: "bar-horizontal",
    dimension: "channel",
    metric: "impressions",
    colSpan: 6,
    rowSpan: 2,
  },
  {
    presetId: "channel-engagement",
    title: t("analytics.widget.channelEngagement"),
    kind: "bar-horizontal",
    dimension: "channel",
    metric: "engagement",
    colSpan: 6,
    rowSpan: 2,
  },
  {
    presetId: "channel-breakdown",
    title: t("analytics.widget.channelBreakdown"),
    kind: "table",
    dimension: "channel",
    metric: "impressions",
    colSpan: 12,
    rowSpan: 2,
  },
  {
    presetId: "published-posts",
    title: t("analytics.widget.publishedPosts"),
    kind: "table",
    dimension: "post",
    metric: "impressions",
    colSpan: 12,
    rowSpan: 2,
  },
  {
    presetId: "top-posts-impressions",
    title: t("analytics.widget.topPostsImpressions"),
    kind: "bar-horizontal",
    dimension: "post",
    metric: "impressions",
    colSpan: 6,
    rowSpan: 2,
  },
  {
    presetId: "short-links",
    title: t("analytics.widget.shortLinks"),
    kind: "table",
    dimension: "short-links",
    metric: "posts",
    colSpan: 12,
    rowSpan: 2,
  },
];

export const validMetricsForDimension = (
  dimension: AnalyticsChartDimension,
): ReadonlyArray<AnalyticsChartMetric> => {
  if (dimension === "kpi") {
    return ["impressions", "reach", "engagement", "engagement-rate", "posts"];
  }
  if (dimension === "daily") {
    return ["views", "reach", "followers"];
  }
  if (dimension === "channel") {
    return ["impressions", "engagement", "followers", "posts"];
  }
  if (dimension === "post") {
    return ["impressions", "engagement", "engagement-rate"];
  }
  return ["posts"];
};

export const validKindsForDimension = (
  dimension: AnalyticsChartDimension,
): ReadonlyArray<AnalyticsChartKind> => {
  if (dimension === "kpi") {
    return ["kpi"];
  }
  if (dimension === "daily") {
    return ["area", "bar-vertical"];
  }
  if (dimension === "short-links") {
    return ["table"];
  }
  return ["bar-horizontal", "bar-vertical", "table"];
};

export const defaultRowSpanForKind = (kind: AnalyticsChartKind): WidgetRowSpan =>
  kind === "kpi" ? 1 : 2;

export const defaultTitleForChart = (
  dimension: AnalyticsChartDimension,
  metric: AnalyticsChartMetric,
  kind?: AnalyticsChartKind,
): string => {
  const match = chartPresets().find(
    (p) =>
      p.dimension === dimension && p.metric === metric && (kind === undefined || p.kind === kind),
  );
  if (match !== undefined) {
    return match.title;
  }
  if (dimension === "kpi") {
    return metricLabelOf(metric);
  }
  if (dimension === "short-links") {
    return t("analytics.widget.shortLinks");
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
    "engagement-rate": t("analytics.dialog.metricEngagementRate"),
    posts: t("analytics.dialog.metricPosts"),
  };
  return labels[metric];
};

export const dimensionLabelOf = (dimension: AnalyticsChartDimension): string => {
  const labels: Readonly<Record<AnalyticsChartDimension, string>> = {
    kpi: t("analytics.dialog.dimKpi"),
    daily: t("analytics.dialog.dimDaily"),
    channel: t("analytics.dialog.dimChannel"),
    post: t("analytics.dialog.dimPost"),
    "short-links": t("analytics.dialog.dimShortLinks"),
  };
  return labels[dimension];
};

export const kindLabelOf = (kind: AnalyticsChartKind): string => {
  const labels: Readonly<Record<AnalyticsChartKind, string>> = {
    kpi: t("analytics.dialog.kindKpi"),
    area: t("analytics.dialog.kindArea"),
    "bar-horizontal": t("analytics.dialog.kindBarHorizontal"),
    "bar-vertical": t("analytics.dialog.kindBarVertical"),
    table: t("analytics.dialog.kindTable"),
  };
  return labels[kind];
};

export const colSpanLabelOf = (colSpan: WidgetColSpan): string => {
  const labels: Readonly<Record<WidgetColSpan, string>> = {
    3: t("analytics.dialog.widthQuarter"),
    4: t("analytics.dialog.widthThird"),
    6: t("analytics.dialog.widthHalf"),
    8: t("analytics.dialog.widthTwoThirds"),
    12: t("analytics.dialog.widthFull"),
  };
  return labels[colSpan];
};

export const metricColorOf = (metric: AnalyticsChartMetric): string => {
  if (metric === "reach") {
    return "var(--peal-success)";
  }
  if (metric === "followers") {
    return "var(--peal-info)";
  }
  if (metric === "engagement" || metric === "engagement-rate") {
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
      w.title === def.title &&
      w.kind === def.kind &&
      w.dimension === def.dimension &&
      w.metric === def.metric &&
      w.colSpan === def.colSpan &&
      w.rowSpan === def.rowSpan &&
      w.channelId === def.channelId &&
      w.platform === def.platform
    );
  });
};

const storageKeyOf = (workspaceId: WorkspaceId): string =>
  `peal.analytics.dashboard.v2.${workspaceId}`;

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
