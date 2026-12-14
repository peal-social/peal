import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { Platform as AnalyticsPlatform } from "peal-domain-analytics/Platform";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import type { FilterRule } from "#collection/model";
import { t } from "#lib/i18n";
import { channelSummaryOf } from "#lib/platforms";

export const RangeKeySchema = Schema.Literals(["7d", "30d", "90d", "6m", "1y"]);
export type RangeKey = typeof RangeKeySchema.Type;

export const AnalyticsDatasetSchema = Schema.Literals([
  "posts",
  "audience",
  "inbox",
  "short-links",
]);
export type AnalyticsDataset = typeof AnalyticsDatasetSchema.Type;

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
const isAnalyticsDataset = Schema.is(AnalyticsDatasetSchema);

export interface ParsedAnalyticsView {
  readonly dataset: AnalyticsDataset;
  readonly range: RangeKey;
}

export const parseAnalyticsView = (
  raw: string | null | undefined,
  fallbackRange: RangeKey = "30d",
): ParsedAnalyticsView => {
  if (raw !== null && raw !== undefined) {
    if (isAnalyticsDataset(raw)) {
      return { dataset: raw, range: fallbackRange };
    }
    if (isRangeKey(raw)) {
      return { dataset: "posts", range: raw };
    }
  }
  return { dataset: "posts", range: fallbackRange };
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
  value === null ? t("analytics.notReported") : Math.round(value).toLocaleString("en-US");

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

export const shortLinkPath = (code: string): string => `/l/${code}`;

export const shortLinkFullUrl = (code: string): string => {
  const path = shortLinkPath(code);
  const origin = globalThis.location?.origin;
  if (origin !== undefined && origin.length > 0 && origin !== "null") {
    return `${origin}${path}`;
  }
  return path;
};
