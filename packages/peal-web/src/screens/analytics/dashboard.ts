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
import { type AnalyticsViewTab, AnalyticsViewTabSchema } from "./shared.ts";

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
  "engagement",
  "post",
  "inbox",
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
  "unanswered",
  "unread",
  "open-threads",
  "waiting-reviews",
  "short-links-count",
  "short-links-clicks",
  "short-links-avg-clicks",
]);
export type AnalyticsChartMetric = typeof AnalyticsChartMetricSchema.Type;

export const SortDirectionSchema = Schema.Literals(["asc", "desc"]);
export type SortDirection = typeof SortDirectionSchema.Type;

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
  sortBy: Schema.optionalKey(Schema.String),
  sortDir: Schema.optionalKey(SortDirectionSchema),
  filterValue: Schema.optionalKey(Schema.String),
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

const makeDefaultWidget = (
  id: string,
  title: string,
  kind: AnalyticsChartKind,
  dimension: AnalyticsChartDimension,
  metric: AnalyticsChartMetric,
  colSpan: WidgetColSpan,
  rowSpan: WidgetRowSpan,
): AnalyticsWidget => ({
  id,
  title,
  kind,
  dimension,
  metric,
  colSpan,
  rowSpan,
  channelId: null,
  platform: null,
});

export const defaultDashboardWidgets = (
  view: AnalyticsViewTab = "overview",
): ReadonlyArray<AnalyticsWidget> => {
  if (view === "posting") {
    return [
      makeDefaultWidget(
        "post-kpi-rate",
        t("analytics.kpi.engagementRate"),
        "kpi",
        "kpi",
        "engagement-rate",
        3,
        1,
      ),
      makeDefaultWidget("post-kpi-reach", t("analytics.kpi.reach"), "kpi", "kpi", "reach", 3, 1),
      makeDefaultWidget(
        "post-kpi-followers",
        t("analytics.kpi.followers"),
        "kpi",
        "kpi",
        "followers",
        3,
        1,
      ),
      makeDefaultWidget("post-kpi-posts", t("analytics.kpi.posts"), "kpi", "kpi", "posts", 3, 1),
      makeDefaultWidget(
        "post-channel-posts",
        t("analytics.widget.channelPosts"),
        "bar-horizontal",
        "channel",
        "posts",
        6,
        2,
      ),
      makeDefaultWidget(
        "post-daily-views",
        t("analytics.widget.dailyViews"),
        "area",
        "daily",
        "views",
        6,
        2,
      ),
      makeDefaultWidget(
        "post-channel-impressions",
        t("analytics.widget.channelImpressions"),
        "bar-horizontal",
        "channel",
        "impressions",
        6,
        2,
      ),
      makeDefaultWidget(
        "post-follower-evolution",
        t("analytics.widget.followerGrowth"),
        "area",
        "daily",
        "followers",
        6,
        2,
      ),
      makeDefaultWidget(
        "post-published-posts",
        t("analytics.widget.publishedPosts"),
        "table",
        "post",
        "impressions",
        12,
        2,
      ),
    ];
  }

  if (view === "inbox") {
    return [
      makeDefaultWidget(
        "inbox-kpi-unanswered",
        t("analytics.widget.inboxUnanswered"),
        "kpi",
        "inbox",
        "unanswered",
        3,
        1,
      ),
      makeDefaultWidget(
        "inbox-kpi-unread",
        t("analytics.widget.inboxUnread"),
        "kpi",
        "inbox",
        "unread",
        3,
        1,
      ),
      makeDefaultWidget(
        "inbox-kpi-open",
        t("analytics.widget.inboxOpenThreads"),
        "kpi",
        "inbox",
        "open-threads",
        3,
        1,
      ),
      makeDefaultWidget(
        "inbox-kpi-reviews",
        t("analytics.widget.inboxWaitingReviews"),
        "kpi",
        "inbox",
        "waiting-reviews",
        3,
        1,
      ),
      makeDefaultWidget(
        "inbox-by-account",
        t("analytics.widget.inboxActivity"),
        "bar-horizontal",
        "inbox",
        "unanswered",
        6,
        2,
      ),
      makeDefaultWidget(
        "inbox-open-by-account",
        t("analytics.widget.inboxOpenThreads"),
        "bar-horizontal",
        "inbox",
        "open-threads",
        6,
        2,
      ),
      makeDefaultWidget(
        "inbox-threads-table",
        t("analytics.widget.inboxThreads"),
        "table",
        "inbox",
        "unanswered",
        12,
        2,
      ),
    ];
  }

  if (view === "short-links") {
    return [
      makeDefaultWidget(
        "sl-kpi-count",
        t("analytics.widget.shortLinksCount"),
        "kpi",
        "short-links",
        "short-links-count",
        4,
        1,
      ),
      makeDefaultWidget(
        "sl-kpi-clicks",
        t("analytics.widget.shortLinksClicks"),
        "kpi",
        "short-links",
        "short-links-clicks",
        4,
        1,
      ),
      makeDefaultWidget(
        "sl-kpi-avg",
        t("analytics.widget.shortLinksAvgClicks"),
        "kpi",
        "short-links",
        "short-links-avg-clicks",
        4,
        1,
      ),
      makeDefaultWidget(
        "sl-top-bars",
        t("analytics.widget.topShortLinks"),
        "bar-horizontal",
        "short-links",
        "short-links-clicks",
        12,
        2,
      ),
      makeDefaultWidget(
        "sl-table",
        t("analytics.widget.shortLinks"),
        "table",
        "short-links",
        "short-links-clicks",
        12,
        2,
      ),
    ];
  }

  // Overview: mixed Posting + Inbox executive summary
  return [
    makeDefaultWidget(
      "ov-kpi-impressions",
      t("analytics.kpi.impressions"),
      "kpi",
      "kpi",
      "impressions",
      3,
      1,
    ),
    makeDefaultWidget("ov-kpi-reach", t("analytics.kpi.reach"), "kpi", "kpi", "reach", 3, 1),
    makeDefaultWidget(
      "ov-kpi-followers",
      t("analytics.kpi.followers"),
      "kpi",
      "kpi",
      "followers",
      3,
      1,
    ),
    makeDefaultWidget(
      "ov-kpi-unanswered",
      t("analytics.widget.inboxUnanswered"),
      "kpi",
      "inbox",
      "unanswered",
      3,
      1,
    ),
    makeDefaultWidget(
      "ov-daily-views",
      t("analytics.widget.dailyViews"),
      "area",
      "daily",
      "views",
      12,
      2,
    ),
    makeDefaultWidget(
      "ov-channel-impressions",
      t("analytics.widget.channelImpressions"),
      "bar-horizontal",
      "channel",
      "impressions",
      6,
      2,
    ),
    makeDefaultWidget(
      "ov-engagement-breakdown",
      t("analytics.widget.engagementBreakdown"),
      "bar-horizontal",
      "engagement",
      "engagement",
      6,
      2,
    ),
    makeDefaultWidget(
      "ov-channel-breakdown",
      t("analytics.widget.channelBreakdown"),
      "table",
      "channel",
      "impressions",
      12,
      2,
    ),
    makeDefaultWidget(
      "ov-published-posts",
      t("analytics.widget.publishedPosts"),
      "table",
      "post",
      "impressions",
      12,
      2,
    ),
  ];
};

export const chartPresets = (): ReadonlyArray<ChartPresetSpec> => [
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
    presetId: "kpi-followers",
    title: t("analytics.kpi.followers"),
    kind: "kpi",
    dimension: "kpi",
    metric: "followers",
    colSpan: 3,
    rowSpan: 1,
  },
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
    presetId: "daily-views",
    title: t("analytics.widget.dailyViews"),
    kind: "area",
    dimension: "daily",
    metric: "views",
    colSpan: 12,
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
    presetId: "engagement-breakdown",
    title: t("analytics.widget.engagementBreakdown"),
    kind: "bar-horizontal",
    dimension: "engagement",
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
    presetId: "top-posts-impressions",
    title: t("analytics.widget.topPostsImpressions"),
    kind: "bar-horizontal",
    dimension: "post",
    metric: "impressions",
    colSpan: 6,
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
    presetId: "inbox-unanswered",
    title: t("analytics.widget.inboxUnanswered"),
    kind: "kpi",
    dimension: "inbox",
    metric: "unanswered",
    colSpan: 3,
    rowSpan: 1,
  },
  {
    presetId: "inbox-activity",
    title: t("analytics.widget.inboxActivity"),
    kind: "bar-horizontal",
    dimension: "inbox",
    metric: "unanswered",
    colSpan: 6,
    rowSpan: 2,
  },
  {
    presetId: "short-links",
    title: t("analytics.widget.shortLinks"),
    kind: "table",
    dimension: "short-links",
    metric: "short-links-clicks",
    colSpan: 12,
    rowSpan: 2,
  },
];

export const validMetricsForDimension = (
  dimension: AnalyticsChartDimension,
): ReadonlyArray<AnalyticsChartMetric> => {
  if (dimension === "kpi") {
    return ["impressions", "reach", "followers", "engagement", "engagement-rate", "posts"];
  }
  if (dimension === "daily") {
    return ["views", "reach", "followers"];
  }
  if (dimension === "channel") {
    return ["impressions", "engagement", "followers", "posts"];
  }
  if (dimension === "engagement") {
    return ["engagement"];
  }
  if (dimension === "post") {
    return ["impressions", "engagement", "engagement-rate"];
  }
  if (dimension === "inbox") {
    return ["unanswered", "unread", "open-threads", "waiting-reviews"];
  }
  return ["short-links-clicks", "short-links-count", "short-links-avg-clicks"];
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
  if (dimension === "engagement") {
    return ["bar-horizontal", "bar-vertical"];
  }
  if (dimension === "inbox") {
    return ["kpi", "bar-horizontal", "bar-vertical", "table"];
  }
  if (dimension === "short-links") {
    return ["kpi", "bar-horizontal", "table"];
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
  if (dimension === "kpi" || kind === "kpi") {
    return metricLabelOf(metric);
  }
  if (dimension === "engagement") {
    return t("analytics.widget.engagementBreakdown");
  }
  if (dimension === "short-links") {
    return kind === "bar-horizontal"
      ? t("analytics.widget.topShortLinks")
      : t("analytics.widget.shortLinks");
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
    unanswered: t("analytics.dialog.metricUnanswered"),
    unread: t("analytics.dialog.metricUnread"),
    "open-threads": t("analytics.dialog.metricOpenThreads"),
    "waiting-reviews": t("analytics.dialog.metricWaitingReviews"),
    "short-links-count": t("analytics.dialog.metricShortLinks"),
    "short-links-clicks": t("analytics.dialog.metricShortLinkClicks"),
    "short-links-avg-clicks": t("analytics.dialog.metricShortLinkAvgClicks"),
  };
  return labels[metric];
};

export const dimensionLabelOf = (dimension: AnalyticsChartDimension): string => {
  const labels: Readonly<Record<AnalyticsChartDimension, string>> = {
    kpi: t("analytics.dialog.dimKpi"),
    daily: t("analytics.dialog.dimDaily"),
    channel: t("analytics.dialog.dimChannel"),
    engagement: t("analytics.dialog.dimEngagement"),
    post: t("analytics.dialog.dimPost"),
    inbox: t("analytics.dialog.dimInbox"),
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
  if (metric === "followers" || metric === "unread" || metric === "open-threads") {
    return "var(--peal-info)";
  }
  if (
    metric === "engagement" ||
    metric === "engagement-rate" ||
    metric === "unanswered" ||
    metric === "waiting-reviews"
  ) {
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

export const isDefaultDashboard = (
  widgets: ReadonlyArray<AnalyticsWidget>,
  view: AnalyticsViewTab = "overview",
): boolean => {
  const defaults = defaultDashboardWidgets(view);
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
      w.platform === def.platform &&
      w.sortBy === def.sortBy &&
      w.sortDir === def.sortDir &&
      w.filterValue === def.filterValue
    );
  });
};

const storageKeyOf = (workspaceId: WorkspaceId, view: AnalyticsViewTab): string =>
  `peal.analytics.dashboard.v4.${workspaceId}.${view}`;

export const readStoredDashboard = (
  workspaceId: WorkspaceId,
  view: AnalyticsViewTab = "overview",
): ReadonlyArray<AnalyticsWidget> => {
  try {
    const raw = globalThis.localStorage?.getItem(storageKeyOf(workspaceId, view));
    if (raw === null || raw === undefined) {
      return defaultDashboardWidgets(view);
    }
    const decoded = Schema.decodeOption(AnalyticsDashboardJson)(raw);
    if (Option.isSome(decoded)) {
      return decoded.value.widgets;
    }
  } catch {
    // Ignore restricted storage environments.
  }
  return defaultDashboardWidgets(view);
};

export const PersistAnalyticsDashboardCommand = Command.make(
  "peal/analytics/PersistDashboard",
  {
    args: {
      workspaceId: WorkspaceId,
      view: AnalyticsViewTabSchema,
      widgets: Schema.Array(AnalyticsWidgetSchema),
    },
  },
  ({ workspaceId, view, widgets }) =>
    Schema.encodeEffect(AnalyticsDashboardJson)({ widgets }).pipe(
      Effect.flatMap((encoded) =>
        Effect.sync(() => {
          try {
            globalThis.localStorage?.setItem(storageKeyOf(workspaceId, view), encoded);
          } catch {
            // Ignore storage quota or private-mode failures.
          }
        }),
      ),
      Effect.ignore,
    ),
);
