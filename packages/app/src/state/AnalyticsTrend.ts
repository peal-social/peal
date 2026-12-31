import type { AdNetwork } from "@peal/shared/Ads";
import type {
  OrganicDailyPoint,
  OrganicTimeSeries,
  PaidDailyPoint,
  PaidTimeSeries,
} from "@peal/shared/AnalyticsTimeSeries";
import { AnalyticsTimeSeries, shiftCalendarDay, sumKnown } from "@peal/shared/AnalyticsTimeSeries";
import type { CalendarDay } from "@peal/shared/CalendarDay";
import type { PealAreaChartPoint } from "@peal/ui/app";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";

export const ChartRange = Schema.Literals(["7d", "14d", "30d"]);
export type ChartRange = typeof ChartRange.Type;

const TREND_DAYS: Readonly<Record<ChartRange, number>> = { "14d": 14, "30d": 30, "7d": 7 };

/** The first day of a chart that ends on `to`, which it counts. */
export const trendStartOf = (range: ChartRange, to: CalendarDay): CalendarDay =>
  shiftCalendarDay(to, 1 - TREND_DAYS[range]);

/** What a chart asks for. An answer to anything else is an older one and isn't shown. */
export const TrendRequest = Schema.Struct({
  /** Counts the times someone pressed Try again. */
  attempt: Schema.Int,
  range: ChartRange,
  scope: Schema.Literals(["organic", "paid"]),
  workspaceId: Schema.String,
});
export type TrendRequest = typeof TrendRequest.Type;

export const TrendOutcome = UiSchema.TaggedEnum({
  Failed: {},
  Forbidden: {},
  Loaded: { series: AnalyticsTimeSeries },
});
export type TrendOutcome = typeof TrendOutcome.Type;

export const LoadedTrend = Schema.Struct({ outcome: TrendOutcome, request: TrendRequest });

const isSameRequest = Schema.toEquivalence(TrendRequest);

/** What came back for this request, or `null` while it loads. */
export const trendOutcomeFor = (
  trend: typeof LoadedTrend.Type | null,
  request: TrendRequest | null,
): TrendOutcome | null =>
  trend !== null && request !== null && isSameRequest(trend.request, request)
    ? trend.outcome
    : null;

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const dayLabelOf = (day: string): string =>
  `${MONTHS[Number(day.slice(5, 7)) - 1] ?? "Jan"} ${day.slice(8, 10)}`;

const daysBetween = (first: CalendarDay, last: CalendarDay): readonly CalendarDay[] =>
  Array.unfold(Option.some(first), (maybeDay) =>
    Option.flatMap(maybeDay, (day) => {
      if (day > last) {
        return Option.none();
      }
      const next = shiftCalendarDay(day, 1);

      return Option.some([day, next === day ? Option.none() : Option.some(next)] as const);
    }),
  );

/** Every day from the first with numbers to the last. One without numbers stays, as a gap. */
const drawDays = (
  dates: readonly string[],
  { from, to }: { readonly from: CalendarDay; readonly to: CalendarDay },
): readonly CalendarDay[] => {
  const known = [...dates].toSorted();
  const first = known[0];
  const last = known.at(-1);

  return first === undefined || last === undefined
    ? []
    : daysBetween(from, to).filter((day) => day >= first && day <= last);
};

/** What a chart can draw, and how many days had anything stored at all. */
interface TrendChart {
  readonly points: readonly PealAreaChartPoint[];
  readonly syncedDays: number;
}

const hasValue = ({ primary, secondary }: PealAreaChartPoint): boolean =>
  primary !== null || (secondary !== null && secondary !== undefined);

/** Why there is no line to draw, or `null` when there is one. */
export const trendGapNote = ({ points, syncedDays }: TrendChart): string | null => {
  if (syncedDays < 2) {
    return "Daily trend appears after 2 days of synced snapshots.";
  }

  return points.some(hasValue) ? null : "No daily numbers for this metric in this period.";
};

interface TrendPeriod {
  readonly from: CalendarDay;
  readonly to: CalendarDay;
}

const toChart = (
  dates: readonly string[],
  period: TrendPeriod,
  valuesOn: (day: CalendarDay) => Pick<PealAreaChartPoint, "primary" | "secondary">,
): TrendChart => ({
  points: drawDays(dates, period).map((day) => ({ label: dayLabelOf(day), ...valuesOn(day) })),
  syncedDays: new Set(dates).size,
});

export type OrganicTrendMetric = "engagements" | "impressions" | "views";
export type OrganicOriginFilter = "all" | OrganicDailyPoint["origin"];

/** What posts gained each day: Peal's next to the others, or only the ones the page is showing. */
export const organicTrendChart = (
  { points }: Pick<OrganicTimeSeries, "points">,
  {
    metric,
    originFilter,
    ...period
  }: TrendPeriod & {
    readonly metric: OrganicTrendMetric;
    readonly originFilter: OrganicOriginFilter;
  },
): TrendChart => {
  const shown = points.filter(({ origin }) => originFilter === "all" || origin === originFilter);
  const valueOf = (day: string, origin: OrganicDailyPoint["origin"]): number | null =>
    shown.find((point) => point.date === day && point.origin === origin)?.[metric] ?? null;

  return toChart(
    shown.map(({ date }) => date),
    period,
    (day) =>
      originFilter === "all"
        ? { primary: valueOf(day, "peal"), secondary: valueOf(day, "native") }
        : { primary: valueOf(day, originFilter) },
  );
};

export type PaidTrendMetric = "clicks" | "conversions" | "spend";

interface PaidTrendChart extends TrendChart {
  readonly currencies: readonly string[];
  /** The networks of the first line and of the second, which adds up all the others. */
  readonly networks: readonly [readonly AdNetwork[], readonly AdNetwork[]];
}

const paidValueOf = (point: PaidDailyPoint, metric: PaidTrendMetric): number =>
  metric === "spend" ? point.spendMinorUnits : point[metric];

/** Where Meta goes when it is there, so its line keeps its place from one metric to the next. */
const NETWORK_ORDER: readonly AdNetwork[] = ["meta", "google", "tiktok", "x"];

/**
 * What ads did each day. Spend in two currencies has no sum, so spend is drawn only for a workspace
 * with one. Clicks and conversions add up whatever the currency.
 */
export const paidTrendChart = (
  { spendByCurrency }: PaidTimeSeries,
  { metric, ...period }: TrendPeriod & { readonly metric: PaidTrendMetric },
): PaidTrendChart => {
  const currencies = spendByCurrency.map(({ currency }) => currency);
  const points =
    metric === "spend" && currencies.length > 1
      ? []
      : spendByCurrency.flatMap((series) => series.points);
  const used = NETWORK_ORDER.filter((network) => points.some((point) => point.network === network));
  const networks = [used.slice(0, 1), used.slice(1)] as const;
  const valueOn = (day: string, of: readonly AdNetwork[]): number | null =>
    sumKnown(
      points
        .filter((point) => point.date === day && of.includes(point.network))
        .map((point) => paidValueOf(point, metric)),
    );

  return {
    ...toChart(
      points.map(({ date }) => date),
      period,
      (day) => ({
        primary: valueOn(day, networks[0]),
        ...(Array.isReadonlyArrayNonEmpty(networks[1])
          ? { secondary: valueOn(day, networks[1]) }
          : {}),
      }),
    ),
    currencies,
    networks,
  };
};
