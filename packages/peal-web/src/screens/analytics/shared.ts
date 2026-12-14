import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { engagementOf } from "peal-domain-analytics/Metrics";
import type { SocialAccountDayRow, SocialAccountLine } from "peal-domain-analytics/Snapshots";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { t } from "#lib/i18n";
import { channelSummaryOf, platformMetaOf } from "#lib/platforms";
import type { ChartBarItem, ChartPoint } from "#ui/chart";

export const RangeKeySchema = Schema.Literals(["7d", "30d", "90d"]);
export type RangeKey = typeof RangeKeySchema.Type;

export const AnalyticsTabSchema = Schema.Literals(["overview", "short-links"]);
export type AnalyticsTab = typeof AnalyticsTabSchema.Type;

export const ChartMetricSchema = Schema.Literals(["views", "reach", "followers"]);
export type ChartMetric = typeof ChartMetricSchema.Type;

export interface RangeTabItem {
  readonly id: RangeKey;
  readonly label: string;
  readonly days: number;
}

export const rangeTabs: ReadonlyArray<RangeTabItem> = [
  { id: "7d", label: t("analytics.range.7d"), days: 7 },
  { id: "30d", label: t("analytics.range.30d"), days: 30 },
  { id: "90d", label: t("analytics.range.90d"), days: 90 },
];

export interface ParsedAnalyticsView {
  readonly tab: AnalyticsTab;
  readonly range: RangeKey;
}

export const parseAnalyticsView = (
  raw: string | null | undefined,
  fallbackRange: RangeKey = "30d",
): ParsedAnalyticsView => {
  if (raw === "short-links") {
    return { tab: "short-links", range: fallbackRange };
  }
  if (raw === "7d" || raw === "30d" || raw === "90d") {
    return { tab: "overview", range: raw };
  }
  return { tab: "overview", range: fallbackRange };
};

export const rangeDaysOf = (range: RangeKey): number =>
  rangeTabs.find((tab) => tab.id === range)?.days ?? 30;

export interface UtcDayRange {
  readonly from: CalendarDay;
  readonly to: CalendarDay;
}

export const utcDayRangeFor = (anchorMs: number, range: RangeKey): UtcDayRange => {
  const days = rangeDaysOf(range);
  const end = DateTime.makeUnsafe(anchorMs);
  const start = DateTime.subtract(end, { days: days - 1 });
  return {
    from: CalendarDay.make(DateTime.formatIsoDateUtc(start)),
    to: CalendarDay.make(DateTime.formatIsoDateUtc(end)),
  };
};

export const formatCount = (value: number | null): string =>
  value === null ? t("analytics.notReported") : value.toLocaleString("en-US");

export const formatRate = (rate: number | null): string =>
  rate === null ? t("analytics.notReported") : `${rate.toFixed(2)}%`;

export interface PeriodDelta {
  readonly text: string;
  readonly positive: boolean;
}

/**
 * Computes period-over-period percentage change ONLY when `previousKept` is true
 * and both current and previous counts are non-null (and previous > 0), never
 * fabricating growth from missing retention or null platform metrics.
 */
export const formatPeriodDelta = (
  current: number | null,
  previous: number | null,
  previousKept: boolean,
): PeriodDelta | null => {
  if (!previousKept || current === null || previous === null || previous <= 0) {
    return null;
  }
  const pct = Math.round(((current - previous) / previous) * 100);
  if (pct === 0) {
    return { text: "0%", positive: true };
  }
  return { text: `${pct > 0 ? "+" : ""}${pct}%`, positive: pct > 0 };
};

export interface DailyPoint {
  readonly day: string;
  readonly value: number | null;
}

export const aggregateDailyMetric = (
  rows: ReadonlyArray<SocialAccountDayRow>,
  metric: ChartMetric,
): ReadonlyArray<DailyPoint> => {
  const buckets = new Map<string, { sum: number; hasValue: boolean }>();
  for (const row of rows) {
    const existing = buckets.get(row.day) ?? { sum: 0, hasValue: false };
    let val: number | null = row.followers;
    if (metric === "views") {
      val = row.views;
    } else if (metric === "reach") {
      val = row.reach;
    }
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

export const toAreaChartPoints = (points: ReadonlyArray<DailyPoint>): ReadonlyArray<ChartPoint> =>
  points.flatMap((pt) => (pt.value === null ? [] : [{ label: pt.day, value: pt.value }]));

export const sparklineSeriesOf = (
  rows: ReadonlyArray<SocialAccountDayRow>,
  metric: ChartMetric,
): ReadonlyArray<number> =>
  aggregateDailyMetric(rows, metric).flatMap((pt) => (pt.value === null ? [] : [pt.value]));

/**
 * Builds ranked horizontal bar items for channels that actually reported
 * impressions (never fabricating `0` for null channels).
 */
export const buildChannelComparisonBars = (
  accounts: ReadonlyArray<SocialAccountLine>,
  roster: Readonly<Record<string, RosterEntry>>,
): ReadonlyArray<ChartBarItem> =>
  accounts
    .filter((acc) => acc.totals.impressions !== null && acc.totals.impressions > 0)
    .toSorted((a, b) => (b.totals.impressions ?? 0) - (a.totals.impressions ?? 0))
    .map((acc) => {
      const summary = channelSummaryOf(acc.socialAccountId, roster);
      const platform = platformMetaOf(acc.platform);
      const eng = engagementOf(acc.totals);
      return {
        id: acc.socialAccountId,
        label: summary.label,
        value: acc.totals.impressions ?? 0,
        color: platform.color,
        detail: `${eng.toLocaleString("en-US")} ${t("analytics.channels.engagement").toLowerCase()}`,
      };
    });

export const shortLinkPath = (code: string): string => `/l/${code}`;

export const shortLinkFullUrl = (code: string): string => {
  const path = shortLinkPath(code);
  const origin = globalThis.location?.origin;
  if (origin !== undefined && origin.length > 0 && origin !== "null") {
    return `${origin}${path}`;
  }
  return path;
};
