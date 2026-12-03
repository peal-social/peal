import type { DateTime } from "effect";
import type { Platform } from "peal-domain-analytics/Platform";

// What the analytics screens draw, whatever read it: the analytics model's
// answers (`#analytics/dashboard.ts` puts them together) in the words the
// screens were written with. Replies are the model's comments, reposts its
// shares.

export type { Platform } from "peal-domain-analytics/Platform";

/** A day, `YYYY-MM-DD`. */
export type CalendarDay = string;

/**
 * A post's counts on its platform. Quotes, impressions, clicks, reach and
 * saves are null where the platform does not tell them: unknown, never
 * zero.
 */
export interface PostMetrics {
  readonly clicks: number | null;
  readonly impressions: number | null;
  readonly likes: number;
  readonly quotes: number | null;
  readonly reach: number | null;
  readonly replies: number;
  readonly reposts: number;
  readonly saves: number | null;
}

/** A post's counts as read at one moment. */
export interface MetricsSnapshot {
  readonly collectedAt: DateTime.Utc;
  readonly metrics: PostMetrics;
}

/** The latest counts of a range's posts, added up. */
export interface DashboardTotals {
  readonly clicks: number | null;
  /** Likes, reposts, replies and quotes together. */
  readonly engagement: number;
  readonly impressions: number | null;
  readonly likes: number;
  /** How many posts went live, counting each channel a post went out on. */
  readonly posts: number;
  readonly quotes: number | null;
  readonly reach: number | null;
  readonly replies: number;
  readonly reposts: number;
  readonly saves: number | null;
}

/**
 * Followers over a range: how many at its end, and how many more than at
 * its start (fewer, when negative), counted from the first day Peal read
 * the account within the range. Null where Peal has read none.
 */
export interface FollowerChange {
  readonly current: number | null;
  readonly gained: number | null;
}

interface Comparison {
  readonly followers: FollowerChange;
  readonly previousFollowers: FollowerChange;
  /**
   * Whether the range before is still all kept: false where a platform
   * keeps its numbers for less, and no change against it is shown.
   */
  readonly previousKept: boolean;
  readonly previousTotals: DashboardTotals;
  readonly totals: DashboardTotals;
}

/** A dashboard's numbers for one channel. */
export interface ChannelDashboard extends Comparison {
  readonly channelId: string;
  readonly platform: Platform | null;
}

/** A dashboard's numbers for the channels of one platform. */
export interface PlatformDashboard extends Comparison {
  readonly platform: Platform;
}

/**
 * One day of a dashboard: what the posts published that day got (a UTC
 * day), the followers of the channels Peal had read by then, added up,
 * and the views and reach the platforms counted for the accounts that day.
 */
export interface DashboardDay {
  readonly date: CalendarDay;
  readonly followers: number | null;
  readonly likes: number;
  readonly quotes: number;
  readonly reach: number | null;
  readonly replies: number;
  readonly reposts: number;
  readonly views: number | null;
}

/** One of the range's posts that people did the most with. */
export interface TopPost {
  readonly channelId: string;
  readonly engagement: number;
  readonly metrics: PostMetrics;
  readonly permalink: string | null;
  readonly postId: string | null;
  readonly publishedAt: DateTime.Utc;
  readonly targetId: string;
}

/**
 * A workspace's analytics over a range of days: the range and the one
 * before it, the totals and followers of each with what changed, the same
 * by channel and by platform, each day, and the posts people did the most
 * with.
 */
export interface AnalyticsDashboard extends Comparison {
  readonly channels: readonly ChannelDashboard[];
  readonly days: readonly DashboardDay[];
  readonly from: CalendarDay;
  readonly platforms: readonly PlatformDashboard[];
  readonly previous: { readonly from: CalendarDay; readonly to: CalendarDay };
  readonly timeZone: string;
  readonly to: CalendarDay;
  readonly topPosts: readonly TopPost[];
}

/** One day of a channel. */
export interface ChannelDay {
  readonly date: CalendarDay;
  readonly followers: number | null;
  readonly following: number | null;
  readonly likes: number;
  readonly posts: number | null;
  readonly quotes: number;
  readonly reach: number | null;
  readonly replies: number;
  readonly reposts: number;
  readonly views: number | null;
}

/** A channel's numbers day by day over a range. */
export interface ChannelSeries {
  readonly channelId: string;
  readonly days: readonly ChannelDay[];
  readonly followers: FollowerChange;
  readonly from: CalendarDay;
  readonly platform: Platform | null;
  readonly timeZone: string;
  readonly to: CalendarDay;
  readonly totals: DashboardTotals;
}

/** One weekday and hour of a reading of best times. */
export interface BestTimesHour {
  readonly hour: number;
  readonly median: number | null;
  readonly posts: number;
  readonly weekday:
    | "sunday"
    | "monday"
    | "tuesday"
    | "wednesday"
    | "thursday"
    | "friday"
    | "saturday";
}

/** When one channel's posts did best over a range. */
export interface BestTimes {
  readonly best: readonly BestTimesHour[];
  readonly buckets: readonly BestTimesHour[];
  readonly channelId: string;
  readonly enough: boolean;
  readonly minimumPosts: number;
  readonly minimumPostsPerHour: number;
  readonly posts: number;
}

/** What an export lists: the range's posts, or each account's days. */
export type ExportKind = "posts" | "days";

/** What a range's posts got on one of its days. */
export interface EngagementDay {
  readonly date: CalendarDay;
  readonly likes: number;
  readonly quotes: number;
  readonly replies: number;
  readonly reposts: number;
}

/** The latest counts of a range's posts, added up. */
export interface MetricTotals {
  readonly impressions: number | null;
  readonly likes: number;
  readonly posts: number;
  readonly quotes: number | null;
  readonly replies: number;
  readonly reposts: number;
}

/**
 * A range's posts: their latest counts, in all and by channel, what they
 * got each day, and those people did the most with.
 */
export interface AnalyticsSummary {
  readonly channels: readonly (MetricTotals & {
    readonly channelId: string;
  })[];
  readonly days: readonly EngagementDay[];
  readonly from: CalendarDay;
  readonly timeZone: string;
  readonly to: CalendarDay;
  readonly topPosts: readonly TopPost[];
  readonly totals: MetricTotals;
}
