import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import {
  type AnalyticsAccountFollowerStats,
  type AnalyticsAccountSummary,
  type AnalyticsDailyMetric,
  type AnalyticsDashboard,
  type AnalyticsFollowerPoint,
  type AnalyticsFollowerStats,
  type AnalyticsGranularity,
  type AnalyticsPost,
  type AnalyticsPostMetrics,
  type AnalyticsPostSort,
  type AnalyticsPostSource,
  type AnalyticsPostTimeline,
  type AnalyticsSortOrder,
  type AnalyticsTotals,
  defaultAnalyticsRangeDays,
  maxAnalyticsRangeDays,
} from "peal-contract/AnalyticsGroup";
import { engagementOf, engagementRateOf, type PostMetrics } from "peal-domain-analytics/Metrics";
import type { Platform } from "peal-domain-analytics/Platform";
import { checkRange, type Range } from "peal-domain-analytics/Range";
import {
  type PostHistory,
  type PostRow,
  type SocialAccountDayRow,
  type SocialAccountHistory,
  type Totals,
  totalsOf,
} from "peal-domain-analytics/Snapshots";
import type { Compared } from "peal-domain-analytics/Workspace/Comparison.query";
import { CalendarDay, calendarDayOf, instantOf } from "peal-domain-shared/CalendarDay";

const dayMillis = 24 * 60 * 60_000;

/** Shifts a UTC calendar day by `by` days. */
export const shiftDay = (day: CalendarDay, by: number): CalendarDay =>
  CalendarDay.make(
    DateTime.formatIsoDateUtc(
      DateTime.makeUnsafe(DateTime.toEpochMillis(instantOf(day)) + by * dayMillis),
    ),
  );

/** Every UTC calendar day from `from` to `to`, both included. */
export const calendarDaysOf = (range: Range): ReadonlyArray<CalendarDay> => {
  const result: Array<CalendarDay> = [];
  for (let current = range.from; current <= range.to; current = shiftDay(current, 1)) {
    result.push(current);
  }
  return result;
};

export interface ResolvedRange {
  readonly range: Range;
  readonly invalid: ReturnType<typeof checkRange>;
}

/**
 * Resolves optional `from` / `to` query parameters against `now`:
 * - neither given: the `defaultAnalyticsRangeDays` ending today (UTC)
 * - only `from`: `from` to today (UTC)
 * - only `to`: `defaultAnalyticsRangeDays` ending `to`
 */
export const resolveRange = (
  now: DateTime.Utc,
  from: CalendarDay | undefined,
  to: CalendarDay | undefined,
): ResolvedRange => {
  const today = calendarDayOf(now);
  const resolvedTo = to ?? today;
  const resolvedFrom = from ?? shiftDay(resolvedTo, -(defaultAnalyticsRangeDays - 1));
  const range: Range = { from: resolvedFrom, to: resolvedTo };
  return { range, invalid: checkRange(range) };
};

const sumGiven = (values: ReadonlyArray<number | null>): number | null =>
  values.some((value) => value !== null)
    ? values.reduce<number>((sum, value) => sum + (value ?? 0), 0)
    : null;

/** Converts domain `PostMetrics` to public contract `AnalyticsPostMetrics` with derived fields. */
export const toPublicMetrics = (metrics: PostMetrics): AnalyticsPostMetrics => ({
  likes: metrics.likes,
  comments: metrics.comments,
  shares: metrics.shares,
  quotes: metrics.quotes,
  impressions: metrics.impressions,
  clicks: metrics.clicks,
  reach: metrics.reach,
  saves: metrics.saves,
  views: metrics.views,
  engagement: engagementOf(metrics),
  engagementRate: engagementRateOf(metrics),
});

/** Converts domain `Totals` to public contract `AnalyticsTotals` with derived engagement & rate. */
export const toPublicTotals = (totals: Totals): AnalyticsTotals => ({
  posts: totals.posts,
  likes: totals.likes,
  comments: totals.comments,
  shares: totals.shares,
  quotes: totals.quotes,
  impressions: totals.impressions,
  clicks: totals.clicks,
  reach: totals.reach,
  saves: totals.saves,
  views: totals.views,
  engagement: engagementOf(totals),
  engagementRate: engagementRateOf(totals),
});

/** Converts a domain `PostRow` to public contract `AnalyticsPost`. */
export const toPublicPost = (
  row: PostRow,
  source: AnalyticsPostSource = row.source,
): AnalyticsPost => ({
  targetId: row.targetId,
  postId: row.postId,
  socialAccountId: row.socialAccountId,
  platform: row.platform,
  platformPostId: row.platformPostId,
  permalink: row.permalink,
  source,
  publishedAt: row.publishedAt,
  untracked: row.untracked,
  refreshedAt: row.refreshedAt,
  metrics: row.latest === null ? null : toPublicMetrics(row.latest),
});

/** Converts a domain `PostHistory` to public contract `AnalyticsPostTimeline`. */
export const toPublicTimeline = (
  history: PostHistory,
  source: AnalyticsPostSource = history.source,
): AnalyticsPostTimeline => ({
  targetId: history.targetId,
  postId: history.postId,
  socialAccountId: history.socialAccountId,
  platform: history.platform,
  platformPostId: history.platformPostId,
  permalink: history.permalink,
  source,
  publishedAt: history.publishedAt,
  untracked: history.untracked,
  refreshedAt: history.refreshedAt,
  latest: history.latest === null ? null : toPublicMetrics(history.latest),
  snapshots: history.snapshots.map((snapshot) => ({
    at: snapshot.at,
    metrics: toPublicMetrics(snapshot.metrics),
  })),
});

const PostsCursorPayload = Schema.Struct({
  sort: Schema.Literals([
    "publishedAt",
    "likes",
    "comments",
    "shares",
    "impressions",
    "reach",
    "views",
    "engagementRate",
  ]),
  order: Schema.Literals(["asc", "desc"]),
  v: Schema.NullOr(Schema.Finite),
  t: Schema.String,
});
type PostsCursorPayload = typeof PostsCursorPayload.Type;

const decodeCursorPayload = Schema.decodeUnknownOption(Schema.fromJsonString(PostsCursorPayload));

const encodePostsCursor = (payload: PostsCursorPayload): string =>
  Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");

/** Decodes and validates a cursor against the requested sort and order. */
export const decodePostsCursor = (
  raw: string,
  sort: AnalyticsPostSort,
  order: AnalyticsSortOrder,
): PostsCursorPayload | undefined => {
  try {
    const decoded = decodeCursorPayload(Buffer.from(raw, "base64url").toString("utf8"));
    if (decoded._tag === "None") return undefined;
    if (decoded.value.sort !== sort || decoded.value.order !== order) return undefined;
    return decoded.value;
  } catch {
    return undefined;
  }
};

const sortKeyOf = (post: AnalyticsPost, sort: AnalyticsPostSort): number | null => {
  if (sort === "publishedAt") return DateTime.toEpochMillis(post.publishedAt);
  if (post.metrics === null) return null;
  return post.metrics[sort];
};

const compareIds = (a: string, b: string): number => {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
};

/**
 * Compares two posts under `(sort, order)` with deterministic tie-breaking on
 * `targetId`. Null metric values ALWAYS sort last regardless of `order`,
 * preserving null-vs-zero semantics.
 */
const compareSortKey = (
  aVal: number | null,
  aTargetId: string,
  bVal: number | null,
  bTargetId: string,
  order: AnalyticsSortOrder,
): number => {
  if (aVal === null && bVal === null) {
    return compareIds(aTargetId, bTargetId);
  }
  if (aVal === null) return 1;
  if (bVal === null) return -1;
  if (aVal !== bVal) return order === "asc" ? aVal - bVal : bVal - aVal;
  return compareIds(aTargetId, bTargetId);
};

export interface PaginatedPosts {
  readonly items: ReadonlyArray<AnalyticsPost>;
  readonly nextCursor: string | null;
}

/** Filters, sorts, and keyset-paginates analytics posts. */
export const paginatePosts = (
  posts: ReadonlyArray<AnalyticsPost>,
  options: {
    readonly sort: AnalyticsPostSort;
    readonly order: AnalyticsSortOrder;
    readonly cursor: PostsCursorPayload | undefined;
    readonly limit: number;
  },
): PaginatedPosts => {
  const { sort, order, cursor, limit } = options;
  const sorted = [...posts].sort((a, b) =>
    compareSortKey(sortKeyOf(a, sort), a.targetId, sortKeyOf(b, sort), b.targetId, order),
  );
  const after =
    cursor === undefined
      ? sorted
      : sorted.filter(
          (post) =>
            compareSortKey(sortKeyOf(post, sort), post.targetId, cursor.v, cursor.t, order) > 0,
        );
  const page = after.slice(0, limit);
  const last = page.at(-1);
  return {
    items: page,
    nextCursor:
      after.length > limit && last !== undefined
        ? encodePostsCursor({ sort, order, v: sortKeyOf(last, sort), t: last.targetId })
        : null,
  };
};

/**
 * Aggregates post metrics and account day snapshots into one row per UTC day
 * across `[range.from, range.to]`.
 */
export const buildDailyMetrics = (
  range: Range,
  posts: ReadonlyArray<PostRow>,
  accountDays: ReadonlyArray<SocialAccountDayRow>,
): ReadonlyArray<AnalyticsDailyMetric> => {
  const postsByDay = new Map<string, Array<PostMetrics>>();
  for (const post of posts) {
    if (post.latest === null) continue;
    const day = calendarDayOf(post.publishedAt);
    const list = postsByDay.get(day) ?? [];
    list.push(post.latest);
    postsByDay.set(day, list);
  }
  const daysByDate = new Map<string, Array<SocialAccountDayRow>>();
  for (const row of accountDays) {
    const list = daysByDate.get(row.day) ?? [];
    list.push(row);
    daysByDate.set(row.day, list);
  }
  return calendarDaysOf(range).map((date) => {
    const postTotals = toPublicTotals(totalsOf(postsByDay.get(date) ?? []));
    const rows = daysByDate.get(date) ?? [];
    return {
      date,
      posts: postTotals.posts,
      likes: postTotals.likes,
      comments: postTotals.comments,
      shares: postTotals.shares,
      quotes: postTotals.quotes,
      impressions: postTotals.impressions,
      clicks: postTotals.clicks,
      reach: postTotals.reach,
      saves: postTotals.saves,
      views: postTotals.views,
      engagement: postTotals.engagement,
      engagementRate: postTotals.engagementRate,
      followers: sumGiven(rows.map((row) => row.followers)),
      accountViews: sumGiven(rows.map((row) => row.views)),
      accountReach: sumGiven(rows.map((row) => row.reach)),
    };
  });
};

/**
 * Builds the dashboard rollup from `Comparison`, filtered `Days`, and filtered `Posts`.
 * When `socialAccountId` or `platform` is specified, totals and accounts are
 * scoped consistently to the matched accounts.
 */
export const buildDashboard = (options: {
  readonly range: Range;
  readonly compared: Compared;
  readonly days: ReadonlyArray<SocialAccountDayRow>;
  readonly posts: ReadonlyArray<PostRow>;
  readonly socialAccountId?: string;
  readonly platform?: Platform;
  readonly topPostsLimit: number;
  readonly recentPostsLimit: number;
}): AnalyticsDashboard => {
  const matchesAccount = (line: {
    readonly socialAccountId: string;
    readonly platform: Platform;
  }) =>
    (options.socialAccountId === undefined || line.socialAccountId === options.socialAccountId) &&
    (options.platform === undefined || line.platform === options.platform);

  const currentAccounts = options.compared.current.socialAccounts.filter(matchesAccount);
  const previousById = new Map(
    options.compared.previous.socialAccounts.map((line) => [line.socialAccountId, line]),
  );

  const socialAccounts: ReadonlyArray<AnalyticsAccountSummary> = currentAccounts.map((line) => {
    const prev = previousById.get(line.socialAccountId);
    return {
      socialAccountId: line.socialAccountId,
      platform: line.platform,
      followers: line.followers,
      totals: toPublicTotals(line.totals),
      previousTotals: toPublicTotals(prev === undefined ? totalsOf([]) : prev.totals),
    };
  });

  const sumTotals = (all: ReadonlyArray<Totals>): Totals => ({
    posts: all.reduce((sum, t) => sum + t.posts, 0),
    likes: all.reduce((sum, t) => sum + t.likes, 0),
    comments: all.reduce((sum, t) => sum + t.comments, 0),
    shares: all.reduce((sum, t) => sum + t.shares, 0),
    quotes: sumGiven(all.map((t) => t.quotes)),
    impressions: sumGiven(all.map((t) => t.impressions)),
    clicks: sumGiven(all.map((t) => t.clicks)),
    reach: sumGiven(all.map((t) => t.reach)),
    saves: sumGiven(all.map((t) => t.saves)),
    views: sumGiven(all.map((t) => t.views)),
  });

  const filtered = options.socialAccountId !== undefined || options.platform !== undefined;
  const totals = toPublicTotals(
    filtered
      ? sumTotals(currentAccounts.map((line) => line.totals))
      : options.compared.current.totals,
  );
  const previousTotals = toPublicTotals(
    filtered
      ? sumTotals(
          currentAccounts.map(
            (line) => previousById.get(line.socialAccountId)?.totals ?? totalsOf([]),
          ),
        )
      : options.compared.previous.totals,
  );

  const scopedDays = options.days.filter(matchesAccount);
  const scopedPosts = options.posts.filter(matchesAccount);
  const publicPosts = scopedPosts.map((row) => toPublicPost(row));

  const topPosts = publicPosts
    .filter((post) => post.metrics !== null)
    .toSorted((a, b) => {
      const diff = (b.metrics?.engagement ?? 0) - (a.metrics?.engagement ?? 0);
      return diff !== 0
        ? diff
        : DateTime.toEpochMillis(b.publishedAt) - DateTime.toEpochMillis(a.publishedAt) ||
            compareIds(a.targetId, b.targetId);
    })
    .slice(0, options.topPostsLimit);

  const recentPosts = publicPosts
    .toSorted(
      (a, b) =>
        DateTime.toEpochMillis(b.publishedAt) - DateTime.toEpochMillis(a.publishedAt) ||
        compareIds(a.targetId, b.targetId),
    )
    .slice(0, options.recentPostsLimit);

  return {
    period: options.range,
    previousPeriod: options.compared.previousRange,
    previousKept: options.compared.previousKept,
    totals,
    previousTotals,
    socialAccounts,
    daily: buildDailyMetrics(options.range, scopedPosts, scopedDays),
    topPosts,
    recentPosts,
  };
};

/** Maps a UTC calendar day to its bucket start day for `daily`, `weekly` (ISO Monday), or `monthly` (1st of month). */
export const bucketStartOf = (day: CalendarDay, granularity: AnalyticsGranularity): CalendarDay => {
  if (granularity === "daily") return day;
  if (granularity === "monthly") return CalendarDay.make(`${day.slice(0, 7)}-01`);
  // ISO week starting Monday (UTC).
  const utc = instantOf(day);
  const weekDay = DateTime.toParts(utc).weekDay; // 0 = Sunday .. 6 = Saturday
  const daysSinceMonday = (weekDay + 6) % 7;
  return shiftDay(day, -daysSinceMonday);
};

const roundPercent = (value: number): number => Math.round(value * 10_000) / 10_000;

const bucketAccountDays = (
  days: SocialAccountHistory["days"],
  granularity: AnalyticsGranularity,
): ReadonlyArray<AnalyticsFollowerPoint> => {
  const buckets = new Map<
    CalendarDay,
    {
      followers: number | null;
      following: number | null;
      posts: number | null;
      views: Array<number | null>;
      reach: Array<number | null>;
    }
  >();
  const sorted = [...days].sort((a, b) => a.day.localeCompare(b.day));
  for (const row of sorted) {
    const key = bucketStartOf(row.day, granularity);
    const bucket = buckets.get(key) ?? {
      followers: null,
      following: null,
      posts: null,
      views: [],
      reach: [],
    };
    // End-of-bucket snapshot for point-in-time counters; sum for daily flow metrics (views, reach).
    if (row.followers !== null) bucket.followers = row.followers;
    if (row.following !== null) bucket.following = row.following;
    if (row.posts !== null) bucket.posts = row.posts;
    bucket.views.push(row.views);
    bucket.reach.push(row.reach);
    buckets.set(key, bucket);
  }
  const ordered = [...buckets.entries()].sort(([a], [b]) => a.localeCompare(b));
  let previousFollowers: number | null = null;
  return ordered.map(([date, bucket]): AnalyticsFollowerPoint => {
    const change =
      bucket.followers !== null && previousFollowers !== null
        ? bucket.followers - previousFollowers
        : null;
    if (bucket.followers !== null) previousFollowers = bucket.followers;
    return {
      date,
      followers: bucket.followers,
      following: bucket.following,
      posts: bucket.posts,
      views: sumGiven(bucket.views),
      reach: sumGiven(bucket.reach),
      change,
    };
  });
};

/** Computes per-account follower stats (current count, absolute growth, growth %, bucketed points). */
export const accountFollowerStatsOf = (
  history: SocialAccountHistory,
  granularity: AnalyticsGranularity,
): AnalyticsAccountFollowerStats => {
  const points = bucketAccountDays(history.days, granularity);
  const followerReadings = [...history.days]
    .sort((a, b) => a.day.localeCompare(b.day))
    .flatMap((row) => (row.followers === null ? [] : [row.followers]));
  const startFollowers = followerReadings.length >= 2 ? (followerReadings[0] ?? null) : null;
  const endFollowers = followerReadings.length >= 2 ? (followerReadings.at(-1) ?? null) : null;
  const growth =
    startFollowers !== null && endFollowers !== null ? endFollowers - startFollowers : null;
  const growthPercent =
    growth !== null && startFollowers !== null && startFollowers > 0
      ? roundPercent((growth / startFollowers) * 100)
      : null;
  return {
    socialAccountId: history.socialAccountId,
    platform: history.platform,
    refreshedAt: history.refreshedAt,
    currentFollowers: history.counters?.followers ?? followerReadings.at(-1) ?? null,
    following: history.counters?.following ?? null,
    posts: history.counters?.posts ?? null,
    growth,
    growthPercent,
    points,
  };
};

/** Combines one or more accounts' follower histories into the public `AnalyticsFollowerStats` response. */
export const buildFollowerStats = (
  range: Range,
  granularity: AnalyticsGranularity,
  histories: ReadonlyArray<SocialAccountHistory>,
): AnalyticsFollowerStats => {
  const accounts = histories.map((history) => accountFollowerStatsOf(history, granularity));

  // Aggregate bucket points across accounts.
  const dates = [
    ...new Set(accounts.flatMap((account) => account.points.map((point) => point.date))),
  ].sort((a, b) => a.localeCompare(b));
  const byAccountAndDate = new Map(
    accounts.map((account) => [
      account.socialAccountId,
      new Map(account.points.map((point) => [point.date, point])),
    ]),
  );

  let previousTotal: number | null = null;
  const points: ReadonlyArray<AnalyticsFollowerPoint> = dates.map((date) => {
    const atDate = accounts.flatMap((account) => {
      const found = byAccountAndDate.get(account.socialAccountId)?.get(date);
      return found === undefined ? [] : [found];
    });
    const followers = sumGiven(atDate.map((point) => point.followers));
    const change = followers !== null && previousTotal !== null ? followers - previousTotal : null;
    if (followers !== null) previousTotal = followers;
    return {
      date,
      followers,
      following: sumGiven(atDate.map((point) => point.following)),
      posts: sumGiven(atDate.map((point) => point.posts)),
      views: sumGiven(atDate.map((point) => point.views)),
      reach: sumGiven(atDate.map((point) => point.reach)),
      change,
    };
  });

  const currentFollowers = sumGiven(accounts.map((account) => account.currentFollowers));
  const growth = sumGiven(accounts.map((account) => account.growth));

  // Baseline for aggregate growthPercent: sum of starting followers of accounts that contributed to growth.
  const baseline = sumGiven(
    histories.map((history) => {
      const readings = [...history.days]
        .sort((a, b) => a.day.localeCompare(b.day))
        .flatMap((row) => (row.followers === null ? [] : [row.followers]));
      return readings.length >= 2 ? (readings[0] ?? null) : null;
    }),
  );
  const growthPercent =
    growth !== null && baseline !== null && baseline > 0
      ? roundPercent((growth / baseline) * 100)
      : null;

  return {
    period: range,
    granularity,
    currentFollowers,
    growth,
    growthPercent,
    points,
    accounts,
  };
};

export { maxAnalyticsRangeDays };
