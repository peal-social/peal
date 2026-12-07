import { DateTime, Option } from "effect";
import type {
  PostRow,
  SocialAccountDayRow,
  SocialAccountHistory,
  Totals,
} from "peal-domain-analytics/Snapshots";
import type { Compared } from "peal-domain-analytics/Workspace/Comparison.query";
import type { EngagementDay } from "peal-domain-analytics/Workspace/Engagement.query";
import type {
  AnalyticsDashboard,
  CalendarDay,
  ChannelDashboard,
  ChannelSeries,
  DashboardDay,
  DashboardTotals,
  FollowerChange,
  Platform,
  PlatformDashboard,
  PostMetrics,
  TopPost,
} from "./shapes.ts";

// The analytics page's dashboard put together from the analytics model's
// answers: `Comparison` (the range's totals beside the range before's, by
// account), `Days` (each account's followers, views and reach by UTC day,
// for both ranges), `Posts` (the range's posts with their latest
// counts, which rank the top posts) and `Engagement` (what those posts
// gained on each day). Days are UTC days, as the model counts them.

/** How many posts a dashboard ranks at most. */
export const maxTopPosts = 25;

const sumGiven = (a: number | null, b: number | null): number | null => {
  if (a === null) {
    return b;
  }

  return b === null ? a : a + b;
};

/** A count added up over rows, null where none gives it. */
const sumOver = <Row>(rows: readonly Row[], count: (row: Row) => number | null): number | null => {
  let sum: number | null = null;

  for (const row of rows) {
    sum = sumGiven(sum, count(row));
  }

  return sum;
};

/** A count added up over rows, zero where none gives it. */
const totalOver = <Row>(rows: readonly Row[], count: (row: Row) => number): number =>
  sumOver(rows, count) ?? 0;

/** The model's totals in the dashboard's words. */
export const totalsOf = (totals: Totals): DashboardTotals => ({
  clicks: totals.clicks,
  engagement: totals.likes + totals.comments + totals.shares + (totals.quotes ?? 0),
  impressions: totals.impressions,
  likes: totals.likes,
  posts: totals.posts,
  quotes: totals.quotes,
  reach: totals.reach,
  replies: totals.comments,
  reposts: totals.shares,
  saves: totals.saves,
});

/** Totals of no post. */
export const noTotals: DashboardTotals = {
  clicks: null,
  engagement: 0,
  impressions: null,
  likes: 0,
  posts: 0,
  quotes: null,
  reach: null,
  replies: 0,
  reposts: 0,
  saves: null,
};

const addTotals = (a: DashboardTotals, b: DashboardTotals): DashboardTotals => ({
  clicks: sumGiven(a.clicks, b.clicks),
  engagement: a.engagement + b.engagement,
  impressions: sumGiven(a.impressions, b.impressions),
  likes: a.likes + b.likes,
  posts: a.posts + b.posts,
  quotes: sumGiven(a.quotes, b.quotes),
  reach: sumGiven(a.reach, b.reach),
  replies: a.replies + b.replies,
  reposts: a.reposts + b.reposts,
  saves: sumGiven(a.saves, b.saves),
});

/** Totals added up. */
const addAll = (all: readonly DashboardTotals[]): DashboardTotals => {
  let sum = noTotals;

  for (const totals of all) {
    sum = addTotals(sum, totals);
  }

  return sum;
};

/** A post's latest counts in the dashboard's words. */
export const metricsOf = (metrics: NonNullable<PostRow["latest"]>): PostMetrics => ({
  clicks: metrics.clicks,
  impressions: metrics.impressions,
  likes: metrics.likes,
  quotes: metrics.quotes,
  reach: metrics.reach,
  replies: metrics.comments,
  reposts: metrics.shares,
  saves: metrics.saves,
});

const engagementOf = (metrics: PostMetrics): number =>
  metrics.likes + metrics.reposts + metrics.replies + (metrics.quotes ?? 0);

/** Every UTC day from `from` to `to`, both included. */
export const daysOf = (from: CalendarDay, to: CalendarDay): readonly CalendarDay[] => {
  const start = DateTime.make(`${from}T00:00:00Z`);
  const end = DateTime.make(`${to}T00:00:00Z`);

  if (Option.isNone(start) || Option.isNone(end)) {
    return [];
  }

  const days: CalendarDay[] = [];
  const endMillis = DateTime.toEpochMillis(end.value);

  for (
    let cursor = start.value;
    DateTime.toEpochMillis(cursor) <= endMillis && days.length <= 400;
    cursor = DateTime.add(cursor, { days: 1 })
  ) {
    days.push(DateTime.formatIsoDateUtc(cursor));
  }

  return days;
};

/**
 * Followers over the days given, one account's or several: the last
 * reading of each account, added up, and how far each moved from its
 * first reading of the range. Null where none was read.
 */
export const followerChangeOf = (
  rows: readonly Pick<SocialAccountDayRow, "day" | "followers" | "socialAccountId">[],
): FollowerChange => {
  const byAccount = new Map<string, number[]>();

  for (const row of rows.toSorted((a, b) => a.day.localeCompare(b.day))) {
    if (row.followers !== null) {
      byAccount.set(row.socialAccountId, [
        ...(byAccount.get(row.socialAccountId) ?? []),
        row.followers,
      ]);
    }
  }

  let current: number | null = null;
  let gained: number | null = null;

  for (const readings of byAccount.values()) {
    const first = readings[0] ?? 0;
    const last = readings.at(-1) ?? first;

    current = (current ?? 0) + last;
    gained = (gained ?? 0) + (last - first);
  }

  return { current, gained };
};

const dayOfPost = (row: PostRow): CalendarDay => DateTime.formatIsoDateUtc(row.publishedAt);

/**
 * Each day of the range: the followers, views and reach of the accounts
 * that day, added up, and what the range's posts gained that day
 * (`gains`, the model's `Engagement`); without it, what the posts
 * published that day got since.
 */
export const dashboardDaysOf = (
  range: { readonly from: CalendarDay; readonly to: CalendarDay },
  rows: readonly Pick<SocialAccountDayRow, "day" | "followers" | "reach" | "views">[],
  posts: readonly PostRow[],
  gains?: readonly EngagementDay[],
): readonly DashboardDay[] =>
  daysOf(range.from, range.to).map((date) => {
    const ofDay = rows.filter(({ day }) => day === date);

    const published = posts.filter((post) => post.latest !== null && dayOfPost(post) === date);

    const gained = gains?.find(({ day }) => day === date);

    const engaged =
      gains === undefined
        ? {
            likes: totalOver(published, (post) => post.latest?.likes ?? 0),
            quotes: totalOver(published, (post) => post.latest?.quotes ?? 0),
            replies: totalOver(published, (post) => post.latest?.comments ?? 0),
            reposts: totalOver(published, (post) => post.latest?.shares ?? 0),
          }
        : {
            likes: gained?.likes ?? 0,
            quotes: gained?.quotes ?? 0,
            replies: gained?.comments ?? 0,
            reposts: gained?.shares ?? 0,
          };

    return {
      date,
      followers: sumOver(ofDay, (row) => row.followers),
      ...engaged,
      reach: sumOver(ofDay, (row) => row.reach),
      views: sumOver(ofDay, (row) => row.views),
    };
  });

/** The range's posts people did the most with, the most first. */
export const topPostsOf = (posts: readonly PostRow[]): readonly TopPost[] =>
  posts
    .flatMap((post): TopPost[] => {
      if (post.latest === null) {
        return [];
      }

      const metrics = metricsOf(post.latest);

      return [
        {
          channelId: post.socialAccountId,
          engagement: engagementOf(metrics),
          metrics,
          permalink: post.permalink,
          postId: post.postId,
          publishedAt: post.publishedAt,
          targetId: post.targetId,
        },
      ];
    })
    .toSorted((a, b) => b.engagement - a.engagement)
    .slice(0, maxTopPosts);

/** What the dashboard is put together from. */
export interface DashboardSources {
  readonly compared: Compared;
  /** Each account's days over the range. */
  readonly days: readonly SocialAccountDayRow[];
  /** What the range's posts gained each day; without it, each day shows what the posts published that day got. */
  readonly engagement?: readonly EngagementDay[];
  readonly from: CalendarDay;
  /** The range's posts, every page of them. */
  readonly posts: readonly PostRow[];
  /** Each account's days over the range before. */
  readonly previousDays: readonly SocialAccountDayRow[];
  readonly to: CalendarDay;
}

/** The workspace's dashboard over the range. */
export const dashboardOf = ({
  compared,
  days,
  engagement,
  from,
  posts,
  previousDays,
  to,
}: DashboardSources): AnalyticsDashboard => {
  const { current, previous, previousKept } = compared;

  const channels: readonly ChannelDashboard[] = current.socialAccounts.map((line) => {
    const before = previous.socialAccounts.find(
      ({ socialAccountId }) => socialAccountId === line.socialAccountId,
    );

    const own = (row: SocialAccountDayRow) => row.socialAccountId === line.socialAccountId;

    return {
      channelId: line.socialAccountId,
      followers: followerChangeOf(days.filter(own)),
      platform: line.platform,
      previousFollowers: followerChangeOf(previousDays.filter(own)),
      previousKept,
      previousTotals: before === undefined ? noTotals : totalsOf(before.totals),
      totals: totalsOf(line.totals),
    };
  });

  const platforms = [...new Set(channels.flatMap(({ platform }) => platform ?? []))].map(
    (platform: Platform): PlatformDashboard => {
      const ofPlatform = channels.filter((each) => each.platform === platform);
      const ids = new Set(ofPlatform.map(({ channelId }) => channelId));
      const own = (row: SocialAccountDayRow) => ids.has(row.socialAccountId);

      return {
        followers: followerChangeOf(days.filter(own)),
        platform,
        previousFollowers: followerChangeOf(previousDays.filter(own)),
        previousKept,
        previousTotals: addAll(ofPlatform.map(({ previousTotals }) => previousTotals)),
        totals: addAll(ofPlatform.map(({ totals }) => totals)),
      };
    },
  );

  return {
    channels,
    days: dashboardDaysOf({ from, to }, days, posts, engagement),
    followers: followerChangeOf(days),
    from,
    platforms,
    previous: compared.previousRange,
    previousFollowers: followerChangeOf(previousDays),
    previousKept,
    previousTotals: totalsOf(previous.totals),
    timeZone: "UTC",
    to,
    topPosts: topPostsOf(posts),
    totals: totalsOf(current.totals),
  };
};

/**
 * One account's numbers day by day over the range: its days from its
 * history, what its posts published each day got, and its totals.
 */
export const channelSeriesOf = (
  history: SocialAccountHistory,
  range: { readonly from: CalendarDay; readonly to: CalendarDay },
  posts: readonly PostRow[],
): ChannelSeries => {
  const own = posts.filter(({ socialAccountId }) => socialAccountId === history.socialAccountId);

  const engagement = dashboardDaysOf(range, [], own);

  const totals = addAll(
    own.map((post): DashboardTotals => {
      if (post.latest === null) {
        return { ...noTotals, posts: 1 };
      }

      const metrics = metricsOf(post.latest);

      return {
        clicks: metrics.clicks,
        engagement: engagementOf(metrics),
        impressions: metrics.impressions,
        likes: metrics.likes,
        posts: 1,
        quotes: metrics.quotes,
        reach: metrics.reach,
        replies: metrics.replies,
        reposts: metrics.reposts,
        saves: metrics.saves,
      };
    }),
  );

  return {
    channelId: history.socialAccountId,
    days: engagement.map((day) => {
      const read = history.days.find((row) => row.day === day.date);

      return {
        ...day,
        followers: read?.followers ?? null,
        following: read?.following ?? null,
        posts: read?.posts ?? null,
        reach: read?.reach ?? null,
        views: read?.views ?? null,
      };
    }),
    followers: followerChangeOf(
      history.days.map((row) => ({
        day: row.day,
        followers: row.followers,
        socialAccountId: history.socialAccountId,
      })),
    ),
    from: range.from,
    platform: history.platform,
    timeZone: "UTC",
    to: range.to,
    totals,
  };
};
