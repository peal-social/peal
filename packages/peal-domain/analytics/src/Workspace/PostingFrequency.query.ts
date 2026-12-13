import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CalendarDay, calendarDayOf, instantOf } from "peal-domain-shared/CalendarDay";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { engagementOf, engagementRateOf, PostSource } from "../Metrics.ts";
import { readAnalytics } from "../Permissions.ts";
import { Platform } from "../Platform.ts";
import { PostLedger } from "../Post/PostLedger.projection.ts";
import { checkRange, InvalidRange, maxRangeDays, type Range } from "../Range.ts";
import { type Cursor, maxPage, type PostPage, type PostRow, Snapshots } from "../Snapshots.ts";

/** Minimum active weeks required to compute a Pearson correlation coefficient. */
export const minimumCorrelationWeeks = 3;

export const PostingFrequencyWeek = Schema.Struct({
  weekStart: CalendarDay,
  posts: Schema.Int,
  totalEngagement: Schema.Int,
  averageEngagement: Schema.NullOr(Schema.Finite),
  averageEngagementRate: Schema.NullOr(Schema.Finite),
  totalImpressions: Schema.NullOr(Schema.Int),
  totalViews: Schema.NullOr(Schema.Int),
});
export type PostingFrequencyWeek = typeof PostingFrequencyWeek.Type;

export const PostingFrequencyBucket = Schema.Struct({
  bucket: Schema.String,
  minPostsPerWeek: Schema.Int,
  maxPostsPerWeek: Schema.NullOr(Schema.Int),
  weeks: Schema.Int,
  averageEngagement: Schema.NullOr(Schema.Finite),
  averageEngagementRate: Schema.NullOr(Schema.Finite),
});
export type PostingFrequencyBucket = typeof PostingFrequencyBucket.Type;

export const PostingFrequencyReport = Schema.Struct({
  totalWeeks: Schema.Int,
  activeWeeks: Schema.Int,
  averagePostsPerWeek: Schema.Finite,
  correlation: Schema.NullOr(Schema.Finite),
  weeks: Schema.Array(PostingFrequencyWeek),
  buckets: Schema.Array(PostingFrequencyBucket),
});
export type PostingFrequencyReport = typeof PostingFrequencyReport.Type;

const dayMillis = 24 * 60 * 60_000;

const round4 = (value: number): number => Math.round(value * 10_000) / 10_000;

const avgOf = (values: ReadonlyArray<number>): number | null =>
  values.length === 0 ? null : round4(values.reduce((sum, each) => sum + each, 0) / values.length);

const sumGiven = (values: ReadonlyArray<number | null>): number | null =>
  values.some((each) => each !== null)
    ? values.reduce<number>((sum, each) => sum + (each ?? 0), 0)
    : null;

/** Monday UTC calendar day of the ISO week containing `day`. */
const isoWeekStart = (day: CalendarDay): CalendarDay => {
  const ms = DateTime.toEpochMillis(instantOf(day));
  const weekday = DateTime.getPartUtc(DateTime.makeUnsafe(ms), "weekDay"); // 0 = Sun, 1 = Mon, ...
  const offset = (weekday + 6) % 7;
  return CalendarDay.make(DateTime.formatIsoDateUtc(DateTime.makeUnsafe(ms - offset * dayMillis)));
};

/** Every ISO Monday covering `[range.from, range.to]`. */
const weeksInRange = (range: Range): ReadonlyArray<CalendarDay> => {
  const first = isoWeekStart(range.from);
  const last = isoWeekStart(range.to);
  const result: Array<CalendarDay> = [];
  for (
    let ms = DateTime.toEpochMillis(instantOf(first));
    ms <= DateTime.toEpochMillis(instantOf(last));
    ms += 7 * dayMillis
  ) {
    result.push(CalendarDay.make(DateTime.formatIsoDateUtc(DateTime.makeUnsafe(ms))));
  }
  return result;
};

/** Pearson correlation coefficient, or null when under `minimumCorrelationWeeks` or zero variance. */
const pearson = (xs: ReadonlyArray<number>, ys: ReadonlyArray<number>): number | null => {
  const n = xs.length;
  if (n < minimumCorrelationWeeks || n !== ys.length) return null;
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = (xs[i] ?? 0) - meanX;
    const dy = (ys[i] ?? 0) - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const denom = Math.sqrt(denX * denY);
  return denom === 0 ? null : round4(num / denom);
};

const frequencyTiers = [
  { bucket: "1-2/wk", minPostsPerWeek: 1, maxPostsPerWeek: 2 },
  { bucket: "3-5/wk", minPostsPerWeek: 3, maxPostsPerWeek: 5 },
  { bucket: "6-10/wk", minPostsPerWeek: 6, maxPostsPerWeek: 10 },
  { bucket: "11+/wk", minPostsPerWeek: 11, maxPostsPerWeek: null },
] as const;

/** Pure computation of weekly posting frequency vs engagement correlation. */
export const postingFrequencyOf = (
  range: Range,
  rows: ReadonlyArray<PostRow>,
): PostingFrequencyReport => {
  const byWeek = new Map<string, Array<PostRow>>();
  for (const week of weeksInRange(range)) {
    byWeek.set(week, []);
  }
  for (const row of rows) {
    const publishedDay = calendarDayOf(row.publishedAt);
    const week = isoWeekStart(publishedDay);
    const list = byWeek.get(week);
    if (list !== undefined) list.push(row);
  }

  const weeks: Array<PostingFrequencyWeek> = [...byWeek.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([weekStart, list]) => {
      const counted = list.flatMap((row) => (row.latest === null ? [] : [row.latest]));
      const engagements = counted.map(engagementOf);
      const rates = counted.flatMap((metrics) => {
        const rate = engagementRateOf(metrics);
        return rate === null ? [] : [rate];
      });
      return {
        weekStart: CalendarDay.make(weekStart),
        posts: list.length,
        totalEngagement: engagements.reduce((sum, each) => sum + each, 0),
        averageEngagement: avgOf(engagements),
        averageEngagementRate: avgOf(rates),
        totalImpressions: sumGiven(counted.map((m) => m.impressions)),
        totalViews: sumGiven(counted.map((m) => m.views)),
      };
    });

  const active = weeks.filter((week) => week.posts > 0);
  const countedActive = active.filter(
    (week): week is PostingFrequencyWeek & { readonly averageEngagement: number } =>
      week.averageEngagement !== null,
  );
  const correlation = pearson(
    countedActive.map((week) => week.posts),
    countedActive.map((week) => week.averageEngagement),
  );

  const totalPosts = weeks.reduce((sum, week) => sum + week.posts, 0);
  const averagePostsPerWeek = weeks.length === 0 ? 0 : round4(totalPosts / weeks.length);

  const buckets: Array<PostingFrequencyBucket> = frequencyTiers.map((tier) => {
    const matched = active.filter(
      (week) =>
        week.posts >= tier.minPostsPerWeek &&
        (tier.maxPostsPerWeek === null || week.posts <= tier.maxPostsPerWeek),
    );
    const engs = matched.flatMap((week) =>
      week.averageEngagement === null ? [] : [week.averageEngagement],
    );
    const rates = matched.flatMap((week) =>
      week.averageEngagementRate === null ? [] : [week.averageEngagementRate],
    );
    return {
      bucket: tier.bucket,
      minPostsPerWeek: tier.minPostsPerWeek,
      maxPostsPerWeek: tier.maxPostsPerWeek,
      weeks: matched.length,
      averageEngagement: avgOf(engs),
      averageEngagementRate: avgOf(rates),
    };
  });

  return {
    totalWeeks: weeks.length,
    activeWeeks: active.length,
    averagePostsPerWeek,
    correlation,
    weeks,
    buckets,
  };
};

/** Weekly posting frequency vs engagement correlation over a range of UTC days. */
export class PostingFrequency extends Domain.Query(
  "PostingFrequency",
  {
    input: {
      from: CalendarDay,
      to: CalendarDay,
      socialAccountId: SocialAccountId.pipe(Schema.NullOr, Schema.optional),
      platform: Platform.pipe(Schema.NullOr, Schema.optional),
      source: PostSource.pipe(Schema.NullOr, Schema.optional),
    },
    success: PostingFrequencyReport,
    waitsFor: [PostLedger],
    middleware: [Session],
    rejects: [MissingPermission, InvalidRange],
  },
  {
    description: `Posts-per-week vs engagement correlation over \`from\` to \`to\` (at most ${maxRangeDays} UTC days), grouped into ISO weeks and frequency tiers, with Pearson correlation coefficient (null under ${minimumCorrelationWeeks} active weeks or zero variance). Needs analytics:read.`,
  },
) {}

export const PostingFrequencyLive = PostingFrequency.toLayer(
  Effect.gen(function* () {
    const snapshots = yield* Snapshots;

    return Effect.fn(function* (input) {
      const actor = yield* memberWith(readAnalytics);
      const range = { from: input.from, to: input.to };
      const invalid = checkRange(range);
      if (invalid !== undefined) return yield* invalid;
      const rows: Array<PostRow> = [];
      let after: Cursor | null = null;
      do {
        const page: PostPage = yield* snapshots.published(
          actor.workspaceId,
          { socialAccountId: input.socialAccountId ?? null, range },
          { after, take: maxPage },
        );
        rows.push(...page.posts);
        after = page.cursor;
      } while (after !== null);

      const filtered = rows.filter(
        (row) =>
          (input.platform === undefined ||
            input.platform === null ||
            row.platform === input.platform) &&
          (input.source === undefined || input.source === null || row.source === input.source),
      );
      return postingFrequencyOf(range, filtered);
    });
  }),
);
