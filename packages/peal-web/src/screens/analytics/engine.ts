import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Command } from "effect/ui";
import { engagementOf, engagementRateOf } from "peal-domain-analytics/Metrics";
import type {
  PostRow as AnalyticsPostRow,
  SocialAccountDayRow,
  SocialAccountLine,
} from "peal-domain-analytics/Snapshots";
import type { ThreadRow } from "peal-domain-inbox/Thread/ThreadIndex";
import type { PostRow as PublishingPostRow } from "peal-domain-publishing/Post/PostIndex";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { ListedLink } from "peal-domain-short-links/Clicks/LinkIndex";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { t } from "#lib/i18n";
import { channelSummaryOf, platformMetaOf } from "#lib/platforms";
import type { InsightsChartLineSeries, InsightsChartSegment, InsightsChartSlice } from "#ui/chart";
import {
  type AnalyticsDataset,
  AnalyticsDatasetSchema,
  type RosterSummary,
  formatCount,
  formatRate,
  shortLinkPath,
} from "./shared.ts";

export const InsightsMeasureSchema = Schema.Literals([
  "impressions",
  "engagements",
  "engagement-rate",
  "reach",
  "views",
  "post-count",
  "followers",
  "daily-posts",
  "unanswered",
  "open-threads",
  "comments",
  "thread-count",
  "clicks",
  "link-count",
  "avg-clicks",
]);
export type InsightsMeasure = typeof InsightsMeasureSchema.Type;

export const InsightsSliceSchema = Schema.Literals([
  "platform",
  "account",
  "published-date",
  "date",
  "activity-date",
  "created-date",
  "source",
  "status",
  "state",
  "link",
]);
export type InsightsSliceKey = typeof InsightsSliceSchema.Type;

export const InsightsGranularitySchema = Schema.Literals(["day", "week", "month"]);
export type InsightsGranularity = typeof InsightsGranularitySchema.Type;

export const InsightsSegmentSchema = Schema.Literals([
  "none",
  "platform",
  "account",
  "engagement-type",
  "source",
  "status",
  "state",
]);
export type InsightsSegmentKey = typeof InsightsSegmentSchema.Type;

export const InsightsAggregationSchema = Schema.Literals(["avg", "p50", "p75", "p95"]);
export type InsightsAggregation = typeof InsightsAggregationSchema.Type;

export const InsightsChartStyleSchema = Schema.Literals(["bars", "line"]);
export type InsightsChartStyle = typeof InsightsChartStyleSchema.Type;

export const InsightsColorModeSchema = Schema.Literals(["semantic", "auto"]);
export type InsightsColorMode = typeof InsightsColorModeSchema.Type;

export const InsightsSortDirSchema = Schema.Literals(["asc", "desc"]);
export type InsightsSortDir = typeof InsightsSortDirSchema.Type;

export const InsightsConfigSchema = Schema.Struct({
  measure: InsightsMeasureSchema,
  slice: InsightsSliceSchema,
  granularity: InsightsGranularitySchema,
  segment: InsightsSegmentSchema,
  aggregations: Schema.Array(InsightsAggregationSchema),
  chartStyle: InsightsChartStyleSchema,
  hideEmpty: Schema.Boolean,
  logScale: Schema.Boolean,
  colorMode: InsightsColorModeSchema,
});
export type InsightsConfig = typeof InsightsConfigSchema.Type;

const InsightsConfigJson = Schema.fromJsonString(InsightsConfigSchema);

const AUTO_PALETTE: ReadonlyArray<string> = [
  "var(--peal-accent)",
  "var(--peal-success)",
  "var(--peal-info)",
  "var(--peal-warning)",
  "#a855f7",
  "#ec4899",
  "#14b8a6",
  "#f97316",
];

const autoColorAt = (idx: number): string =>
  AUTO_PALETTE[idx % AUTO_PALETTE.length] ?? "var(--peal-accent)";

export const isDateSlice = (slice: InsightsSliceKey): boolean =>
  slice === "published-date" ||
  slice === "date" ||
  slice === "activity-date" ||
  slice === "created-date";

export const isDistributionMeasure = (measure: InsightsMeasure): boolean =>
  measure === "engagement-rate";

export const defaultConfigForDataset = (dataset: AnalyticsDataset): InsightsConfig => {
  if (dataset === "audience") {
    return {
      measure: "views",
      slice: "date",
      granularity: "day",
      segment: "none",
      aggregations: ["avg"],
      chartStyle: "line",
      hideEmpty: false,
      logScale: false,
      colorMode: "semantic",
    };
  }
  if (dataset === "inbox") {
    return {
      measure: "unanswered",
      slice: "platform",
      granularity: "day",
      segment: "state",
      aggregations: ["avg"],
      chartStyle: "bars",
      hideEmpty: false,
      logScale: false,
      colorMode: "semantic",
    };
  }
  if (dataset === "short-links") {
    return {
      measure: "clicks",
      slice: "link",
      granularity: "day",
      segment: "none",
      aggregations: ["avg"],
      chartStyle: "bars",
      hideEmpty: false,
      logScale: false,
      colorMode: "semantic",
    };
  }
  return {
    measure: "impressions",
    slice: "platform",
    granularity: "day",
    segment: "none",
    aggregations: ["p50", "p75", "p95"],
    chartStyle: "bars",
    hideEmpty: false,
    logScale: false,
    colorMode: "semantic",
  };
};

export interface InsightsOption {
  readonly id: string;
  readonly label: string;
}

export const measureOptionsForDataset = (
  dataset: AnalyticsDataset,
): ReadonlyArray<InsightsOption> => {
  if (dataset === "audience") {
    return [
      { id: "views", label: t("analytics.measure.views") },
      { id: "reach", label: t("analytics.measure.reach") },
      { id: "followers", label: t("analytics.measure.followers") },
      { id: "daily-posts", label: t("analytics.measure.dailyPosts") },
    ];
  }
  if (dataset === "inbox") {
    return [
      { id: "unanswered", label: t("analytics.measure.unanswered") },
      { id: "open-threads", label: t("analytics.measure.openThreads") },
      { id: "comments", label: t("analytics.measure.comments") },
      { id: "thread-count", label: t("analytics.measure.threadCount") },
    ];
  }
  if (dataset === "short-links") {
    return [
      { id: "clicks", label: t("analytics.measure.clicks") },
      { id: "link-count", label: t("analytics.measure.linkCount") },
      { id: "avg-clicks", label: t("analytics.measure.avgClicks") },
    ];
  }
  return [
    { id: "impressions", label: t("analytics.measure.impressions") },
    { id: "engagements", label: t("analytics.measure.engagements") },
    { id: "engagement-rate", label: t("analytics.measure.engagementRate") },
    { id: "reach", label: t("analytics.measure.reach") },
    { id: "views", label: t("analytics.measure.views") },
    { id: "post-count", label: t("analytics.measure.postCount") },
  ];
};

export const sliceOptionsForDataset = (
  dataset: AnalyticsDataset,
): ReadonlyArray<InsightsOption> => {
  if (dataset === "audience") {
    return [
      { id: "date", label: t("analytics.slice.date") },
      { id: "platform", label: t("analytics.slice.platform") },
      { id: "account", label: t("analytics.slice.account") },
    ];
  }
  if (dataset === "inbox") {
    return [
      { id: "platform", label: t("analytics.slice.platform") },
      { id: "account", label: t("analytics.slice.account") },
      { id: "state", label: t("analytics.slice.state") },
      { id: "activity-date", label: t("analytics.slice.activityDate") },
    ];
  }
  if (dataset === "short-links") {
    return [
      { id: "link", label: t("analytics.slice.link") },
      { id: "account", label: t("analytics.slice.account") },
      { id: "status", label: t("analytics.slice.status") },
      { id: "created-date", label: t("analytics.slice.createdDate") },
    ];
  }
  return [
    { id: "platform", label: t("analytics.slice.platform") },
    { id: "account", label: t("analytics.slice.account") },
    { id: "published-date", label: t("analytics.slice.publishedDate") },
    { id: "source", label: t("analytics.slice.source") },
  ];
};

export const segmentOptionsFor = (
  dataset: AnalyticsDataset,
  measure: InsightsMeasure,
  slice: InsightsSliceKey,
): ReadonlyArray<InsightsOption> => {
  const base: Array<InsightsOption> = [{ id: "none", label: t("analytics.segment.none") }];
  if (dataset === "posts") {
    if (measure === "engagements") {
      base.push({ id: "engagement-type", label: t("analytics.segment.engagementType") });
    }
    if (slice !== "platform") {
      base.push({ id: "platform", label: t("analytics.segment.platform") });
    }
    if (slice !== "account") {
      base.push({ id: "account", label: t("analytics.segment.account") });
    }
    if (slice !== "source") {
      base.push({ id: "source", label: t("analytics.segment.source") });
    }
    return base;
  }
  if (dataset === "audience") {
    if (slice !== "platform") {
      base.push({ id: "platform", label: t("analytics.segment.platform") });
    }
    if (slice !== "account") {
      base.push({ id: "account", label: t("analytics.segment.account") });
    }
    return base;
  }
  if (dataset === "inbox") {
    if (slice !== "state") {
      base.push({ id: "state", label: t("analytics.segment.state") });
    }
    if (slice !== "platform") {
      base.push({ id: "platform", label: t("analytics.segment.platform") });
    }
    if (slice !== "account") {
      base.push({ id: "account", label: t("analytics.segment.account") });
    }
    return base;
  }
  if (slice !== "status") {
    base.push({ id: "status", label: t("analytics.segment.status") });
  }
  if (slice !== "account") {
    base.push({ id: "account", label: t("analytics.segment.account") });
  }
  return base;
};

export const granularityOptions: ReadonlyArray<InsightsOption> = [
  { id: "day", label: t("analytics.granularity.day") },
  { id: "week", label: t("analytics.granularity.week") },
  { id: "month", label: t("analytics.granularity.month") },
];

export const aggregationOptions: ReadonlyArray<InsightsOption> = [
  { id: "avg", label: t("analytics.agg.avg") },
  { id: "p50", label: t("analytics.agg.p50") },
  { id: "p75", label: t("analytics.agg.p75") },
  { id: "p95", label: t("analytics.agg.p95") },
];

export const measureLabelOf = (measure: InsightsMeasure): string => {
  const map: Readonly<Record<InsightsMeasure, string>> = {
    impressions: t("analytics.measure.impressions"),
    engagements: t("analytics.measure.engagements"),
    "engagement-rate": t("analytics.measure.engagementRate"),
    reach: t("analytics.measure.reach"),
    views: t("analytics.measure.views"),
    "post-count": t("analytics.measure.postCount"),
    followers: t("analytics.measure.followers"),
    "daily-posts": t("analytics.measure.dailyPosts"),
    unanswered: t("analytics.measure.unanswered"),
    "open-threads": t("analytics.measure.openThreads"),
    comments: t("analytics.measure.comments"),
    "thread-count": t("analytics.measure.threadCount"),
    clicks: t("analytics.measure.clicks"),
    "link-count": t("analytics.measure.linkCount"),
    "avg-clicks": t("analytics.measure.avgClicks"),
  };
  return map[measure];
};

export const measureUnitOf = (measure: InsightsMeasure): string => {
  const map: Readonly<Record<InsightsMeasure, string>> = {
    impressions: t("analytics.unit.impressions"),
    engagements: t("analytics.unit.engagements"),
    "engagement-rate": t("analytics.unit.engagementRate"),
    reach: t("analytics.unit.reach"),
    views: t("analytics.unit.views"),
    "post-count": t("analytics.unit.posts"),
    followers: t("analytics.unit.followers"),
    "daily-posts": t("analytics.unit.posts"),
    unanswered: t("analytics.unit.unanswered"),
    "open-threads": t("analytics.unit.openThreads"),
    comments: t("analytics.unit.comments"),
    "thread-count": t("analytics.unit.threads"),
    clicks: t("analytics.unit.clicks"),
    "link-count": t("analytics.unit.links"),
    "avg-clicks": t("analytics.unit.avgClicks"),
  };
  return map[measure];
};

export const sliceLabelOf = (slice: InsightsSliceKey, granularity: InsightsGranularity): string => {
  const baseMap: Readonly<Record<InsightsSliceKey, string>> = {
    platform: t("analytics.slice.platform"),
    account: t("analytics.slice.account"),
    "published-date": t("analytics.slice.publishedDate"),
    date: t("analytics.slice.date"),
    "activity-date": t("analytics.slice.activityDate"),
    "created-date": t("analytics.slice.createdDate"),
    source: t("analytics.slice.source"),
    status: t("analytics.slice.status"),
    state: t("analytics.slice.state"),
    link: t("analytics.slice.link"),
  };
  const label = baseMap[slice];
  if (!isDateSlice(slice)) {
    return label;
  }
  let granLabel = t("analytics.granularity.day").toLowerCase();
  if (granularity === "week") {
    granLabel = t("analytics.granularity.week").toLowerCase();
  } else if (granularity === "month") {
    granLabel = t("analytics.granularity.month").toLowerCase();
  }
  return `${label} (by ${granLabel})`;
};

export const acrossAllLabelOf = (slice: InsightsSliceKey): string => {
  const pluralMap: Readonly<Record<InsightsSliceKey, string>> = {
    platform: "platforms",
    account: "accounts",
    "published-date": "dates",
    date: "dates",
    "activity-date": "dates",
    "created-date": "dates",
    source: "sources",
    status: "statuses",
    state: "states",
    link: "short links",
  };
  return t("analytics.table.acrossAll", { label: pluralMap[slice] });
};

const bucketIsoDate = (isoDay: string, granularity: InsightsGranularity): string => {
  if (granularity === "month") {
    return isoDay.slice(0, 7);
  }
  if (granularity === "week") {
    const dt = DateTime.makeUnsafe(`${isoDay}T00:00:00Z`);
    const parts = DateTime.toPartsUtc(dt);
    const weekday = parts.weekDay; // 0 = Sun ... 6 = Sat
    const mondayOffset = weekday === 0 ? 6 : weekday - 1;
    const monday = DateTime.subtract(dt, { days: mondayOffset });
    return DateTime.formatIsoDateUtc(monday);
  }
  return isoDay;
};

const formatMeasureVal = (measure: InsightsMeasure, value: number | null): string => {
  if (value === null) {
    return t("analytics.notReported");
  }
  if (measure === "engagement-rate") {
    return formatRate(value);
  }
  if (measure === "avg-clicks") {
    return Number.isInteger(value) ? value.toLocaleString("en-US") : value.toFixed(1);
  }
  return formatCount(value);
};

export const percentileOf = (sortedAsc: ReadonlyArray<number>, p: number): number | null => {
  if (sortedAsc.length === 0) {
    return null;
  }
  if (sortedAsc.length === 1) {
    return sortedAsc[0]!;
  }
  const idx = Math.min(
    sortedAsc.length - 1,
    Math.max(0, Math.ceil((p / 100) * sortedAsc.length) - 1),
  );
  return sortedAsc[idx]!;
};

const computeAggregate = (
  values: ReadonlyArray<number>,
  agg: InsightsAggregation,
): number | null => {
  if (values.length === 0) {
    return null;
  }
  if (agg === "avg") {
    return values.reduce((s, v) => s + v, 0) / values.length;
  }
  const sorted = [...values].toSorted((a, b) => a - b);
  if (agg === "p50") {
    return percentileOf(sorted, 50);
  }
  if (agg === "p75") {
    return percentileOf(sorted, 75);
  }
  return percentileOf(sorted, 95);
};

export interface InsightsPivotColumn {
  readonly key: string;
  readonly label: string;
  readonly color: string;
  readonly total: number | null;
  readonly formattedTotal: string;
}

export interface InsightsPivotRow {
  readonly key: string;
  readonly label: string;
  readonly color: string;
  readonly total: number | null;
  readonly formattedTotal: string;
  readonly cells: Readonly<
    Record<
      string,
      {
        readonly value: number | null;
        readonly formatted: string;
        readonly sharePct: number | null;
      }
    >
  >;
  readonly recordIds: ReadonlyArray<string>;
}

export interface InsightsPivotResult {
  readonly measure: InsightsMeasure;
  readonly measureLabel: string;
  readonly sliceLabel: string;
  readonly acrossAllLabel: string;
  readonly unitLabel: string;
  readonly heroTotal: number | null;
  readonly heroFormatted: string;
  readonly isPercent: boolean;
  readonly chartMode: "bars" | "line";
  readonly columns: ReadonlyArray<InsightsPivotColumn>;
  readonly rows: ReadonlyArray<InsightsPivotRow>;
  readonly chartSlices: ReadonlyArray<InsightsChartSlice>;
  readonly lineSeries: ReadonlyArray<InsightsChartLineSeries>;
  readonly recordLookup: Readonly<Record<string, ReadonlyArray<string>>>;
}

interface RawObservation {
  readonly recordId: string;
  readonly sliceKey: string;
  readonly sliceLabel: string;
  readonly sliceColor: string;
  readonly segmentKey: string | null;
  readonly segmentLabel: string | null;
  readonly segmentColor: string | null;
  readonly value: number | null;
  readonly secondaryDenominator?: number | undefined;
  readonly orderKey?: string | undefined;
}

const AGG_COLORS: Readonly<Record<InsightsAggregation, string>> = {
  avg: "var(--peal-accent)",
  p50: "var(--peal-success)",
  p75: "var(--peal-info)",
  p95: "var(--peal-warning)",
};

const ENGAGEMENT_BREAKDOWN_META: ReadonlyArray<{
  readonly key: string;
  readonly label: () => string;
  readonly color: string;
  readonly pick: (latest: NonNullable<AnalyticsPostRow["latest"]>) => number;
}> = [
  {
    key: "likes",
    label: () => t("analytics.breakdown.likes"),
    color: "var(--peal-accent)",
    pick: (l) => l.likes,
  },
  {
    key: "comments",
    label: () => t("analytics.breakdown.comments"),
    color: "var(--peal-info)",
    pick: (l) => l.comments,
  },
  {
    key: "shares",
    label: () => t("analytics.breakdown.shares"),
    color: "var(--peal-success)",
    pick: (l) => l.shares,
  },
  {
    key: "saves",
    label: () => t("analytics.breakdown.saves"),
    color: "var(--peal-warning)",
    pick: (l) => l.saves ?? 0,
  },
];

const aggregatePivot = (
  observations: ReadonlyArray<RawObservation>,
  config: InsightsConfig,
  options: {
    readonly sortBy: string;
    readonly sortDir: InsightsSortDir;
    readonly mode: "sum" | "latest" | "rate" | "avg-per-record";
  },
): InsightsPivotResult => {
  const isDist = isDistributionMeasure(config.measure);
  const activeAggs: ReadonlyArray<InsightsAggregation> =
    config.aggregations.length > 0 ? config.aggregations : ["avg"];

  // Assign deterministic colors (semantic vs auto-color)
  const sliceMap = new Map<
    string,
    {
      label: string;
      semanticColor: string;
      orderKey: string;
      recordIds: Set<string>;
      obs: Array<RawObservation>;
    }
  >();
  const segMetaMap = new Map<string, { label: string; semanticColor: string }>();

  for (const obs of observations) {
    const existing = sliceMap.get(obs.sliceKey);
    if (existing === undefined) {
      sliceMap.set(obs.sliceKey, {
        label: obs.sliceLabel,
        semanticColor: obs.sliceColor,
        orderKey: obs.orderKey ?? obs.sliceLabel,
        recordIds: new Set([obs.recordId]),
        obs: [obs],
      });
    } else {
      existing.recordIds.add(obs.recordId);
      existing.obs.push(obs);
    }
    if (obs.segmentKey !== null && obs.segmentLabel !== null && !segMetaMap.has(obs.segmentKey)) {
      segMetaMap.set(obs.segmentKey, {
        label: obs.segmentLabel,
        semanticColor: obs.segmentColor ?? "var(--peal-accent)",
      });
    }
  }

  const sliceColorByKey = new Map<string, string>();
  let sliceColorIdx = 0;
  for (const [k, s] of sliceMap) {
    sliceColorByKey.set(
      k,
      config.colorMode === "auto" ? autoColorAt(sliceColorIdx) : s.semanticColor,
    );
    sliceColorIdx += 1;
  }

  const segColorByKey = new Map<string, string>();
  let segColorIdx = 0;
  for (const [k, s] of segMetaMap) {
    segColorByKey.set(k, config.colorMode === "auto" ? autoColorAt(segColorIdx) : s.semanticColor);
    segColorIdx += 1;
  }

  const recordLookup: Record<string, ReadonlyArray<string>> = {};

  const reduceGroup = (group: ReadonlyArray<RawObservation>): number | null => {
    const nonNull = group.filter((o) => o.value !== null);
    if (nonNull.length === 0) {
      return null;
    }
    if (options.mode === "latest") {
      // For followers (snapshot metric): take latest day's sum per account
      const byDay = new Map<string, number>();
      for (const o of nonNull) {
        const dKey = o.orderKey ?? o.sliceKey;
        byDay.set(dKey, (byDay.get(dKey) ?? 0) + (o.value ?? 0));
      }
      const latestDay = [...byDay.keys()].toSorted().at(-1);
      return latestDay === undefined ? null : (byDay.get(latestDay) ?? null);
    }
    if (options.mode === "avg-per-record") {
      const uniqueIds = new Set(group.map((o) => o.recordId));
      const sum = nonNull.reduce((acc, o) => acc + (o.value ?? 0), 0);
      return uniqueIds.size === 0 ? null : sum / uniqueIds.size;
    }
    if (options.mode === "rate") {
      return computeAggregate(
        nonNull.map((o) => o.value ?? 0),
        "avg",
      );
    }
    return nonNull.reduce((acc, o) => acc + (o.value ?? 0), 0);
  };

  // Build columns & rows
  const columns: Array<InsightsPivotColumn> = [];
  const rows: Array<InsightsPivotRow> = [];

  if (isDist) {
    const allRates = observations.flatMap((o) => (o.value === null ? [] : [o.value]));
    for (const agg of activeAggs) {
      const aggTotal = computeAggregate(allRates, agg);
      columns.push({
        key: agg,
        label: t(`analytics.agg.${agg}`),
        color: AGG_COLORS[agg],
        total: aggTotal,
        formattedTotal: formatMeasureVal(config.measure, aggTotal),
      });
    }

    for (const [sliceKey, bucket] of sliceMap) {
      const rates = bucket.obs.filter((o) => o.value !== null).map((o) => o.value ?? 0);
      const primary = computeAggregate(rates, activeAggs[0] ?? "avg");
      if (config.hideEmpty && (primary === null || primary <= 0)) {
        continue;
      }
      const cells: Record<
        string,
        {
          readonly value: number | null;
          readonly formatted: string;
          readonly sharePct: number | null;
        }
      > = {};
      for (const agg of activeAggs) {
        const v = computeAggregate(rates, agg);
        cells[agg] = {
          value: v,
          formatted: formatMeasureVal(config.measure, v),
          sharePct: null,
        };
      }
      const ids = [...bucket.recordIds];
      recordLookup[sliceKey] = ids;
      rows.push({
        key: sliceKey,
        label: bucket.label,
        color: sliceColorByKey.get(sliceKey) ?? bucket.semanticColor,
        total: primary,
        formattedTotal: formatMeasureVal(config.measure, primary),
        cells,
        recordIds: ids,
      });
    }
  } else {
    const hasSegments = config.segment !== "none" && segMetaMap.size > 0;
    if (hasSegments) {
      for (const [segKey, segMeta] of segMetaMap) {
        const matching = observations.filter((o) => o.segmentKey === segKey);
        const colTotal = reduceGroup(matching);
        if (config.hideEmpty && (colTotal === null || colTotal <= 0)) {
          continue;
        }
        columns.push({
          key: segKey,
          label: segMeta.label,
          color: segColorByKey.get(segKey) ?? segMeta.semanticColor,
          total: colTotal,
          formattedTotal: formatMeasureVal(config.measure, colTotal),
        });
      }
      columns.sort((a, b) => (b.total ?? -1) - (a.total ?? -1));
    }

    for (const [sliceKey, bucket] of sliceMap) {
      const sliceTotal = reduceGroup(bucket.obs);
      if (config.hideEmpty && (sliceTotal === null || sliceTotal <= 0)) {
        continue;
      }
      const ids = [...bucket.recordIds];
      recordLookup[sliceKey] = ids;

      const cells: Record<
        string,
        {
          readonly value: number | null;
          readonly formatted: string;
          readonly sharePct: number | null;
        }
      > = {};
      if (hasSegments) {
        for (const col of columns) {
          const cellObs = bucket.obs.filter((o) => o.segmentKey === col.key);
          const cellVal = cellObs.length === 0 ? 0 : reduceGroup(cellObs);
          const cellIds = [...new Set(cellObs.map((o) => o.recordId))];
          recordLookup[`${sliceKey}::${col.key}`] = cellIds;
          const sharePct =
            sliceTotal !== null && sliceTotal > 0 && cellVal !== null
              ? (cellVal / sliceTotal) * 100
              : null;
          cells[col.key] = {
            value: cellVal,
            formatted: formatMeasureVal(config.measure, cellVal),
            sharePct,
          };
        }
      }

      rows.push({
        key: sliceKey,
        label: bucket.label,
        color: sliceColorByKey.get(sliceKey) ?? bucket.semanticColor,
        total: sliceTotal,
        formattedTotal: formatMeasureVal(config.measure, sliceTotal),
        cells,
        recordIds: ids,
      });
    }
  }

  // Sort rows (date slices chronologically for chart; table obeys user sort!)
  const dir = options.sortDir === "asc" ? 1 : -1;
  const sortedRows = [...rows].toSorted((a, b) => {
    if (options.sortBy === "slice") {
      const ak = sliceMap.get(a.key)?.orderKey ?? a.label;
      const bk = sliceMap.get(b.key)?.orderKey ?? b.label;
      return ak.localeCompare(bk) * dir;
    }
    if (options.sortBy === "total") {
      return ((a.total ?? -1) - (b.total ?? -1)) * dir;
    }
    const av = a.cells[options.sortBy]?.value ?? -1;
    const bv = b.cells[options.sortBy]?.value ?? -1;
    return (av - bv) * dir;
  });

  // Chart slices: chronological ascending for date slices, sorted table order for categorical slices
  const chartOrderedRows = isDateSlice(config.slice)
    ? [...rows].toSorted((a, b) => {
        const ak = sliceMap.get(a.key)?.orderKey ?? a.label;
        const bk = sliceMap.get(b.key)?.orderKey ?? b.label;
        return ak.localeCompare(bk);
      })
    : sortedRows;

  const chartSlices: ReadonlyArray<InsightsChartSlice> = chartOrderedRows.map((row) => ({
    key: row.key,
    label: row.label,
    color: row.color,
    total: row.total,
    formattedTotal: row.formattedTotal,
    segments: isDist
      ? []
      : columns.map((col): InsightsChartSegment => {
          const cell = row.cells[col.key];
          return {
            key: col.key,
            label: col.label,
            color: col.color,
            value: cell?.value ?? 0,
            formatted: cell?.formatted ?? formatMeasureVal(config.measure, 0),
            sharePct: cell?.sharePct ?? null,
          };
        }),
  }));

  const effectiveChartMode: "bars" | "line" =
    isDist || (isDateSlice(config.slice) && config.chartStyle === "line") ? "line" : "bars";

  const lineSeries: Array<InsightsChartLineSeries> = [];
  if (effectiveChartMode === "line") {
    if (isDist || columns.length > 0) {
      for (const col of columns) {
        lineSeries.push({
          key: col.key,
          label: col.label,
          color: col.color,
          values: chartOrderedRows.map((row) => row.cells[col.key]?.value ?? null),
        });
      }
    } else {
      let lineColor = "var(--peal-accent)";
      if (config.measure === "reach") {
        lineColor = "var(--peal-success)";
      } else if (config.measure === "followers") {
        lineColor = "var(--peal-info)";
      }
      lineSeries.push({
        key: "total",
        label: measureLabelOf(config.measure),
        color: lineColor,
        values: chartOrderedRows.map((row) => row.total),
      });
    }
  }

  const heroTotal = isDist
    ? computeAggregate(
        observations.flatMap((o) => (o.value === null ? [] : [o.value])),
        activeAggs[0] ?? "avg",
      )
    : reduceGroup(observations);

  return {
    measure: config.measure,
    measureLabel: measureLabelOf(config.measure),
    sliceLabel: sliceLabelOf(config.slice, config.granularity),
    acrossAllLabel: acrossAllLabelOf(config.slice),
    unitLabel: measureUnitOf(config.measure),
    heroTotal,
    heroFormatted: formatMeasureVal(config.measure, heroTotal),
    isPercent: config.measure === "engagement-rate",
    chartMode: effectiveChartMode,
    columns,
    rows: sortedRows,
    chartSlices,
    lineSeries,
    recordLookup,
  };
};

const postMeasureValue = (row: AnalyticsPostRow, measure: InsightsMeasure): number | null => {
  if (measure === "post-count") {
    return 1;
  }
  if (row.latest === null) {
    return null;
  }
  if (measure === "impressions") {
    return row.latest.impressions;
  }
  if (measure === "engagements") {
    return engagementOf(row.latest);
  }
  if (measure === "engagement-rate") {
    return engagementRateOf(row.latest);
  }
  if (measure === "reach") {
    return row.latest.reach;
  }
  if (measure === "views") {
    return row.latest.views;
  }
  return null;
};

export const buildPostsPivot = (
  posts: ReadonlyArray<AnalyticsPostRow>,
  accounts: ReadonlyArray<SocialAccountLine>,
  roster: Readonly<Record<string, RosterEntry>>,
  config: InsightsConfig,
  sortBy: string,
  sortDir: InsightsSortDir,
): InsightsPivotResult => {
  const obs: Array<RawObservation> = [];
  const seenAccountIds = new Set<string>();

  for (const row of posts) {
    seenAccountIds.add(row.socialAccountId);
    const plat = platformMetaOf(row.platform);
    const acc = channelSummaryOf(row.socialAccountId, roster);
    const isoDay = DateTime.formatIsoDateUtc(row.publishedAt);
    const dateBucket = bucketIsoDate(isoDay, config.granularity);

    let sliceKey: string = row.platform;
    let sliceLabel: string = plat.label;
    let sliceColor: string = plat.color;
    let orderKey: string | undefined;

    if (config.slice === "account") {
      sliceKey = row.socialAccountId;
      sliceLabel = acc.label;
      sliceColor = acc.color;
    } else if (config.slice === "published-date") {
      sliceKey = dateBucket;
      sliceLabel = dateBucket;
      sliceColor = "var(--peal-accent)";
      orderKey = dateBucket;
    } else if (config.slice === "source") {
      sliceKey = row.source;
      sliceLabel =
        row.source === "peal" ? t("analytics.source.peal") : t("analytics.source.external");
      sliceColor = row.source === "peal" ? "var(--peal-accent)" : "var(--peal-info)";
    }

    if (config.segment === "engagement-type" && config.measure === "engagements") {
      if (row.latest === null) {
        obs.push({
          recordId: row.targetId,
          sliceKey,
          sliceLabel,
          sliceColor,
          segmentKey: null,
          segmentLabel: null,
          segmentColor: null,
          value: null,
          orderKey,
        });
      } else {
        for (const kind of ENGAGEMENT_BREAKDOWN_META) {
          obs.push({
            recordId: row.targetId,
            sliceKey,
            sliceLabel,
            sliceColor,
            segmentKey: kind.key,
            segmentLabel: kind.label(),
            segmentColor: kind.color,
            value: kind.pick(row.latest),
            orderKey,
          });
        }
      }
      continue;
    }

    let segmentKey: string | null = null;
    let segmentLabel: string | null = null;
    let segmentColor: string | null = null;
    if (config.segment === "platform") {
      segmentKey = row.platform;
      segmentLabel = plat.label;
      segmentColor = plat.color;
    } else if (config.segment === "account") {
      segmentKey = row.socialAccountId;
      segmentLabel = acc.label;
      segmentColor = acc.color;
    } else if (config.segment === "source") {
      segmentKey = row.source;
      segmentLabel =
        row.source === "peal" ? t("analytics.source.peal") : t("analytics.source.external");
      segmentColor = row.source === "peal" ? "var(--peal-accent)" : "var(--peal-info)";
    }

    obs.push({
      recordId: row.targetId,
      sliceKey,
      sliceLabel,
      sliceColor,
      segmentKey,
      segmentLabel,
      segmentColor,
      value: postMeasureValue(row, config.measure),
      orderKey,
    });
  }

  // Ensure connected accounts with zero posts still appear cleanly when slicing by Platform/Account (unless Hide empty is on)
  if (!config.hideEmpty && (config.slice === "platform" || config.slice === "account")) {
    for (const acc of accounts) {
      if (seenAccountIds.has(acc.socialAccountId)) {
        continue;
      }
      const plat = platformMetaOf(acc.platform);
      const summary = channelSummaryOf(acc.socialAccountId, roster);
      obs.push({
        recordId: `empty-${acc.socialAccountId}`,
        sliceKey: config.slice === "account" ? acc.socialAccountId : acc.platform,
        sliceLabel: config.slice === "account" ? summary.label : plat.label,
        sliceColor: config.slice === "account" ? summary.color : plat.color,
        segmentKey: null,
        segmentLabel: null,
        segmentColor: null,
        value: null,
      });
    }
  }

  return aggregatePivot(obs, config, {
    sortBy,
    sortDir,
    mode: config.measure === "engagement-rate" ? "rate" : "sum",
  });
};

export const buildAudiencePivot = (
  days: ReadonlyArray<SocialAccountDayRow>,
  roster: Readonly<Record<string, RosterEntry>>,
  config: InsightsConfig,
  sortBy: string,
  sortDir: InsightsSortDir,
): InsightsPivotResult => {
  const obs: Array<RawObservation> = [];
  for (const row of days) {
    const plat = platformMetaOf(row.platform);
    const acc = channelSummaryOf(row.socialAccountId, roster);
    const bucket = bucketIsoDate(row.day, config.granularity);

    let sliceKey: string = bucket;
    let sliceLabel: string = bucket;
    let sliceColor = "var(--peal-accent)";
    let orderKey: string = row.day;

    if (config.slice === "platform") {
      sliceKey = row.platform;
      sliceLabel = plat.label;
      sliceColor = plat.color;
    } else if (config.slice === "account") {
      sliceKey = row.socialAccountId;
      sliceLabel = acc.label;
      sliceColor = acc.color;
    } else {
      orderKey = bucket;
    }

    let segmentKey: string | null = null;
    let segmentLabel: string | null = null;
    let segmentColor: string | null = null;
    if (config.segment === "platform") {
      segmentKey = row.platform;
      segmentLabel = plat.label;
      segmentColor = plat.color;
    } else if (config.segment === "account") {
      segmentKey = row.socialAccountId;
      segmentLabel = acc.label;
      segmentColor = acc.color;
    }

    let value: number | null = row.views;
    if (config.measure === "reach") {
      value = row.reach;
    } else if (config.measure === "followers") {
      value = row.followers;
    } else if (config.measure === "daily-posts") {
      value = row.posts;
    }

    obs.push({
      recordId: `${row.socialAccountId}::${row.day}`,
      sliceKey,
      sliceLabel,
      sliceColor,
      segmentKey,
      segmentLabel,
      segmentColor,
      value,
      orderKey,
    });
  }

  return aggregatePivot(obs, config, {
    sortBy,
    sortDir,
    mode: config.measure === "followers" ? "latest" : "sum",
  });
};

interface ThreadStateBadge {
  readonly key: string;
  readonly label: string;
  readonly color: string;
}

const threadStateOf = (row: ThreadRow): ThreadStateBadge => {
  if (row.unanswered > 0) {
    return {
      key: "unanswered",
      label: t("analytics.state.unanswered"),
      color: "var(--peal-warning)",
    };
  }
  if (row.openComments > 0) {
    return { key: "open", label: t("analytics.state.open"), color: "var(--peal-info)" };
  }
  return { key: "resolved", label: t("analytics.state.resolved"), color: "var(--peal-success)" };
};

const summaryFromMap = (
  id: string,
  roster: Readonly<Record<string, RosterSummary>>,
): RosterSummary => roster[id] ?? { label: id.slice(0, 8), color: "var(--peal-accent)" };

export const buildInboxPivot = (
  threads: ReadonlyArray<ThreadRow>,
  roster: Readonly<Record<string, RosterSummary>>,
  config: InsightsConfig,
  sortBy: string,
  sortDir: InsightsSortDir,
): InsightsPivotResult => {
  const obs: Array<RawObservation> = [];
  for (const row of threads) {
    const plat = platformMetaOf(row.platform);
    const acc = summaryFromMap(row.socialAccountId, roster);
    const state = threadStateOf(row);
    const isoDay = DateTime.formatIsoDateUtc(row.lastCommentAt ?? row.publishedAt);
    const bucket = bucketIsoDate(isoDay, config.granularity);

    let sliceKey: string = row.platform;
    let sliceLabel: string = plat.label;
    let sliceColor: string = plat.color;
    let orderKey: string | undefined;

    if (config.slice === "account") {
      sliceKey = row.socialAccountId;
      sliceLabel = acc.label;
      sliceColor = acc.color;
    } else if (config.slice === "state") {
      sliceKey = state.key;
      sliceLabel = state.label;
      sliceColor = state.color;
    } else if (config.slice === "activity-date") {
      sliceKey = bucket;
      sliceLabel = bucket;
      sliceColor = "var(--peal-accent)";
      orderKey = bucket;
    }

    let segmentKey: string | null = null;
    let segmentLabel: string | null = null;
    let segmentColor: string | null = null;
    if (config.segment === "state") {
      segmentKey = state.key;
      segmentLabel = state.label;
      segmentColor = state.color;
    } else if (config.segment === "platform") {
      segmentKey = row.platform;
      segmentLabel = plat.label;
      segmentColor = plat.color;
    } else if (config.segment === "account") {
      segmentKey = row.socialAccountId;
      segmentLabel = acc.label;
      segmentColor = acc.color;
    }

    let value = row.unanswered;
    if (config.measure === "open-threads") {
      value = row.openComments;
    } else if (config.measure === "comments") {
      value = row.comments;
    } else if (config.measure === "thread-count") {
      value = 1;
    }

    obs.push({
      recordId: row.threadId,
      sliceKey,
      sliceLabel,
      sliceColor,
      segmentKey,
      segmentLabel,
      segmentColor,
      value,
      orderKey,
    });
  }

  return aggregatePivot(obs, config, { sortBy, sortDir, mode: "sum" });
};

export const buildShortLinksPivot = (
  links: ReadonlyArray<ListedLink>,
  roster: Readonly<Record<string, RosterSummary>>,
  config: InsightsConfig,
  sortBy: string,
  sortDir: InsightsSortDir,
): InsightsPivotResult => {
  const obs: Array<RawObservation> = [];
  for (const row of links) {
    const acc = summaryFromMap(row.socialAccountId, roster);
    const statusKey = row.disabled ? "disabled" : "active";
    const statusLabel = row.disabled
      ? t("analytics.shortLinks.statusDisabled")
      : t("analytics.shortLinks.statusActive");
    const statusColor = row.disabled ? "var(--peal-warning)" : "var(--peal-success)";
    const isoDay = DateTime.formatIsoDateUtc(row.createdAt);
    const bucket = bucketIsoDate(isoDay, config.granularity);

    let sliceKey: string = row.code;
    let sliceLabel: string = shortLinkPath(row.code);
    let sliceColor: string = acc.color;
    let orderKey: string | undefined;

    if (config.slice === "account") {
      sliceKey = row.socialAccountId;
      sliceLabel = acc.label;
      sliceColor = acc.color;
    } else if (config.slice === "status") {
      sliceKey = statusKey;
      sliceLabel = statusLabel;
      sliceColor = statusColor;
    } else if (config.slice === "created-date") {
      sliceKey = bucket;
      sliceLabel = bucket;
      sliceColor = "var(--peal-accent)";
      orderKey = bucket;
    }

    let segmentKey: string | null = null;
    let segmentLabel: string | null = null;
    let segmentColor: string | null = null;
    if (config.segment === "account") {
      segmentKey = row.socialAccountId;
      segmentLabel = acc.label;
      segmentColor = acc.color;
    } else if (config.segment === "status") {
      segmentKey = statusKey;
      segmentLabel = statusLabel;
      segmentColor = statusColor;
    }

    const value = config.measure === "link-count" ? 1 : row.clicks;

    obs.push({
      recordId: row.code,
      sliceKey,
      sliceLabel,
      sliceColor,
      segmentKey,
      segmentLabel,
      segmentColor,
      value,
      orderKey,
    });
  }

  return aggregatePivot(obs, config, {
    sortBy,
    sortDir,
    mode: config.measure === "avg-clicks" ? "avg-per-record" : "sum",
  });
};

/**
 * Lightweight pivot builder used by the pervasive `⌘⇧I` Insights sidebar lens
 * on `PostsScreen` so users can slice & segment their currently filtered post
 * queue without leaving the list.
 */
const lensStatusColorOf = (status: string): string => {
  if (status === "draft") {
    return "var(--peal-ink-tertiary)";
  }
  if (status === "scheduled") {
    return "var(--peal-info)";
  }
  if (status === "publishing" || status === "partial") {
    return "var(--peal-warning)";
  }
  if (status === "published") {
    return "var(--peal-success)";
  }
  if (status === "failed") {
    return "var(--peal-danger)";
  }
  return "var(--peal-accent)";
};

export const buildPublishingPostsLensPivot = (
  posts: ReadonlyArray<PublishingPostRow>,
  roster: Readonly<Record<string, RosterEntry>>,
  slice: "status" | "platform" | "account",
  segment: "none" | "status" | "platform",
): InsightsPivotResult => {
  const obs: Array<RawObservation> = [];
  for (const row of posts) {
    const statusKey = row.status;
    const statusLabel = statusKey.charAt(0).toUpperCase() + statusKey.slice(1);
    const statusColor = lensStatusColorOf(statusKey);
    const firstAccount = row.socialAccountIds[0];
    const rosterEntry = firstAccount === undefined ? undefined : roster[firstAccount];
    const platformId = rosterEntry?.platform ?? "other";
    const acc =
      firstAccount === undefined
        ? { label: "Unassigned", color: "var(--peal-ink-tertiary)" }
        : channelSummaryOf(firstAccount, roster);
    const plat = platformMetaOf(platformId);

    let sliceKey: string = platformId;
    let sliceLabel: string = plat.label;
    let sliceColor: string = plat.color;
    if (slice === "status") {
      sliceKey = statusKey;
      sliceLabel = statusLabel;
      sliceColor = statusColor;
    } else if (slice === "account") {
      sliceKey = firstAccount ?? "unassigned";
      sliceLabel = acc.label;
      sliceColor = acc.color;
    }

    let segmentKey: string | null = null;
    let segmentLabel: string | null = null;
    let segmentColor: string | null = null;
    if (segment === "status") {
      segmentKey = statusKey;
      segmentLabel = statusLabel;
      segmentColor = statusColor;
    } else if (segment === "platform") {
      segmentKey = platformId;
      segmentLabel = plat.label;
      segmentColor = plat.color;
    }

    obs.push({
      recordId: row.postId,
      sliceKey,
      sliceLabel,
      sliceColor,
      segmentKey,
      segmentLabel,
      segmentColor,
      value: 1,
    });
  }

  let configSlice: InsightsSliceKey = "platform";
  if (slice === "status") {
    configSlice = "status";
  } else if (slice === "account") {
    configSlice = "account";
  }

  let configSegment: InsightsSegmentKey = "none";
  if (segment === "status") {
    configSegment = "status";
  } else if (segment === "platform") {
    configSegment = "platform";
  }

  return aggregatePivot(
    obs,
    {
      measure: "post-count",
      slice: configSlice,
      granularity: "day",
      segment: configSegment,
      aggregations: ["avg"],
      chartStyle: "bars",
      hideEmpty: false,
      logScale: false,
      colorMode: "semantic",
    },
    { sortBy: "total", sortDir: "desc", mode: "sum" },
  );
};

/**
 * Formats the active pivot table as clean GitHub-flavored Markdown ready to
 * paste directly into Slack, Notion, or docs.
 */
export const pivotToMarkdown = (pivot: InsightsPivotResult, title: string): string => {
  const headers = [pivot.sliceLabel, pivot.measureLabel, ...pivot.columns.map((c) => c.label)];
  const sep = headers.map((_, idx) => (idx === 0 ? "---" : "---:"));
  const summaryCells = [
    `**${pivot.acrossAllLabel}**`,
    `**${pivot.heroFormatted}**`,
    ...pivot.columns.map((c) => c.formattedTotal),
  ];
  const bodyRows = pivot.rows.map((row) => [
    row.label,
    row.formattedTotal,
    ...pivot.columns.map((col) => row.cells[col.key]?.formatted ?? "—"),
  ]);
  const formatLine = (cells: ReadonlyArray<string>) => `| ${cells.join(" | ")} |`;
  return [
    `### ${title} — ${pivot.heroFormatted} ${pivot.unitLabel}`,
    "",
    formatLine(headers),
    formatLine(sep),
    formatLine(summaryCells),
    ...bodyRows.map(formatLine),
  ].join("\n");
};

const escapeCsv = (cell: string): string =>
  /[",\n]/u.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;

export const pivotToCsv = (pivot: InsightsPivotResult): string => {
  const headers = [pivot.sliceLabel, pivot.measureLabel, ...pivot.columns.map((c) => c.label)];
  const summary = [
    pivot.acrossAllLabel,
    pivot.heroFormatted,
    ...pivot.columns.map((c) => c.formattedTotal),
  ];
  const rows = pivot.rows.map((row) => [
    row.label,
    row.formattedTotal,
    ...pivot.columns.map((col) => row.cells[col.key]?.formatted ?? ""),
  ]);
  return [headers, summary, ...rows].map((r) => r.map(escapeCsv).join(",")).join("\n");
};

const storageKeyFor = (workspaceId: WorkspaceId, dataset: AnalyticsDataset): string =>
  `peal.analytics.insights.v1.${workspaceId}.${dataset}`;

export const readSavedInsightsConfig = (
  workspaceId: WorkspaceId,
  dataset: AnalyticsDataset,
): InsightsConfig => {
  const fallback = defaultConfigForDataset(dataset);
  try {
    const raw = globalThis.localStorage?.getItem(storageKeyFor(workspaceId, dataset));
    if (raw === null || raw === undefined) {
      return fallback;
    }
    const decoded = Schema.decodeOption(InsightsConfigJson)(raw);
    if (Option.isNone(decoded)) {
      return fallback;
    }
    const validMeasures = measureOptionsForDataset(dataset).map((m) => m.id);
    const validSlices = sliceOptionsForDataset(dataset).map((s) => s.id);
    if (
      !validMeasures.includes(decoded.value.measure) ||
      !validSlices.includes(decoded.value.slice)
    ) {
      return fallback;
    }
    return decoded.value;
  } catch {
    return fallback;
  }
};

export const SaveInsightsConfigCommand = Command.make(
  "peal/analytics/SaveInsightsConfig",
  {
    args: {
      workspaceId: WorkspaceId,
      dataset: AnalyticsDatasetSchema,
      config: InsightsConfigSchema,
    },
  },
  ({ workspaceId, dataset, config }) =>
    Schema.encodeEffect(InsightsConfigJson)(config).pipe(
      Effect.tap((serialized) =>
        Effect.sync(() => {
          try {
            globalThis.localStorage?.setItem(storageKeyFor(workspaceId, dataset), serialized);
          } catch {
            // Ignore storage errors in restricted contexts.
          }
        }),
      ),
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    ),
);

export const ResetInsightsConfigCommand = Command.make(
  "peal/analytics/ResetInsightsConfig",
  {
    args: {
      workspaceId: WorkspaceId,
      dataset: AnalyticsDatasetSchema,
    },
  },
  ({ workspaceId, dataset }) =>
    Effect.sync(() => {
      try {
        globalThis.localStorage?.removeItem(storageKeyFor(workspaceId, dataset));
      } catch {
        // Ignore storage errors in restricted contexts.
      }
      return true;
    }),
);
