import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { engagementOf, engagementRateOf } from "peal-domain-analytics/Metrics";
import { Platform as AnalyticsPlatform } from "peal-domain-analytics/Platform";
import type {
  PostRow,
  SocialAccountDayRow,
  SocialAccountLine,
  Totals,
} from "peal-domain-analytics/Snapshots";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import type { FilterRule } from "#collection/model";
import { t } from "#lib/i18n";
import { channelSummaryOf, platformMetaOf, shortEntityCode } from "#lib/platforms";
import type { ChartBarItem, ChartPoint } from "#ui/chart";
import type { AnalyticsChartMetric } from "./dashboard.ts";

export const RangeKeySchema = Schema.Literals(["7d", "30d", "90d", "6m", "1y"]);
export type RangeKey = typeof RangeKeySchema.Type;

export const AnalyticsViewTabSchema = Schema.Literals([
  "overview",
  "posting",
  "inbox",
  "short-links",
]);
export type AnalyticsViewTab = typeof AnalyticsViewTabSchema.Type;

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
  { id: "6m", label: t("analytics.range.6m"), days: 180 },
  { id: "1y", label: t("analytics.range.1y"), days: 365 },
];

export const isRangeKey = Schema.is(RangeKeySchema);
const isAnalyticsViewTab = Schema.is(AnalyticsViewTabSchema);

export interface ParsedAnalyticsView {
  readonly tab: AnalyticsViewTab;
  readonly range: RangeKey;
}

export const parseAnalyticsView = (
  raw: string | null | undefined,
  fallbackRange: RangeKey = "30d",
): ParsedAnalyticsView => {
  if (raw !== null && raw !== undefined) {
    if (isAnalyticsViewTab(raw)) {
      return { tab: raw, range: fallbackRange };
    }
    if (isRangeKey(raw)) {
      return { tab: "overview", range: raw };
    }
  }
  return { tab: "overview", range: fallbackRange };
};

export interface UtcDayRange {
  readonly from: CalendarDay;
  readonly to: CalendarDay;
}

export const rangeDaysOf = (range: RangeKey): number =>
  rangeTabs.find((tab) => tab.id === range)?.days ?? 30;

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

const sumNullable = (values: ReadonlyArray<number | null>): number | null =>
  values.some((v) => v !== null) ? values.reduce<number>((sum, v) => sum + (v ?? 0), 0) : null;

/**
 * Rolls up `Totals` across a filtered subset of social accounts while strictly
 * preserving null-vs-zero semantics (a nullable field stays `null` if no
 * selected account reported it).
 */
export const aggregateAccountTotals = (accounts: ReadonlyArray<SocialAccountLine>): Totals => ({
  posts: accounts.reduce((sum, a) => sum + a.totals.posts, 0),
  likes: accounts.reduce((sum, a) => sum + a.totals.likes, 0),
  comments: accounts.reduce((sum, a) => sum + a.totals.comments, 0),
  shares: accounts.reduce((sum, a) => sum + a.totals.shares, 0),
  quotes: sumNullable(accounts.map((a) => a.totals.quotes)),
  impressions: sumNullable(accounts.map((a) => a.totals.impressions)),
  clicks: sumNullable(accounts.map((a) => a.totals.clicks)),
  reach: sumNullable(accounts.map((a) => a.totals.reach)),
  saves: sumNullable(accounts.map((a) => a.totals.saves)),
  views: sumNullable(accounts.map((a) => a.totals.views)),
});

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

export const toDailyBarItems = (
  points: ReadonlyArray<DailyPoint>,
  color: string,
): ReadonlyArray<ChartBarItem> =>
  points.flatMap((pt) =>
    pt.value === null
      ? []
      : [
          {
            id: pt.day,
            label: pt.day.slice(5),
            value: pt.value,
            color,
          },
        ],
  );

export const sparklineSeriesOf = (
  rows: ReadonlyArray<SocialAccountDayRow>,
  metric: ChartMetric,
): ReadonlyArray<number> =>
  aggregateDailyMetric(rows, metric).flatMap((pt) => (pt.value === null ? [] : [pt.value]));

const channelMetricValueOf = (
  account: SocialAccountLine,
  metric: AnalyticsChartMetric,
): number | null => {
  if (metric === "impressions") {
    return account.totals.impressions;
  }
  if (metric === "engagement") {
    return engagementOf(account.totals);
  }
  if (metric === "followers") {
    return account.followers;
  }
  if (metric === "posts") {
    return account.totals.posts;
  }
  if (metric === "reach") {
    return account.totals.reach;
  }
  return account.totals.views;
};

/**
 * Builds ranked bar items for channels that reported a positive value for
 * `metric` (never fabricating `0` for null channels).
 */
export const buildChannelMetricBars = (
  accounts: ReadonlyArray<SocialAccountLine>,
  roster: Readonly<Record<string, RosterEntry>>,
  metric: AnalyticsChartMetric,
): ReadonlyArray<ChartBarItem> => {
  const scored: Array<{ readonly account: SocialAccountLine; readonly value: number }> = [];
  for (const account of accounts) {
    const val = channelMetricValueOf(account, metric);
    if (val !== null && val > 0) {
      scored.push({ account, value: val });
    }
  }
  return scored
    .toSorted((a, b) => b.value - a.value)
    .map(({ account, value }) => {
      const summary = channelSummaryOf(account.socialAccountId, roster);
      const platform = platformMetaOf(account.platform);
      const eng = engagementOf(account.totals);
      return {
        id: account.socialAccountId,
        label: summary.label,
        value,
        color: platform.color,
        detail:
          metric === "engagement"
            ? `${account.totals.posts} ${t("analytics.channels.posts").toLowerCase()}`
            : `${eng.toLocaleString("en-US")} ${t("analytics.channels.engagement").toLowerCase()}`,
      };
    });
};

export const buildPostMetricBars = (
  posts: ReadonlyArray<PostRow>,
  metric: AnalyticsChartMetric,
): ReadonlyArray<ChartBarItem> => {
  const scored: Array<{ readonly row: PostRow; readonly value: number }> = [];
  for (const row of posts) {
    if (row.latest === null) {
      continue;
    }
    const val = metric === "engagement" ? engagementOf(row.latest) : row.latest.impressions;
    if (val !== null && val > 0) {
      scored.push({ row, value: val });
    }
  }
  return scored
    .toSorted((a, b) => b.value - a.value)
    .slice(0, 6)
    .map(({ row, value }) => {
      const platform = platformMetaOf(row.platform);
      const code = shortEntityCode(row.postId ?? row.targetId);
      return {
        id: row.targetId,
        label: `${platform.label} ${code}`,
        value,
        color: platform.color,
      };
    });
};

export const sortPublishedPosts = (
  posts: ReadonlyArray<PostRow>,
  orderBy: string,
  direction: "asc" | "desc",
): ReadonlyArray<PostRow> => {
  const dir = direction === "asc" ? 1 : -1;
  const metricOf = (row: PostRow): number => {
    if (orderBy === "impressions") {
      return row.latest?.impressions ?? -1;
    }
    if (orderBy === "engagement") {
      return row.latest === null ? -1 : engagementOf(row.latest);
    }
    if (orderBy === "rate") {
      return row.latest === null ? -1 : (engagementRateOf(row.latest) ?? -1);
    }
    return DateTime.toEpochMillis(row.publishedAt);
  };
  return [...posts].toSorted((a, b) => (metricOf(a) - metricOf(b)) * dir);
};

export const sortAccountsTable = (
  accounts: ReadonlyArray<SocialAccountLine>,
  orderBy: string,
  direction: "asc" | "desc",
): ReadonlyArray<SocialAccountLine> => {
  const dir = direction === "asc" ? 1 : -1;
  const metricOf = (acc: SocialAccountLine): number => {
    if (orderBy === "followers") {
      return acc.followers ?? -1;
    }
    if (orderBy === "posts") {
      return acc.totals.posts;
    }
    if (orderBy === "engagement") {
      return engagementOf(acc.totals);
    }
    return acc.totals.impressions ?? -1;
  };
  return [...accounts].toSorted((a, b) => (metricOf(a) - metricOf(b)) * dir);
};

/**
 * Breaks down real aggregate `Totals` into Likes, Comments, Shares, and Saves
 * bars (omitting zero/null categories so the chart never fabricates data).
 */
export const buildEngagementBreakdownBars = (totals: Totals): ReadonlyArray<ChartBarItem> => {
  const entries: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly value: number;
    readonly color: string;
  }> = [
    {
      id: "likes",
      label: t("analytics.breakdown.likes"),
      value: totals.likes,
      color: "var(--peal-accent)",
    },
    {
      id: "comments",
      label: t("analytics.breakdown.comments"),
      value: totals.comments,
      color: "var(--peal-info)",
    },
    {
      id: "shares",
      label: t("analytics.breakdown.shares"),
      value: totals.shares,
      color: "var(--peal-success)",
    },
    ...(totals.saves !== null && totals.saves > 0
      ? [
          {
            id: "saves",
            label: t("analytics.breakdown.saves"),
            value: totals.saves,
            color: "var(--peal-warning)",
          },
        ]
      : []),
  ];
  return entries.filter((e) => e.value > 0).toSorted((a, b) => b.value - a.value);
};

export const totalFollowersOf = (accounts: ReadonlyArray<SocialAccountLine>): number | null => {
  const reported = accounts.filter((a) => a.followers !== null);
  if (reported.length === 0) {
    return null;
  }
  return reported.reduce((sum, a) => sum + (a.followers ?? 0), 0);
};

const isAnalyticsPlatform = Schema.is(AnalyticsPlatform);

const safeDecodeSegment = (raw: string): string => {
  try {
    return decodeURIComponent(raw);
  } catch {
    return "";
  }
};

/**
 * Parses `?filter=` URL rules for Analytics (`range` preset, `channel` dynamic
 * account IDs, and `platform` literals) so shareable links survive initial boot
 * before queries resolve.
 */
export const parseAnalyticsUrlFilters = (
  raw: string | null | undefined,
): ReadonlyArray<FilterRule> => {
  if (raw === null || raw === undefined || raw.trim() === "") {
    return [];
  }
  const rules: Array<FilterRule> = [];
  const seenFacets = new Set<string>();
  for (const rawSegment of raw.split(";")) {
    const segment = rawSegment.trim();
    const pieces = segment.split(":");
    if (pieces.length !== 3) {
      continue;
    }
    const [facet, op, rawValues] = pieces;
    if (
      (facet !== "range" && facet !== "channel" && facet !== "platform") ||
      seenFacets.has(facet) ||
      (op !== "is" && op !== "is_not") ||
      rawValues === undefined
    ) {
      continue;
    }
    if (facet === "range" && op !== "is") {
      continue;
    }
    const values: Array<string> = [];
    for (const part of rawValues.split(",")) {
      const decoded = safeDecodeSegment(part.trim());
      if (decoded === "" || values.includes(decoded)) {
        continue;
      }
      if (facet === "platform" && !isAnalyticsPlatform(decoded)) {
        continue;
      }
      if (facet === "range") {
        if (!isRangeKey(decoded) || values.length > 0) {
          continue;
        }
      }
      values.push(decoded);
    }
    if (values.length > 0) {
      seenFacets.add(facet);
      rules.push({ facet, operator: op, values });
    }
  }
  return rules;
};

export const rangeFromFilterRules = (
  rules: ReadonlyArray<FilterRule>,
  fallback: RangeKey = "30d",
): RangeKey => {
  const rangeRule = rules.find((rule) => rule.facet === "range" && rule.operator === "is");
  const raw = rangeRule?.values[0];
  return raw !== undefined && isRangeKey(raw) ? raw : fallback;
};

export const RosterSummarySchema = Schema.Struct({
  label: Schema.String,
  color: Schema.String,
});

export type RosterSummary = typeof RosterSummarySchema.Type;

export const buildRosterSummaryMap = (roster: Readonly<Record<string, RosterEntry>>) => {
  const out: Record<string, RosterSummary> = {};
  for (const id of Object.keys(roster)) {
    const summary = channelSummaryOf(id, roster);
    out[id] = { label: summary.label, color: summary.color };
  }
  return out;
};

export const shortLinkPath = (code: string): string => `/l/${code}`;

export const shortLinkFullUrl = (code: string): string => {
  const path = shortLinkPath(code);
  const origin = globalThis.location?.origin;
  if (origin !== undefined && origin.length > 0 && origin !== "null") {
    return `${origin}${path}`;
  }
  return path;
};
