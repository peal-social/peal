import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  commandHeaders,
  InvalidCursor,
  InvalidDateRange,
  PostNotFound,
  RateLimited,
  SocialAccountNotFound,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";
import { PlatformUnreachable, SocialAccountCannotPost } from "./LookupsGroup.ts";
import { nextCursor, pageQuery } from "./Page.ts";
import { PlatformSchema } from "./platform.ts";

// What the API promises. The contract depends on no model, so shared bounds
// repeat the analytics model's own limits (`Range.ts`, `BestTimes.ts`), and
// peal-server's test/Contract.test.ts fails when the two part.

/** The most days one export or analytics range covers. */
export const maxExportRangeDays = 366;
export const maxAnalyticsRangeDays = maxExportRangeDays;
/** The default number of UTC days covered when `from` and `to` are omitted. */
export const defaultAnalyticsRangeDays = 30;
/** Page sizes for `GET /api/v1/analytics/posts`. */
export const defaultAnalyticsPostsPageSize = 50;
export const maxAnalyticsPostsPageSize = 100;
/** Default and maximum post list lengths on `GET /api/v1/analytics/dashboard`. */
export const defaultDashboardPostsLimit = 10;
export const maxDashboardPostsLimit = 50;
/** The most tag ids accepted in a single `tags` filter. */
export const maxAnalyticsTagFilter = 50;
/** Best-times model bounds repeated for documentation and contract tests. */
export const bestTimePeriods = [30, 90, 180] as const;
export const bestTimeMinimumPosts = 20;
export const bestTimeMinimumPostsPerHour = 3;
/** Live external-post sync bounds repeated for documentation and contract tests. */
export const externalSyncLimitPerMinute = 1;
export const defaultExternalSyncMaxPosts = 50;
export const maxExternalSyncMaxPosts = 100;
export const maxAccountsPerManualSync = 25;
/** Warehouse delta sync and posting-frequency bounds repeated for documentation and contract tests. */
export const defaultAnalyticsDeltaPageSize = 100;
export const maxAnalyticsDeltaPageSize = 200;
export const postingFrequencyMinimumCorrelationWeeks = 3;
/** Per-account rate limit for explicit live platform deep-insight endpoints. */
export const liveInsightRequestsPerMinute = 10;

const nullableInt = (description: string) => Schema.NullOr(Schema.Int).annotate({ description });

const nullableNumber = (description: string) =>
  Schema.NullOr(Schema.Finite).annotate({ description });

/** An export as CSV (RFC 4180), its first line the columns. */
export const AnalyticsCsvSchema = Schema.String.pipe(
  HttpApiSchema.asText({ contentType: "text/csv" }),
).annotate({
  identifier: "AnalyticsCsv",
  description: "One line a post or a social account's day, after a line of the columns.",
});

/** An export as one JSON object a line, keyed by the columns. */
export const AnalyticsNdjsonSchema = Schema.String.pipe(
  HttpApiSchema.asText({ contentType: "application/x-ndjson" }),
).annotate({
  identifier: "AnalyticsNdjson",
  description: "One JSON object a line, a post or a social account's day, keyed by the columns.",
});

/** A UTC calendar day range, both endpoints included. */
export const AnalyticsPeriodSchema = Schema.Struct({
  from: CalendarDay,
  to: CalendarDay,
}).annotate({
  identifier: "AnalyticsPeriod",
  description: "UTC calendar day range, both `from` and `to` included.",
});
export type AnalyticsPeriod = typeof AnalyticsPeriodSchema.Type;

/** Origin of a tracked post in analytics. */
export const AnalyticsPostSourceSchema = Schema.Literals(["peal", "external"]).annotate({
  identifier: "AnalyticsPostSource",
  description:
    "Whether the post was published through Peal (`peal`) or synced from outside Peal (`external`).",
});
export type AnalyticsPostSource = typeof AnalyticsPostSourceSchema.Type;

/** Why a post is no longer actively refreshed. */
export const AnalyticsUntrackReasonSchema = Schema.Literals([
  "window",
  "disconnected",
  "unsupported",
  "removed",
]).annotate({
  identifier: "AnalyticsUntrackReason",
  description:
    "Why Peal stopped refreshing this post: `window` (past 30-day refresh window), `removed` (deleted), `disconnected` (account left), or `unsupported` (platform gives no post metrics).",
});
export type AnalyticsUntrackReason = typeof AnalyticsUntrackReasonSchema.Type;

/** Sortable fields for `GET /api/v1/analytics/posts`. */
export const AnalyticsPostSortSchema = Schema.Literals([
  "publishedAt",
  "likes",
  "comments",
  "shares",
  "impressions",
  "reach",
  "views",
  "engagementRate",
]).annotate({
  identifier: "AnalyticsPostSort",
  description: "Field to sort analytics posts by. Posts with null metric values sort last.",
});
export type AnalyticsPostSort = typeof AnalyticsPostSortSchema.Type;

/** Sort direction. */
export const AnalyticsSortOrderSchema = Schema.Literals(["asc", "desc"]).annotate({
  identifier: "AnalyticsSortOrder",
  description:
    "Sort direction: `desc` (highest or newest first) or `asc` (lowest or oldest first).",
});
export type AnalyticsSortOrder = typeof AnalyticsSortOrderSchema.Type;

/** Source filter for `GET /api/v1/analytics/posts`. */
export const AnalyticsPostSourceFilterSchema = Schema.Literals([
  "all",
  "peal",
  "external",
]).annotate({
  identifier: "AnalyticsPostSourceFilter",
  description: "Filter posts by origin: `all`, `peal` (published via Peal), or `external`.",
});
export type AnalyticsPostSourceFilter = typeof AnalyticsPostSourceFilterSchema.Type;

/** Granularity for `GET /api/v1/analytics/follower-stats`. */
export const AnalyticsGranularitySchema = Schema.Literals(["daily", "weekly", "monthly"]).annotate({
  identifier: "AnalyticsGranularity",
  description: "Time bucket granularity for follower statistics: `daily`, `weekly`, or `monthly`.",
});
export type AnalyticsGranularity = typeof AnalyticsGranularitySchema.Type;

/** Weekday name for `GET /api/v1/analytics/best-time`. */
export const AnalyticsWeekdaySchema = Schema.Literals([
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
]).annotate({
  identifier: "AnalyticsWeekday",
  description: "Day of the week in the requested IANA time zone.",
});
export type AnalyticsWeekday = typeof AnalyticsWeekdaySchema.Type;

/** A post's metrics snapshot with derived engagement and engagementRate. */
export const AnalyticsPostMetricsSchema = Schema.Struct({
  likes: Schema.Int.annotate({
    description: "Likes, reactions, or favourites reported by the platform.",
  }),
  comments: Schema.Int.annotate({
    description: "Comments or replies reported by the platform.",
  }),
  shares: Schema.Int.annotate({
    description: "Shares, reposts, retweets, or boosts reported by the platform.",
  }),
  quotes: nullableInt("Quote posts counted by the platform, or null when unsupported."),
  impressions: nullableInt("Total impressions reported by the platform, or null when unsupported."),
  clicks: nullableInt("Post or link clicks reported by the platform, or null when unsupported."),
  reach: nullableInt(
    "Unique accounts reached as reported by the platform, or null when unsupported.",
  ),
  saves: nullableInt("Saves or bookmarks reported by the platform, or null when unsupported."),
  views: nullableInt(
    "Video, reel, or post views reported by the platform, or null when unsupported.",
  ),
  engagement: Schema.Int.annotate({
    description: "Total interactions: `likes + comments + shares + (quotes ?? 0) + (saves ?? 0)`.",
  }),
  engagementRate: nullableNumber(
    "Engagement rate as a percentage (e.g. `5.25` means 5.25%), computed as `(engagement / exposure) * 100` where `exposure` is the first positive count in `[impressions, reach, views]`. Null when no positive exposure count is reported.",
  ),
}).annotate({
  identifier: "AnalyticsPostMetrics",
  description:
    "Platform metrics for one post at a point in time. Null indicates the platform does not report that metric (distinct from 0).",
});
export type AnalyticsPostMetrics = typeof AnalyticsPostMetricsSchema.Type;

/** A single post row returned by analytics endpoints. */
export const AnalyticsPostSchema = Schema.Struct({
  targetId: Schema.String.annotate({
    description: "Unique tracked post target identifier in Peal analytics.",
  }),
  postId: Schema.NullOr(Schema.String).annotate({
    description: "Peal publishing post id, or null for posts synced from outside Peal.",
  }),
  socialAccountId: Schema.String.annotate({
    description: "Connected social account id where this post lives.",
  }),
  platform: PlatformSchema,
  platformPostId: Schema.String.annotate({
    description: "Native post identifier assigned by the social platform.",
  }),
  permalink: Schema.NullOr(Schema.String).annotate({
    description: "Public URL of the post on the platform, when known.",
  }),
  source: AnalyticsPostSourceSchema,
  publishedAt: Schema.DateTimeUtc,
  untracked: Schema.NullOr(AnalyticsUntrackReasonSchema),
  refreshedAt: Schema.NullOr(Schema.DateTimeUtc),
  metrics: Schema.NullOr(AnalyticsPostMetricsSchema),
}).annotate({
  identifier: "AnalyticsPost",
  description: "A tracked post with its latest synced metrics.",
});
export type AnalyticsPost = typeof AnalyticsPostSchema.Type;

/** Paginated list of analytics posts. */
export const AnalyticsPostPageSchema = Schema.Struct({
  items: Schema.Array(AnalyticsPostSchema).annotate({
    description: "Tracked posts matching the requested filters and sort order.",
  }),
  nextCursor,
  period: AnalyticsPeriodSchema,
}).annotate({
  identifier: "AnalyticsPostPage",
  description: "One page of tracked posts with their latest metrics.",
});
export type AnalyticsPostPage = typeof AnalyticsPostPageSchema.Type;

/** One historical snapshot in a post's timeline. */
export const AnalyticsPostSnapshotSchema = Schema.Struct({
  at: Schema.DateTimeUtc,
  metrics: AnalyticsPostMetricsSchema,
}).annotate({
  identifier: "AnalyticsPostSnapshot",
  description: "Metrics recorded for a post at a specific refresh timestamp.",
});
export type AnalyticsPostSnapshot = typeof AnalyticsPostSnapshotSchema.Type;

/** Full snapshot history for one post. */
export const AnalyticsPostTimelineSchema = Schema.Struct({
  targetId: Schema.String.annotate({
    description: "Unique tracked post target identifier in Peal analytics.",
  }),
  postId: Schema.NullOr(Schema.String).annotate({
    description: "Peal publishing post id, or null for posts synced from outside Peal.",
  }),
  socialAccountId: Schema.String.annotate({
    description: "Connected social account id where this post lives.",
  }),
  platform: PlatformSchema,
  platformPostId: Schema.String.annotate({
    description: "Native post identifier assigned by the social platform.",
  }),
  permalink: Schema.NullOr(Schema.String).annotate({
    description: "Public URL of the post on the platform, when known.",
  }),
  source: AnalyticsPostSourceSchema,
  publishedAt: Schema.DateTimeUtc,
  untracked: Schema.NullOr(AnalyticsUntrackReasonSchema),
  refreshedAt: Schema.NullOr(Schema.DateTimeUtc),
  latest: Schema.NullOr(AnalyticsPostMetricsSchema),
  snapshots: Schema.Array(AnalyticsPostSnapshotSchema).annotate({
    description: "Chronological metric snapshots for this post, oldest first.",
  }),
}).annotate({
  identifier: "AnalyticsPostTimeline",
  description: "A post's latest metrics alongside its historical snapshot timeline.",
});
export type AnalyticsPostTimeline = typeof AnalyticsPostTimelineSchema.Type;

/** Aggregated totals over a range of posts. */
export const AnalyticsTotalsSchema = Schema.Struct({
  posts: Schema.Int.annotate({ description: "Number of counted posts in the range." }),
  likes: Schema.Int.annotate({ description: "Sum of likes across counted posts." }),
  comments: Schema.Int.annotate({ description: "Sum of comments across counted posts." }),
  shares: Schema.Int.annotate({ description: "Sum of shares across counted posts." }),
  quotes: nullableInt("Sum of quotes across counted posts, or null when no post reports quotes."),
  impressions: nullableInt(
    "Sum of impressions across counted posts, or null when no post reports impressions.",
  ),
  clicks: nullableInt("Sum of clicks across counted posts, or null when no post reports clicks."),
  reach: nullableInt("Sum of reach across counted posts, or null when no post reports reach."),
  saves: nullableInt("Sum of saves across counted posts, or null when no post reports saves."),
  views: nullableInt("Sum of views across counted posts, or null when no post reports views."),
  engagement: Schema.Int.annotate({
    description: "Total interactions: `likes + comments + shares + (quotes ?? 0) + (saves ?? 0)`.",
  }),
  engagementRate: nullableNumber(
    "Aggregate engagement rate percentage across the totals, or null when no positive exposure count is reported.",
  ),
}).annotate({
  identifier: "AnalyticsTotals",
  description: "Aggregated post metrics over a date range, preserving null where unreported.",
});
export type AnalyticsTotals = typeof AnalyticsTotalsSchema.Type;

/** Per-account summary row in the dashboard response. */
export const AnalyticsAccountSummarySchema = Schema.Struct({
  socialAccountId: Schema.String.annotate({ description: "Connected social account id." }),
  platform: PlatformSchema,
  followers: nullableInt("Latest synced follower count for this account, or null when unreported."),
  totals: AnalyticsTotalsSchema,
  previousTotals: AnalyticsTotalsSchema,
}).annotate({
  identifier: "AnalyticsAccountSummary",
  description: "One social account's current and prior-period analytics totals.",
});
export type AnalyticsAccountSummary = typeof AnalyticsAccountSummarySchema.Type;

/** One UTC day in a daily metrics series. */
export const AnalyticsDailyMetricSchema = Schema.Struct({
  date: CalendarDay,
  posts: Schema.Int.annotate({ description: "Number of counted posts published on this UTC day." }),
  likes: Schema.Int.annotate({ description: "Likes on posts published on this UTC day." }),
  comments: Schema.Int.annotate({ description: "Comments on posts published on this UTC day." }),
  shares: Schema.Int.annotate({ description: "Shares on posts published on this UTC day." }),
  quotes: nullableInt("Quotes on posts published on this UTC day, or null when unreported."),
  impressions: nullableInt(
    "Impressions on posts published on this UTC day, or null when unreported.",
  ),
  clicks: nullableInt("Clicks on posts published on this UTC day, or null when unreported."),
  reach: nullableInt("Post reach on posts published on this UTC day, or null when unreported."),
  saves: nullableInt("Saves on posts published on this UTC day, or null when unreported."),
  views: nullableInt("Post views on posts published on this UTC day, or null when unreported."),
  engagement: Schema.Int.annotate({
    description: "Total post interactions for posts published on this UTC day.",
  }),
  engagementRate: nullableNumber(
    "Aggregate engagement rate percentage for posts published on this UTC day, or null when no positive exposure count is reported.",
  ),
  followers: nullableInt(
    "Sum of account followers recorded on this UTC day, or null when no account was read.",
  ),
  accountViews: nullableInt(
    "Sum of platform-dated account views for this UTC day, or null when unreported.",
  ),
  accountReach: nullableInt(
    "Sum of platform-dated account reach for this UTC day, or null when unreported.",
  ),
}).annotate({
  identifier: "AnalyticsDailyMetric",
  description: "Aggregated post and account metrics for a single UTC calendar day.",
});
export type AnalyticsDailyMetric = typeof AnalyticsDailyMetricSchema.Type;

/** Response for `GET /api/v1/analytics/daily-metrics`. */
export const AnalyticsDailyMetricsSchema = Schema.Struct({
  period: AnalyticsPeriodSchema,
  days: Schema.Array(AnalyticsDailyMetricSchema).annotate({
    description: "One aggregated entry per UTC day in the requested period, oldest first.",
  }),
}).annotate({
  identifier: "AnalyticsDailyMetrics",
  description: "Daily aggregated metrics across the workspace or filtered account/platform.",
});
export type AnalyticsDailyMetrics = typeof AnalyticsDailyMetricsSchema.Type;

/** Response for `GET /api/v1/analytics/dashboard`. */
export const AnalyticsDashboardSchema = Schema.Struct({
  period: AnalyticsPeriodSchema,
  previousPeriod: AnalyticsPeriodSchema,
  previousKept: Schema.Boolean.annotate({
    description:
      "Whether every connected platform's retention window covers the entire prior period. When false, period-over-period comparisons against `previousTotals` are incomplete.",
  }),
  totals: AnalyticsTotalsSchema,
  previousTotals: AnalyticsTotalsSchema,
  socialAccounts: Schema.Array(AnalyticsAccountSummarySchema).annotate({
    description: "Per-account totals for the current and prior periods.",
  }),
  daily: Schema.Array(AnalyticsDailyMetricSchema).annotate({
    description: "Daily aggregated metrics across the requested period, oldest first.",
  }),
  topPosts: Schema.Array(AnalyticsPostSchema).annotate({
    description: "Top performing posts in the period, sorted by total engagement descending.",
  }),
  recentPosts: Schema.Array(AnalyticsPostSchema).annotate({
    description: "Most recently published posts in the period, newest first.",
  }),
}).annotate({
  identifier: "AnalyticsDashboard",
  description:
    "Single-call analytics dashboard combining period totals, prior-period comparison, daily series, and top/recent posts.",
});
export type AnalyticsDashboard = typeof AnalyticsDashboardSchema.Type;

/** One weekday/hour bucket for best posting times. */
export const AnalyticsBestTimeHourSchema = Schema.Struct({
  weekday: AnalyticsWeekdaySchema,
  hour: Schema.Int.annotate({
    description: "Hour of the day (0 to 23) in the requested time zone.",
  }),
  posts: Schema.Int.annotate({ description: "Number of settled posts published in this slot." }),
  median: nullableNumber(
    "Median engagement score (`likes + comments + shares + quotes`) for this slot, or null when below the minimum sample floor.",
  ),
}).annotate({
  identifier: "AnalyticsBestTimeHour",
  description: "Aggregated performance for one weekday and hour slot.",
});
export type AnalyticsBestTimeHour = typeof AnalyticsBestTimeHourSchema.Type;

/** Response for `GET /api/v1/analytics/best-time`. */
export const AnalyticsBestTimeSchema = Schema.Struct({
  socialAccountId: Schema.String.annotate({ description: "Social account id evaluated." }),
  days: Schema.Literals([30, 90, 180]).annotate({
    description: "Lookback window in days (30, 90, or 180).",
  }),
  timeZone: Schema.String.annotate({
    description: "IANA time zone used to bucket post publish times.",
  }),
  best: Schema.Array(AnalyticsBestTimeHourSchema).annotate({
    description: "Up to 5 top-performing weekday/hour slots, empty when `enough` is false.",
  }),
  hours: Schema.Array(AnalyticsBestTimeHourSchema).annotate({
    description: "Every weekday/hour slot with at least one settled post.",
  }),
  enough: Schema.Boolean.annotate({
    description: `Whether at least ${bestTimeMinimumPosts} settled posts were available to rank.`,
  }),
  posts: Schema.Int.annotate({
    description: "Total settled posts weighed in this calculation.",
  }),
  minimumPosts: Schema.Int.annotate({
    description: "Minimum total posts required before slots are ranked.",
  }),
  minimumPostsPerHour: Schema.Int.annotate({
    description: "Minimum posts required in a slot before a median is computed.",
  }),
}).annotate({
  identifier: "AnalyticsBestTime",
  description: "Best posting times for a connected social account based on historical engagement.",
});
export type AnalyticsBestTime = typeof AnalyticsBestTimeSchema.Type;

/** One time-bucketed point in a follower statistics series. */
export const AnalyticsFollowerPointSchema = Schema.Struct({
  date: CalendarDay,
  followers: nullableInt("Follower count at the end of this bucket, or null when unreported."),
  following: nullableInt("Following count at the end of this bucket, or null when unreported."),
  posts: nullableInt("Total post count at the end of this bucket, or null when unreported."),
  views: nullableInt(
    "Sum of platform-dated account views in this bucket, or null when unreported.",
  ),
  reach: nullableInt(
    "Sum of platform-dated account reach in this bucket, or null when unreported.",
  ),
  change: nullableInt(
    "Absolute follower delta compared to the previous bucket with a follower reading, or null when unavailable.",
  ),
}).annotate({
  identifier: "AnalyticsFollowerPoint",
  description: "One daily, weekly, or monthly bucket of account follower statistics.",
});
export type AnalyticsFollowerPoint = typeof AnalyticsFollowerPointSchema.Type;

/** Follower statistics for one social account. */
export const AnalyticsAccountFollowerStatsSchema = Schema.Struct({
  socialAccountId: Schema.String.annotate({ description: "Connected social account id." }),
  platform: PlatformSchema,
  refreshedAt: Schema.NullOr(Schema.DateTimeUtc),
  currentFollowers: nullableInt("Latest known follower count, or null when unreported."),
  following: nullableInt("Latest known following count, or null when unreported."),
  posts: nullableInt("Latest known platform post count, or null when unreported."),
  growth: nullableInt(
    "Absolute follower change from the first reading in the range to the latest reading in the range, or null when fewer than two readings exist.",
  ),
  growthPercent: nullableNumber(
    "Percentage follower growth (`(growth / startFollowers) * 100`, rounded to 4 decimal places), or null when `growth` is null or `startFollowers` is 0.",
  ),
  points: Schema.Array(AnalyticsFollowerPointSchema).annotate({
    description: "Bucketed follower series for this account, oldest first.",
  }),
}).annotate({
  identifier: "AnalyticsAccountFollowerStats",
  description: "Follower counts, growth, and bucketed history for one social account.",
});
export type AnalyticsAccountFollowerStats = typeof AnalyticsAccountFollowerStatsSchema.Type;

/** Response for `GET /api/v1/analytics/follower-stats`. */
export const AnalyticsFollowerStatsSchema = Schema.Struct({
  period: AnalyticsPeriodSchema,
  granularity: AnalyticsGranularitySchema,
  currentFollowers: nullableInt(
    "Aggregate latest follower count across matched accounts, or null when none report followers.",
  ),
  growth: nullableInt(
    "Aggregate absolute follower change across matched accounts over the range, or null when no account has at least two readings.",
  ),
  growthPercent: nullableNumber(
    "Aggregate percentage follower growth over the range, or null when `growth` is null or baseline followers are 0.",
  ),
  points: Schema.Array(AnalyticsFollowerPointSchema).annotate({
    description: "Aggregate bucketed follower series across matched accounts, oldest first.",
  }),
  accounts: Schema.Array(AnalyticsAccountFollowerStatsSchema).annotate({
    description: "Per-account follower statistics.",
  }),
}).annotate({
  identifier: "AnalyticsFollowerStats",
  description:
    "Follower statistics across one or all connected social accounts at daily, weekly, or monthly granularity.",
});
export type AnalyticsFollowerStats = typeof AnalyticsFollowerStatsSchema.Type;

/** Outcome of syncing external posts for one social account. */
export const AnalyticsExternalSyncStatusSchema = Schema.Literals([
  "synced",
  "unsupported",
  "paused",
  "rateLimited",
  "quotaBlocked",
  "unavailable",
]).annotate({
  identifier: "AnalyticsExternalSyncStatus",
  description:
    "Outcome of syncing external posts for one social account (`synced`, `unsupported`, `paused`, `rateLimited`, `quotaBlocked`, or `unavailable`).",
});
export type AnalyticsExternalSyncStatus = typeof AnalyticsExternalSyncStatusSchema.Type;

/** Request body for `POST /api/v1/analytics/posts/sync-external`. */
export const AnalyticsSyncExternalRequestSchema = Schema.Struct({
  socialAccountId: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "Sync only this connected social account id. Omit to sync active connected accounts in the workspace.",
    }),
  ),
  maxPosts: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxExternalSyncMaxPosts })).annotate({
      description: `Maximum recent platform posts to inspect per account, 1 to ${maxExternalSyncMaxPosts} (default ${defaultExternalSyncMaxPosts}).`,
    }),
  ),
}).annotate({
  identifier: "AnalyticsSyncExternalRequest",
  description: "Optional filters for a live external-post sync request.",
});
export type AnalyticsSyncExternalRequest = typeof AnalyticsSyncExternalRequestSchema.Type;

/** Per-account summary returned by `POST /api/v1/analytics/posts/sync-external`. */
export const AnalyticsExternalSyncAccountSchema = Schema.Struct({
  socialAccountId: Schema.String.annotate({ description: "Connected social account id." }),
  platform: PlatformSchema,
  status: AnalyticsExternalSyncStatusSchema,
  imported: Schema.Int.annotate({ description: "Newly discovered external posts imported." }),
  updated: Schema.Int.annotate({
    description: "Previously imported external posts whose inline metrics were refreshed.",
  }),
  skippedExisting: Schema.Int.annotate({
    description:
      "Platform posts already tracked (Peal-published posts or external posts without inline metric updates).",
  }),
  skippedExpired: Schema.Int.annotate({
    description: "Platform posts older than the platform's retention period.",
  }),
}).annotate({
  identifier: "AnalyticsExternalSyncAccount",
  description: "External-post sync outcome for one connected social account.",
});
export type AnalyticsExternalSyncAccount = typeof AnalyticsExternalSyncAccountSchema.Type;

/** Aggregate counts returned by `POST /api/v1/analytics/posts/sync-external`. */
export const AnalyticsExternalSyncTotalsSchema = Schema.Struct({
  imported: Schema.Int.annotate({ description: "Total newly imported external posts." }),
  updated: Schema.Int.annotate({ description: "Total existing external posts updated." }),
  skippedExisting: Schema.Int.annotate({ description: "Total posts skipped as already tracked." }),
  skippedExpired: Schema.Int.annotate({
    description: "Total posts skipped as past platform retention.",
  }),
}).annotate({
  identifier: "AnalyticsExternalSyncTotals",
  description: "Aggregate counts across every account processed by an external-post sync.",
});
export type AnalyticsExternalSyncTotals = typeof AnalyticsExternalSyncTotalsSchema.Type;

/** Response for `POST /api/v1/analytics/posts/sync-external`. */
export const AnalyticsSyncExternalResultSchema = Schema.Struct({
  accounts: Schema.Array(AnalyticsExternalSyncAccountSchema).annotate({
    description: "Per-account sync outcomes.",
  }),
  totals: AnalyticsExternalSyncTotalsSchema,
}).annotate({
  identifier: "AnalyticsSyncExternalResult",
  description: "Summary of a live external-post sync across one or all workspace accounts.",
});
export type AnalyticsSyncExternalResult = typeof AnalyticsSyncExternalResultSchema.Type;

/** One social account whose metrics were refreshed since a delta cursor. */
export const AnalyticsDeltaSocialAccountSchema = Schema.Struct({
  socialAccountId: Schema.String.annotate({ description: "Connected social account id." }),
  platform: PlatformSchema,
  refreshedAt: Schema.DateTimeUtcFromString.annotate({
    description: "Timestamp when these counters were last synced.",
  }),
  followers: nullableInt("Latest follower count, or null where the platform reports none."),
  following: nullableInt("Latest following count, or null where the platform reports none."),
  posts: nullableInt("Latest total post count, or null where the platform reports none."),
}).annotate({
  identifier: "AnalyticsDeltaSocialAccount",
  description: "A connected social account whose counters changed since the prior delta cursor.",
});
export type AnalyticsDeltaSocialAccount = typeof AnalyticsDeltaSocialAccountSchema.Type;

/** Response for `GET /api/v1/analytics/delta`. */
export const AnalyticsDeltaPageSchema = Schema.Struct({
  posts: Schema.Array(AnalyticsPostSchema).annotate({
    description: "Tracked posts whose metrics were refreshed strictly after the cursor.",
  }),
  socialAccounts: Schema.Array(AnalyticsDeltaSocialAccountSchema).annotate({
    description: "Active social accounts whose counters were refreshed strictly after the cursor.",
  }),
  nextCursor: Schema.String.annotate({
    description: "Opaque high-water mark cursor to pass on the next incremental sync poll.",
  }),
  hasMore: Schema.Boolean.annotate({
    description: "True when more changed posts or accounts wait beyond this page.",
  }),
}).annotate({
  identifier: "AnalyticsDeltaPage",
  description:
    "Incremental delta page of posts and social accounts whose metrics changed since the prior cursor.",
});
export type AnalyticsDeltaPage = typeof AnalyticsDeltaPageSchema.Type;

/** One elapsed-time bucket on a content performance decay curve. */
export const AnalyticsContentDecayBucketSchema = Schema.Struct({
  label: Schema.String.annotate({
    description: "Human label for the elapsed-time bucket (for example `1h`, `24h`, `7d`, `30d`).",
  }),
  hoursSincePublish: Schema.Int.annotate({
    description: "Upper bound of elapsed hours since publication for this bucket.",
  }),
  sampleSize: Schema.Int.annotate({
    description: "Number of posts with a synced snapshot in this elapsed-time bucket.",
  }),
  averageEngagement: nullableNumber(
    "Average total engagement across sampled posts in this bucket, or null when sampleSize is 0.",
  ),
  averagePercentOfFinal: nullableNumber(
    "Average share (0–100%) of each post's latest engagement already achieved by this bucket, or null when no sampled posts have positive final engagement.",
  ),
  averageImpressions: nullableNumber(
    "Average impressions across sampled posts reporting impressions, or null when none do.",
  ),
  averageViews: nullableNumber(
    "Average video/reel views across sampled posts reporting views, or null when none do.",
  ),
  averageEngagementRate: nullableNumber(
    "Average engagement rate (%) across sampled posts with positive exposure, or null when none do.",
  ),
}).annotate({
  identifier: "AnalyticsContentDecayBucket",
  description: "Average performance snapshot at one elapsed-time bucket after publish.",
});
export type AnalyticsContentDecayBucket = typeof AnalyticsContentDecayBucketSchema.Type;

/** Response for `GET /api/v1/analytics/content-decay`. */
export const AnalyticsContentDecaySchema = Schema.Struct({
  period: AnalyticsPeriodSchema,
  totalPosts: Schema.Int.annotate({
    description: "Total tracked posts in the range with at least one synced snapshot.",
  }),
  buckets: Schema.Array(AnalyticsContentDecayBucketSchema).annotate({
    description: "Ordered elapsed-time buckets from `1h` through `30d`.",
  }),
}).annotate({
  identifier: "AnalyticsContentDecay",
  description: "Average content performance decay curve by hours and days elapsed since publish.",
});
export type AnalyticsContentDecay = typeof AnalyticsContentDecaySchema.Type;

/** One ISO week in the posting-frequency report. */
export const AnalyticsPostingFrequencyWeekSchema = Schema.Struct({
  weekStart: CalendarDay,
  posts: Schema.Int.annotate({ description: "Number of posts published during this ISO week." }),
  totalEngagement: Schema.Int.annotate({
    description: "Total engagement across counted posts published this week.",
  }),
  averageEngagement: nullableNumber(
    "Average engagement per counted post this week, or null when no counted posts were published.",
  ),
  averageEngagementRate: nullableNumber(
    "Average engagement rate (%) per post with positive exposure this week, or null when none.",
  ),
  totalImpressions: nullableInt(
    "Sum of impressions across posts this week, or null when none report impressions.",
  ),
  totalViews: nullableInt("Sum of views across posts this week, or null when none report views."),
}).annotate({
  identifier: "AnalyticsPostingFrequencyWeek",
  description: "Weekly post volume and engagement statistics for one ISO week (Monday UTC).",
});
export type AnalyticsPostingFrequencyWeek = typeof AnalyticsPostingFrequencyWeekSchema.Type;

/** One frequency tier summarizing weeks with similar weekly publishing volume. */
export const AnalyticsPostingFrequencyBucketSchema = Schema.Struct({
  bucket: Schema.String.annotate({
    description: "Weekly cadence label (`1-2/wk`, `3-5/wk`, `6-10/wk`, `11+/wk`).",
  }),
  minPostsPerWeek: Schema.Int.annotate({ description: "Inclusive lower bound of posts per week." }),
  maxPostsPerWeek: nullableInt(
    "Inclusive upper bound of posts per week, or null for the top tier.",
  ),
  weeks: Schema.Int.annotate({
    description: "Number of ISO weeks in the range falling in this tier.",
  }),
  averageEngagement: nullableNumber(
    "Average per-post engagement across weeks in this tier, or null when no weeks match.",
  ),
  averageEngagementRate: nullableNumber(
    "Average engagement rate (%) across weeks in this tier, or null when no weeks report exposure.",
  ),
}).annotate({
  identifier: "AnalyticsPostingFrequencyBucket",
  description: "Performance rollup for weeks grouped by weekly publishing frequency.",
});
export type AnalyticsPostingFrequencyBucket = typeof AnalyticsPostingFrequencyBucketSchema.Type;

/** Response for `GET /api/v1/analytics/posting-frequency`. */
export const AnalyticsPostingFrequencySchema = Schema.Struct({
  period: AnalyticsPeriodSchema,
  totalWeeks: Schema.Int.annotate({
    description: "Total ISO weeks overlapping the requested range.",
  }),
  activeWeeks: Schema.Int.annotate({
    description: "ISO weeks in the range with at least one published post.",
  }),
  averagePostsPerWeek: Schema.Finite.annotate({
    description: "Mean posts published per ISO week across the requested range.",
  }),
  correlation: nullableNumber(
    `Pearson correlation coefficient (-1 to 1) between weekly post count and average per-post engagement across active weeks, or null when fewer than ${postingFrequencyMinimumCorrelationWeeks} active weeks exist or variance is zero.`,
  ),
  weeks: Schema.Array(AnalyticsPostingFrequencyWeekSchema).annotate({
    description: "Chronological weekly series, oldest ISO week first.",
  }),
  buckets: Schema.Array(AnalyticsPostingFrequencyBucketSchema).annotate({
    description: "Aggregated performance by weekly posting cadence tier.",
  }),
}).annotate({
  identifier: "AnalyticsPostingFrequency",
  description:
    "Weekly posting-frequency vs engagement correlation report computed from synced snapshots.",
});
export type AnalyticsPostingFrequency = typeof AnalyticsPostingFrequencySchema.Type;

// --- Platform-specific live deep insights & demographics (Meta: Instagram & Facebook) ---

/** Shared audience age+gender bucket. */
export const AnalyticsAgeGenderBucketSchema = Schema.Struct({
  age: Schema.String.annotate({ description: "Age range bucket (for example `25-34`)." }),
  gender: Schema.String.annotate({
    description: "Gender code reported by the platform (`F`, `M`, `U`).",
  }),
  count: Schema.Int.annotate({ description: "Audience count in this segment." }),
}).annotate({
  identifier: "AnalyticsAgeGenderBucket",
  description: "Audience count segmented by age range and gender.",
});
export type AnalyticsAgeGenderBucket = typeof AnalyticsAgeGenderBucketSchema.Type;

/** Shared named-entity count (city, industry, seniority, keyword, etc.). */
export const AnalyticsNamedCountSchema = Schema.Struct({
  name: Schema.String.annotate({ description: "Segment name." }),
  count: Schema.Int.annotate({ description: "Count in this segment." }),
}).annotate({
  identifier: "AnalyticsNamedCount",
  description: "Count for one named demographic or breakdown segment.",
});
export type AnalyticsNamedCount = typeof AnalyticsNamedCountSchema.Type;

/** Shared ISO country count. */
export const AnalyticsCountryCountSchema = Schema.Struct({
  code: Schema.String.annotate({ description: "ISO 3166-1 alpha-2 country code." }),
  count: Schema.Int.annotate({ description: "Count in this country." }),
}).annotate({
  identifier: "AnalyticsCountryCount",
  description: "Audience count for one country code.",
});
export type AnalyticsCountryCount = typeof AnalyticsCountryCountSchema.Type;

/** Shared live audience demographics response (Instagram & Facebook). */
export const AnalyticsAudienceDemographicsSchema = Schema.Struct({
  socialAccountId: Schema.String.annotate({ description: "Connected social account id." }),
  platform: PlatformSchema,
  ageGender: Schema.Array(AnalyticsAgeGenderBucketSchema).annotate({
    description: "Audience breakdown by age range and gender, highest count first.",
  }),
  cities: Schema.Array(AnalyticsNamedCountSchema).annotate({
    description: "Top audience cities, highest count first.",
  }),
  countries: Schema.Array(AnalyticsCountryCountSchema).annotate({
    description: "Top audience countries, highest count first.",
  }),
}).annotate({
  identifier: "AnalyticsAudienceDemographics",
  description: "Live audience demographics (age/gender, cities, countries) from the platform API.",
});
export type AnalyticsAudienceDemographics = typeof AnalyticsAudienceDemographicsSchema.Type;

/** Daily row for Instagram account insights. */
export const InstagramAccountInsightDaySchema = Schema.Struct({
  date: CalendarDay,
  reach: nullableInt("Daily unique accounts reached, or null when omitted."),
  followerCount: nullableInt("Daily new followers reported by Instagram, or null when omitted."),
}).annotate({
  identifier: "InstagramAccountInsightDay",
  description: "One UTC day of Instagram account insights.",
});
export type InstagramAccountInsightDay = typeof InstagramAccountInsightDaySchema.Type;

/** Aggregate summary for Instagram account insights. */
export const InstagramAccountInsightSummarySchema = Schema.Struct({
  reach: nullableInt("Sum of daily reach across the range, or null when unavailable."),
  views: nullableInt("Total views over the range, or null when unavailable."),
  accountsEngaged: nullableInt("Total accounts engaged over the range, or null when unavailable."),
  totalInteractions: nullableInt("Total interactions over the range, or null when unavailable."),
  profileViews: nullableInt("Profile views over the range, or null when unavailable."),
  websiteClicks: nullableInt("Website link clicks over the range, or null when unavailable."),
  likes: nullableInt("Total likes over the range, or null when unavailable."),
  comments: nullableInt("Total comments over the range, or null when unavailable."),
  shares: nullableInt("Total shares over the range, or null when unavailable."),
  saves: nullableInt("Total saves over the range, or null when unavailable."),
}).annotate({
  identifier: "InstagramAccountInsightSummary",
  description: "Aggregated live Instagram account insight totals over the requested range.",
});
export type InstagramAccountInsightSummary = typeof InstagramAccountInsightSummarySchema.Type;

/** Response for `GET /api/v1/analytics/platforms/instagram/:socialAccountId/insights`. */
export const InstagramAccountInsightsSchema = Schema.Struct({
  socialAccountId: Schema.String.annotate({ description: "Connected Instagram account id." }),
  period: AnalyticsPeriodSchema,
  followers: nullableInt("Current follower count, or null when omitted."),
  following: nullableInt("Current following count, or null when omitted."),
  mediaCount: nullableInt("Current published media count, or null when omitted."),
  summary: InstagramAccountInsightSummarySchema,
  daily: Schema.Array(InstagramAccountInsightDaySchema).annotate({
    description: "Chronological daily series, oldest first.",
  }),
}).annotate({
  identifier: "InstagramAccountInsights",
  description: "Live Instagram account insights over the requested date range.",
});
export type InstagramAccountInsights = typeof InstagramAccountInsightsSchema.Type;

/** Daily new-followers row for Instagram follower history. */
export const InstagramFollowerHistoryDaySchema = Schema.Struct({
  date: CalendarDay,
  newFollowers: nullableInt("New followers gained on this UTC day, or null when omitted."),
}).annotate({
  identifier: "InstagramFollowerHistoryDay",
  description: "One UTC day of live Instagram new-follower counts.",
});
export type InstagramFollowerHistoryDay = typeof InstagramFollowerHistoryDaySchema.Type;

/** Response for `GET /api/v1/analytics/platforms/instagram/:socialAccountId/follower-history`. */
export const InstagramFollowerHistorySchema = Schema.Struct({
  socialAccountId: Schema.String.annotate({ description: "Connected Instagram account id." }),
  period: AnalyticsPeriodSchema,
  currentFollowers: nullableInt("Current total follower count, or null when omitted."),
  days: Schema.Array(InstagramFollowerHistoryDaySchema).annotate({
    description: "Daily new follower deltas reported by Meta (up to 30 days), oldest first.",
  }),
}).annotate({
  identifier: "InstagramFollowerHistory",
  description: "Live Instagram follower history over the requested range.",
});
export type InstagramFollowerHistory = typeof InstagramFollowerHistorySchema.Type;

/** One hour bucket of Instagram online followers. */
export const InstagramOnlineFollowerHourSchema = Schema.Struct({
  hour: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 23 })).annotate({
    description: "Hour of day (0–23, Pacific time as reported by Meta).",
  }),
  followers: Schema.Int.annotate({ description: "Followers online during this hour." }),
}).annotate({
  identifier: "InstagramOnlineFollowerHour",
  description: "Count of Instagram followers active during one hour of the day.",
});
export type InstagramOnlineFollowerHour = typeof InstagramOnlineFollowerHourSchema.Type;

/** Response for `GET /api/v1/analytics/platforms/instagram/:socialAccountId/online-followers`. */
export const InstagramOnlineFollowersSchema = Schema.Struct({
  socialAccountId: Schema.String.annotate({ description: "Connected Instagram account id." }),
  date: Schema.NullOr(CalendarDay).annotate({
    description: "UTC date of the latest online-followers snapshot, or null when unavailable.",
  }),
  hours: Schema.Array(InstagramOnlineFollowerHourSchema).annotate({
    description: "Hourly follower counts ordered 0 through 23.",
  }),
}).annotate({
  identifier: "InstagramOnlineFollowers",
  description: "Live hourly distribution of when an Instagram account's followers are online.",
});
export type InstagramOnlineFollowers = typeof InstagramOnlineFollowersSchema.Type;

/** Daily row for Facebook Page insights. */
export const FacebookPageInsightDaySchema = Schema.Struct({
  date: CalendarDay,
  impressions: nullableInt("Daily Page impressions, or null when omitted."),
  reach: nullableInt("Daily unique Page reach, or null when omitted."),
  postEngagements: nullableInt("Daily Page post engagements, or null when omitted."),
  pageViews: nullableInt("Daily Page profile views, or null when omitted."),
  fans: nullableInt("Total Page fans on this day, or null when omitted."),
  fanAdds: nullableInt("New Page likes on this day, or null when omitted."),
  fanRemoves: nullableInt("Page unlikes on this day, or null when omitted."),
  videoViews: nullableInt("Daily Page video views, or null when omitted."),
}).annotate({
  identifier: "FacebookPageInsightDay",
  description: "One UTC day of live Facebook Page insights.",
});
export type FacebookPageInsightDay = typeof FacebookPageInsightDaySchema.Type;

/** Summary totals for Facebook Page insights. */
export const FacebookPageInsightSummarySchema = Schema.Struct({
  impressions: nullableInt("Total Page impressions over the range, or null when unavailable."),
  reach: nullableInt("Sum of daily unique Page reach over the range, or null when unavailable."),
  postEngagements: nullableInt(
    "Total Page post engagements over the range, or null when unavailable.",
  ),
  pageViews: nullableInt("Total Page views over the range, or null when unavailable."),
  fanAdds: nullableInt("Total new fans added over the range, or null when unavailable."),
  fanRemoves: nullableInt("Total fans removed over the range, or null when unavailable."),
  videoViews: nullableInt("Total Page video views over the range, or null when unavailable."),
}).annotate({
  identifier: "FacebookPageInsightSummary",
  description: "Aggregated live Facebook Page insight totals over the requested range.",
});
export type FacebookPageInsightSummary = typeof FacebookPageInsightSummarySchema.Type;

/** Response for `GET /api/v1/analytics/platforms/facebook/:socialAccountId/insights`. */
export const FacebookPageInsightsSchema = Schema.Struct({
  socialAccountId: Schema.String.annotate({ description: "Connected Facebook Page account id." }),
  period: AnalyticsPeriodSchema,
  followers: nullableInt("Current Page follower count, or null when omitted."),
  fans: nullableInt("Current Page fan (like) count, or null when omitted."),
  summary: FacebookPageInsightSummarySchema,
  daily: Schema.Array(FacebookPageInsightDaySchema).annotate({
    description: "Chronological daily series, oldest first.",
  }),
}).annotate({
  identifier: "FacebookPageInsights",
  description: "Live Facebook Page insights over the requested date range.",
});
export type FacebookPageInsights = typeof FacebookPageInsightsSchema.Type;

/** Reaction breakdown counts for one Facebook Page post. */
export const FacebookReactionsBreakdownSchema = Schema.Struct({
  like: nullableInt("Count of Like reactions, or null when unavailable."),
  love: nullableInt("Count of Love reactions, or null when unavailable."),
  wow: nullableInt("Count of Wow reactions, or null when unavailable."),
  haha: nullableInt("Count of Haha reactions, or null when unavailable."),
  sad: nullableInt("Count of Sad reactions, or null when unavailable."),
  angry: nullableInt("Count of Angry reactions, or null when unavailable."),
}).annotate({
  identifier: "FacebookReactionsBreakdown",
  description: "Facebook post reaction counts broken down by reaction type.",
});
export type FacebookReactionsBreakdown = typeof FacebookReactionsBreakdownSchema.Type;

/** Response for `GET /api/v1/analytics/platforms/facebook/:socialAccountId/posts/:postId/reactions`. */
export const FacebookPostReactionsSchema = Schema.Struct({
  socialAccountId: Schema.String.annotate({ description: "Connected Facebook Page account id." }),
  platformPostId: Schema.String.annotate({ description: "Native Facebook Page post id." }),
  total: nullableInt("Sum of all reactions on this post, or null when unavailable."),
  reactions: FacebookReactionsBreakdownSchema,
}).annotate({
  identifier: "FacebookPostReactions",
  description: "Live Facebook Page post reactions broken down by reaction type.",
});
export type FacebookPostReactions = typeof FacebookPostReactionsSchema.Type;

// --- Platform-specific live deep insights & demographics (Google: YouTube & Business Profile) ---

/** Response for `GET /api/v1/analytics/platforms/youtube/:socialAccountId/insights`. */
export const YouTubeChannelInsightsSchema = Schema.Struct({
  socialAccountId: Schema.String.annotate({ description: "Connected YouTube channel account id." }),
  period: AnalyticsPeriodSchema,
  views: nullableInt("Total views over the range, or null when unavailable."),
  estimatedMinutesWatched: nullableInt(
    "Total estimated minutes watched over the range, or null when unavailable.",
  ),
  averageViewDurationSeconds: nullableNumber(
    "Average view duration in seconds, or null when unavailable.",
  ),
  averageViewPercentage: nullableNumber(
    "Average percentage of video watched (0–100+), or null when unavailable.",
  ),
  likes: nullableInt("Total likes over the range, or null when unavailable."),
  dislikes: nullableInt("Total dislikes over the range, or null when unavailable."),
  comments: nullableInt("Total comments over the range, or null when unavailable."),
  shares: nullableInt("Total shares over the range, or null when unavailable."),
  subscribersGained: nullableInt("Subscribers gained over the range, or null when unavailable."),
  subscribersLost: nullableInt("Subscribers lost over the range, or null when unavailable."),
  netSubscribers: nullableInt(
    "Net subscriber change (`subscribersGained - subscribersLost`), or null when unavailable.",
  ),
}).annotate({
  identifier: "YouTubeChannelInsights",
  description: "Live YouTube Analytics channel-level summary over the requested date range.",
});
export type YouTubeChannelInsights = typeof YouTubeChannelInsightsSchema.Type;

/** One UTC day of live YouTube channel views and engagement. */
export const YouTubeDailyViewRowSchema = Schema.Struct({
  date: CalendarDay,
  views: nullableInt("Daily views, or null when omitted."),
  estimatedMinutesWatched: nullableInt("Daily estimated minutes watched, or null when omitted."),
  likes: nullableInt("Daily likes, or null when omitted."),
  comments: nullableInt("Daily comments, or null when omitted."),
  shares: nullableInt("Daily shares, or null when omitted."),
  subscribersGained: nullableInt("Daily subscribers gained, or null when omitted."),
  subscribersLost: nullableInt("Daily subscribers lost, or null when omitted."),
}).annotate({
  identifier: "YouTubeDailyViewRow",
  description: "One day of YouTube Analytics channel performance.",
});
export type YouTubeDailyViewRow = typeof YouTubeDailyViewRowSchema.Type;

/** Response for `GET /api/v1/analytics/platforms/youtube/:socialAccountId/daily-views`. */
export const YouTubeDailyViewsSchema = Schema.Struct({
  socialAccountId: Schema.String.annotate({ description: "Connected YouTube channel account id." }),
  period: AnalyticsPeriodSchema,
  days: Schema.Array(YouTubeDailyViewRowSchema).annotate({
    description: "Chronological daily YouTube views series, oldest first.",
  }),
}).annotate({
  identifier: "YouTubeDailyViews",
  description: "Live daily YouTube channel views and watch-time time series.",
});
export type YouTubeDailyViews = typeof YouTubeDailyViewsSchema.Type;

/** One point on a YouTube video audience retention curve. */
export const YouTubeRetentionPointSchema = Schema.Struct({
  elapsedVideoTimeRatio: Schema.Finite.annotate({
    description: "Position through the video from 0.0 (start) to 1.0 (end).",
  }),
  audienceWatchRatio: nullableNumber(
    "Ratio of views still watching at this point (can exceed 1.0 with rewatches), or null when omitted.",
  ),
  relativeRetentionPerformance: nullableNumber(
    "Retention relative to YouTube videos of similar length (0.0–1.0), or null when omitted.",
  ),
}).annotate({
  identifier: "YouTubeRetentionPoint",
  description: "One retention sample along a YouTube video's elapsed duration.",
});
export type YouTubeRetentionPoint = typeof YouTubeRetentionPointSchema.Type;

/** Response for `GET /api/v1/analytics/platforms/youtube/:socialAccountId/videos/:videoId/retention`. */
export const YouTubeVideoRetentionSchema = Schema.Struct({
  socialAccountId: Schema.String.annotate({ description: "Connected YouTube channel account id." }),
  videoId: Schema.String.annotate({ description: "Native YouTube video id." }),
  period: AnalyticsPeriodSchema,
  points: Schema.Array(YouTubeRetentionPointSchema).annotate({
    description: "Retention curve points ordered by `elapsedVideoTimeRatio` ascending.",
  }),
}).annotate({
  identifier: "YouTubeVideoRetention",
  description: "Live YouTube Analytics audience retention curve for one video.",
});
export type YouTubeVideoRetention = typeof YouTubeVideoRetentionSchema.Type;

/** One YouTube viewer age-group & gender share row. */
export const YouTubeAgeGenderShareSchema = Schema.Struct({
  ageGroup: Schema.String.annotate({
    description: "Age group reported by YouTube (e.g. `age25-34`).",
  }),
  gender: Schema.String.annotate({
    description: "Gender reported by YouTube (`female`, `male`, `user_specified`).",
  }),
  viewerPercentage: Schema.Finite.annotate({
    description: "Percentage of viewers in this segment (0–100).",
  }),
}).annotate({
  identifier: "YouTubeAgeGenderShare",
  description: "YouTube viewer percentage share by age group and gender.",
});
export type YouTubeAgeGenderShare = typeof YouTubeAgeGenderShareSchema.Type;

/** One YouTube viewer country row. */
export const YouTubeCountryViewsSchema = Schema.Struct({
  code: Schema.String.annotate({ description: "ISO 3166-1 alpha-2 country code." }),
  views: nullableInt("Views from this country over the range, or null when omitted."),
  estimatedMinutesWatched: nullableInt(
    "Estimated minutes watched from this country, or null when omitted.",
  ),
}).annotate({
  identifier: "YouTubeCountryViews",
  description: "YouTube channel views and watch time for one country.",
});
export type YouTubeCountryViews = typeof YouTubeCountryViewsSchema.Type;

/** Response for `GET /api/v1/analytics/platforms/youtube/:socialAccountId/demographics`. */
export const YouTubeDemographicsSchema = Schema.Struct({
  socialAccountId: Schema.String.annotate({ description: "Connected YouTube channel account id." }),
  period: AnalyticsPeriodSchema,
  ageGender: Schema.Array(YouTubeAgeGenderShareSchema).annotate({
    description: "Viewer share breakdown by age group and gender.",
  }),
  countries: Schema.Array(YouTubeCountryViewsSchema).annotate({
    description: "Top viewer countries by views.",
  }),
}).annotate({
  identifier: "YouTubeDemographics",
  description:
    "Live YouTube Analytics audience demographics (age/gender shares and top countries).",
});
export type YouTubeDemographics = typeof YouTubeDemographicsSchema.Type;

/** Daily or summary Google Business Profile performance metrics. */
const gbpPerformanceFields = {
  desktopMapsImpressions: nullableInt(
    "Impressions on Google Maps (desktop), or null when uncounted.",
  ),
  desktopSearchImpressions: nullableInt(
    "Impressions on Google Search (desktop), or null when uncounted.",
  ),
  mobileMapsImpressions: nullableInt(
    "Impressions on Google Maps (mobile), or null when uncounted.",
  ),
  mobileSearchImpressions: nullableInt(
    "Impressions on Google Search (mobile), or null when uncounted.",
  ),
  totalImpressions: nullableInt(
    "Sum of Search and Maps impressions across desktop and mobile, or null when uncounted.",
  ),
  callClicks: nullableInt("Clicks on the location's phone number, or null when uncounted."),
  websiteClicks: nullableInt("Clicks to the location's website, or null when uncounted."),
  directionRequests: nullableInt(
    "Requests for directions to the location, or null when uncounted.",
  ),
  conversations: nullableInt("Customer messaging conversations started, or null when uncounted."),
};

export const GoogleBusinessPerformanceSummarySchema = Schema.Struct(gbpPerformanceFields).annotate({
  identifier: "GoogleBusinessPerformanceSummary",
  description: "Aggregated Google Business Profile location performance totals over the range.",
});
export type GoogleBusinessPerformanceSummary = typeof GoogleBusinessPerformanceSummarySchema.Type;

export const GoogleBusinessPerformanceDaySchema = Schema.Struct({
  date: CalendarDay,
  ...gbpPerformanceFields,
}).annotate({
  identifier: "GoogleBusinessPerformanceDay",
  description: "One UTC day of Google Business Profile location performance metrics.",
});
export type GoogleBusinessPerformanceDay = typeof GoogleBusinessPerformanceDaySchema.Type;

/** Response for `GET /api/v1/analytics/platforms/google-business/:socialAccountId/performance`. */
export const GoogleBusinessPerformanceSchema = Schema.Struct({
  socialAccountId: Schema.String.annotate({
    description: "Connected Google Business Profile account id.",
  }),
  period: AnalyticsPeriodSchema,
  summary: GoogleBusinessPerformanceSummarySchema,
  daily: Schema.Array(GoogleBusinessPerformanceDaySchema).annotate({
    description: "Chronological daily performance rows, oldest first.",
  }),
}).annotate({
  identifier: "GoogleBusinessPerformance",
  description:
    "Live Google Business Profile location performance metrics (Search/Maps impressions and actions).",
});
export type GoogleBusinessPerformance = typeof GoogleBusinessPerformanceSchema.Type;

/** One Google Business Profile search keyword impression entry. */
export const GoogleBusinessSearchKeywordSchema = Schema.Struct({
  keyword: Schema.String.annotate({ description: "Search query that surfaced this location." }),
  impressions: nullableInt(
    "Exact unique-user impression count when above Google's privacy threshold, or null when thresholded.",
  ),
  threshold: nullableInt(
    "Upper privacy threshold reported by Google when exact `impressions` is withheld, or null otherwise.",
  ),
}).annotate({
  identifier: "GoogleBusinessSearchKeyword",
  description:
    "Monthly search keyword impression count (or privacy threshold) for a Google Business Profile location.",
});
export type GoogleBusinessSearchKeyword = typeof GoogleBusinessSearchKeywordSchema.Type;

/** Response for `GET /api/v1/analytics/platforms/google-business/:socialAccountId/search-keywords`. */
export const GoogleBusinessSearchKeywordsSchema = Schema.Struct({
  socialAccountId: Schema.String.annotate({
    description: "Connected Google Business Profile account id.",
  }),
  period: AnalyticsPeriodSchema,
  keywords: Schema.Array(GoogleBusinessSearchKeywordSchema).annotate({
    description: "Top search keywords that surfaced the location in the requested month range.",
  }),
}).annotate({
  identifier: "GoogleBusinessSearchKeywords",
  description: "Live Google Business Profile monthly search keywords report.",
});
export type GoogleBusinessSearchKeywords = typeof GoogleBusinessSearchKeywordsSchema.Type;

// --- Platform-specific live deep insights & demographics (TikTok & LinkedIn) ---

/** Range video summary inside live TikTok account insights. */
export const TikTokAccountRangeSummarySchema = Schema.Struct({
  videosInRange: nullableInt(
    "Number of recent videos published inside the requested date range, or null when unavailable.",
  ),
  views: nullableInt(
    "Sum of views across videos published in the range, or null when unavailable.",
  ),
  likes: nullableInt(
    "Sum of likes across videos published in the range, or null when unavailable.",
  ),
  comments: nullableInt(
    "Sum of comments across videos published in the range, or null when unavailable.",
  ),
  shares: nullableInt(
    "Sum of shares across videos published in the range, or null when unavailable.",
  ),
}).annotate({
  identifier: "TikTokAccountRangeSummary",
  description: "Rollup of recent TikTok videos published inside the requested date range.",
});
export type TikTokAccountRangeSummary = typeof TikTokAccountRangeSummarySchema.Type;

/** Response for `GET /api/v1/analytics/platforms/tiktok/:socialAccountId/insights`. */
export const TikTokAccountInsightsSchema = Schema.Struct({
  socialAccountId: Schema.String.annotate({ description: "Connected TikTok account id." }),
  period: AnalyticsPeriodSchema,
  followers: nullableInt("Current follower count, or null when omitted."),
  following: nullableInt("Current following count, or null when omitted."),
  totalLikes: nullableInt("Lifetime likes across the account, or null when omitted."),
  videoCount: nullableInt("Total published video count, or null when omitted."),
  rangeSummary: TikTokAccountRangeSummarySchema,
}).annotate({
  identifier: "TikTokAccountInsights",
  description: "Live TikTok account insights and recent in-range video totals.",
});
export type TikTokAccountInsights = typeof TikTokAccountInsightsSchema.Type;

/** One gender share entry in TikTok follower demographics. */
export const TikTokGenderShareSchema = Schema.Struct({
  gender: Schema.String.annotate({ description: "Gender label reported by TikTok." }),
  percentage: Schema.Finite.annotate({
    description: "Share of followers in this gender (0–1 or 0–100 as reported).",
  }),
}).annotate({
  identifier: "TikTokGenderShare",
  description: "TikTok follower percentage for one gender segment.",
});
export type TikTokGenderShare = typeof TikTokGenderShareSchema.Type;

/** One country share entry in TikTok follower demographics. */
export const TikTokCountryShareSchema = Schema.Struct({
  code: Schema.String.annotate({ description: "ISO 3166-1 alpha-2 country code." }),
  percentage: Schema.Finite.annotate({ description: "Share of followers in this country." }),
}).annotate({
  identifier: "TikTokCountryShare",
  description: "TikTok follower percentage for one country.",
});
export type TikTokCountryShare = typeof TikTokCountryShareSchema.Type;

/** One age-bucket share entry in TikTok follower demographics. */
export const TikTokAgeShareSchema = Schema.Struct({
  age: Schema.String.annotate({
    description: "Age bucket reported by TikTok (for example `25-34`).",
  }),
  percentage: Schema.Finite.annotate({ description: "Share of followers in this age bucket." }),
}).annotate({
  identifier: "TikTokAgeShare",
  description: "TikTok follower percentage for one age range.",
});
export type TikTokAgeShare = typeof TikTokAgeShareSchema.Type;

/** Response for `GET /api/v1/analytics/platforms/tiktok/:socialAccountId/demographics`. */
export const TikTokDemographicsSchema = Schema.Struct({
  socialAccountId: Schema.String.annotate({ description: "Connected TikTok account id." }),
  genders: Schema.Array(TikTokGenderShareSchema).annotate({
    description: "Audience gender distribution, highest share first.",
  }),
  countries: Schema.Array(TikTokCountryShareSchema).annotate({
    description: "Top audience countries, highest share first.",
  }),
  ages: Schema.Array(TikTokAgeShareSchema).annotate({
    description: "Audience age-range distribution, highest share first.",
  }),
}).annotate({
  identifier: "TikTokDemographics",
  description: "Live TikTok Business Account follower demographics (gender, country, age).",
});
export type TikTokDemographics = typeof TikTokDemographicsSchema.Type;

/** Response for `GET /api/v1/analytics/platforms/linkedin/:socialAccountId/insights`. */
export const LinkedInOrganizationInsightsSchema = Schema.Struct({
  socialAccountId: Schema.String.annotate({
    description: "Connected LinkedIn Organization Page account id.",
  }),
  period: AnalyticsPeriodSchema,
  impressions: nullableInt("Total share impressions over the range, or null when unavailable."),
  uniqueImpressions: nullableInt(
    "Sum of daily unique share impressions over the range, or null when unavailable.",
  ),
  clicks: nullableInt("Total clicks over the range, or null when unavailable."),
  likes: nullableInt("Total likes/reactions over the range, or null when unavailable."),
  comments: nullableInt("Total comments over the range, or null when unavailable."),
  shares: nullableInt("Total reposts/shares over the range, or null when unavailable."),
  engagementRate: nullableNumber(
    "Average LinkedIn share engagement rate (percentage, 0–100) across days in range, or null when unavailable.",
  ),
  pageViews: nullableInt("Total Organization Page views over the range, or null when unavailable."),
  uniquePageViews: nullableInt(
    "Total unique Organization Page views over the range, or null when unavailable.",
  ),
}).annotate({
  identifier: "LinkedInOrganizationInsights",
  description: "Live LinkedIn Organization Page aggregate share and page-view analytics.",
});
export type LinkedInOrganizationInsights = typeof LinkedInOrganizationInsightsSchema.Type;

/** One demographic segment for a LinkedIn Organization Page's followers. */
export const LinkedInDemographicSegmentSchema = Schema.Struct({
  urn: Schema.String.annotate({
    description: "LinkedIn taxonomy URN or enum value identifying this segment.",
  }),
  organic: Schema.Int.annotate({ description: "Organic follower count in this segment." }),
  paid: Schema.Int.annotate({ description: "Paid follower count in this segment." }),
  total: Schema.Int.annotate({ description: "Combined organic + paid follower count." }),
}).annotate({
  identifier: "LinkedInDemographicSegment",
  description: "Organic, paid, and total LinkedIn follower counts for one demographic segment.",
});
export type LinkedInDemographicSegment = typeof LinkedInDemographicSegmentSchema.Type;

/** Response for `GET /api/v1/analytics/platforms/linkedin/:socialAccountId/demographics`. */
export const LinkedInFollowerDemographicsSchema = Schema.Struct({
  socialAccountId: Schema.String.annotate({
    description: "Connected LinkedIn Organization Page account id.",
  }),
  seniority: Schema.Array(LinkedInDemographicSegmentSchema).annotate({
    description: "Followers by seniority URN, highest total first.",
  }),
  industry: Schema.Array(LinkedInDemographicSegmentSchema).annotate({
    description: "Followers by industry URN, highest total first.",
  }),
  function: Schema.Array(LinkedInDemographicSegmentSchema).annotate({
    description: "Followers by job function URN, highest total first.",
  }),
  country: Schema.Array(LinkedInDemographicSegmentSchema).annotate({
    description: "Followers by country geo URN, highest total first.",
  }),
  staffCountRange: Schema.Array(LinkedInDemographicSegmentSchema).annotate({
    description: "Followers by employer size range, highest total first.",
  }),
}).annotate({
  identifier: "LinkedInFollowerDemographics",
  description:
    "Live LinkedIn Organization Page lifetime follower demographics across seniority, industry, job function, country, and company size.",
});
export type LinkedInFollowerDemographics = typeof LinkedInFollowerDemographicsSchema.Type;

/** Reaction breakdown counts for one LinkedIn post. */
export const LinkedInReactionsBreakdownSchema = Schema.Struct({
  like: nullableInt("Count of Like (`LIKE`) reactions, or null when unavailable."),
  celebrate: nullableInt("Count of Celebrate (`PRAISE`) reactions, or null when unavailable."),
  love: nullableInt("Count of Love (`EMPATHY`) reactions, or null when unavailable."),
  insightful: nullableInt("Count of Insightful (`INTEREST`) reactions, or null when unavailable."),
  support: nullableInt("Count of Support (`APPRECIATION`) reactions, or null when unavailable."),
  funny: nullableInt("Count of Funny (`ENTERTAINMENT`) reactions, or null when unavailable."),
}).annotate({
  identifier: "LinkedInReactionsBreakdown",
  description: "LinkedIn post reaction counts broken down by reaction type.",
});
export type LinkedInReactionsBreakdown = typeof LinkedInReactionsBreakdownSchema.Type;

/** Response for `GET /api/v1/analytics/platforms/linkedin/:socialAccountId/posts/:postId/reactions`. */
export const LinkedInPostReactionsSchema = Schema.Struct({
  socialAccountId: Schema.String.annotate({
    description: "Connected LinkedIn Organization Page account id.",
  }),
  platformPostId: Schema.String.annotate({
    description: "Native LinkedIn post URN (`urn:li:share:...` or `urn:li:ugcPost:...`).",
  }),
  total: nullableInt("Sum of all reactions on this post, or null when unavailable."),
  commentsCount: nullableInt("Total comments reported by social metadata, or null when omitted."),
  reactions: LinkedInReactionsBreakdownSchema,
}).annotate({
  identifier: "LinkedInPostReactions",
  description: "Live LinkedIn Organization post reactions breakdown.",
});
export type LinkedInPostReactions = typeof LinkedInPostReactionsSchema.Type;

const liveInsightErrors = [
  ...workspaceErrors,
  SocialAccountNotFound,
  SocialAccountCannotPost,
  RateLimited,
  PlatformUnreachable,
] as const;

const accountParam = {
  socialAccountId: Schema.String.annotate({ description: "Connected social account id." }),
};

const optionalRangeQuery = {
  from: Schema.optionalKey(CalendarDay),
  to: Schema.optionalKey(CalendarDay),
};

const optionalScopeQuery = {
  socialAccountId: Schema.optionalKey(
    Schema.String.annotate({ description: "Limit results to one connected social account id." }),
  ),
  platform: Schema.optionalKey(PlatformSchema),
};

const positiveLimit = (maximum: number, description: string) =>
  Schema.optionalKey(
    Schema.FiniteFromString.pipe(
      Schema.decodeTo(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum }))),
    ).annotate({ description }),
  );

export class AnalyticsGroup extends HttpApiGroup.make("analytics")
  .add(
    HttpApiEndpoint.get("export", "/export", {
      headers: workspaceHeaders,
      query: {
        kind: Schema.Literals(["posts", "days"]).annotate({
          description:
            "`posts`: each post published over the range, with its counts. `days`: each social account's days.",
        }),
        format: Schema.Literals(["csv", "ndjson"]).annotate({
          description: "`csv`, or `ndjson`: one JSON object a line.",
        }),
        from: CalendarDay,
        to: CalendarDay,
      },
      success: [AnalyticsCsvSchema, AnalyticsNdjsonSchema],
      error: [...workspaceErrors, InvalidDateRange],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Export the analytics",
        description: `Answers the workspace's analytics from \`from\` to \`to\` (UTC days, both included, at most ${maxExportRangeDays}) as a file to save: CSV, or one JSON object a line. A cell a spreadsheet would read as a formula is written as text. Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("posts", "/posts", {
      headers: workspaceHeaders,
      query: {
        ...optionalRangeQuery,
        ...optionalScopeQuery,
        source: Schema.optionalKey(AnalyticsPostSourceFilterSchema),
        tags: Schema.optionalKey(
          Schema.String.check(Schema.isMaxLength(2048)).annotate({
            description: `Comma-separated tag ids (at most ${maxAnalyticsTagFilter}) to filter Peal posts by.`,
          }),
        ),
        sort: Schema.optionalKey(AnalyticsPostSortSchema),
        order: Schema.optionalKey(AnalyticsSortOrderSchema),
        ...pageQuery(maxAnalyticsPostsPageSize),
      },
      success: AnalyticsPostPageSchema,
      error: [...workspaceErrors, InvalidCursor, InvalidDateRange],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List post analytics",
        description: `Lists tracked posts and their latest synced metrics from Peal's snapshot store (never burns platform API quotas), ${defaultAnalyticsPostsPageSize} per page up to ${maxAnalyticsPostsPageSize}. Defaults to the last ${defaultAnalyticsRangeDays} UTC days (at most ${maxAnalyticsRangeDays}), sorted by \`publishedAt\` descending. Supports filtering by account, platform, source, and tags, and sorting by metrics or \`engagementRate\` (null values always sort last). Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("postTimeline", "/posts/:postId/timeline", {
      headers: workspaceHeaders,
      params: {
        postId: Schema.String.annotate({
          description: "A tracked target id or Peal publishing post id.",
        }),
      },
      query: {
        socialAccountId: Schema.optionalKey(
          Schema.String.annotate({
            description:
              "When looking up a multi-account publishing post id, narrow to one connected social account.",
          }),
        ),
      },
      success: AnalyticsPostTimelineSchema,
      error: [...workspaceErrors, PostNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get a post's metric timeline",
        description:
          "Returns a tracked post's latest synced metrics and chronological snapshot history from Peal's snapshot store, oldest first. Accepts either a target id or a publishing post id. Needs analytics:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("dashboard", "/dashboard", {
      headers: workspaceHeaders,
      query: {
        ...optionalRangeQuery,
        ...optionalScopeQuery,
        topPostsLimit: positiveLimit(
          maxDashboardPostsLimit,
          `How many top posts to include, 1 to ${maxDashboardPostsLimit} (default ${defaultDashboardPostsLimit}).`,
        ),
        recentPostsLimit: positiveLimit(
          maxDashboardPostsLimit,
          `How many recent posts to include, 1 to ${maxDashboardPostsLimit} (default ${defaultDashboardPostsLimit}).`,
        ),
      },
      success: AnalyticsDashboardSchema,
      error: [...workspaceErrors, InvalidDateRange],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get the analytics dashboard rollup",
        description: `Single-call rollup reading Peal's synced snapshot store: period totals beside the prior period of equal length (with \`previousKept\` retention indicator), per-account breakdown, daily time series, top posts by engagement, and most recent posts. Defaults to the last ${defaultAnalyticsRangeDays} UTC days (at most ${maxAnalyticsRangeDays}). Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("dailyMetrics", "/daily-metrics", {
      headers: workspaceHeaders,
      query: {
        ...optionalRangeQuery,
        ...optionalScopeQuery,
      },
      success: AnalyticsDailyMetricsSchema,
      error: [...workspaceErrors, InvalidDateRange],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get daily aggregated metrics",
        description: `Returns one aggregated metric row per UTC calendar day across the workspace, optionally filtered by \`socialAccountId\` or \`platform\`, combining post metrics and account day snapshots from Peal's store. Defaults to the last ${defaultAnalyticsRangeDays} UTC days (at most ${maxAnalyticsRangeDays}). Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("bestTime", "/best-time", {
      headers: workspaceHeaders,
      query: {
        socialAccountId: Schema.String.annotate({
          description: "Connected social account id to compute best posting times for.",
        }),
        days: Schema.optionalKey(
          Schema.FiniteFromString.pipe(Schema.decodeTo(Schema.Literals([30, 90, 180]))).annotate({
            description: "Lookback window in days: `30`, `90` (default), or `180`.",
          }),
        ),
        timeZone: Schema.optionalKey(
          Schema.String.annotate({
            description: "IANA time zone such as `Europe/Paris` (defaults to `UTC`).",
          }),
        ),
      },
      success: AnalyticsBestTimeSchema,
      error: [...workspaceErrors, SocialAccountNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get best times to post",
        description: `Computes when a social account's settled posts (older than 48 hours) performed best over the last 30, 90, or 180 days by weekday and hour in the requested IANA time zone. Slots with fewer than ${bestTimeMinimumPostsPerHour} posts have a null median, and nothing is ranked under ${bestTimeMinimumPosts} posts. Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("followerStats", "/follower-stats", {
      headers: workspaceHeaders,
      query: {
        ...optionalRangeQuery,
        ...optionalScopeQuery,
        granularity: Schema.optionalKey(AnalyticsGranularitySchema),
      },
      success: AnalyticsFollowerStatsSchema,
      error: [...workspaceErrors, InvalidDateRange, SocialAccountNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get follower statistics",
        description: `Returns current follower counts, absolute growth, growth percentage, and bucketed time series (\`daily\`, \`weekly\`, or \`monthly\`) from Peal's synced social account snapshots. Defaults to the last ${defaultAnalyticsRangeDays} UTC days (at most ${maxAnalyticsRangeDays}) at \`daily\` granularity. Preserves null where a platform does not report followers or when baseline is 0. Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("externalPosts", "/external-posts", {
      headers: workspaceHeaders,
      query: {
        ...optionalRangeQuery,
        ...optionalScopeQuery,
        sort: Schema.optionalKey(AnalyticsPostSortSchema),
        order: Schema.optionalKey(AnalyticsSortOrderSchema),
        ...pageQuery(maxAnalyticsPostsPageSize),
      },
      success: AnalyticsPostPageSchema,
      error: [...workspaceErrors, InvalidCursor, InvalidDateRange],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List synced external posts",
        description: `Lists posts published outside Peal that have been synced into Peal's snapshot store (never burns platform API quotas), ${defaultAnalyticsPostsPageSize} per page up to ${maxAnalyticsPostsPageSize}. Defaults to the last ${defaultAnalyticsRangeDays} UTC days (at most ${maxAnalyticsRangeDays}), sorted by \`publishedAt\` descending. Equivalent to \`GET /api/v1/analytics/posts?source=external\`. Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("syncExternalPosts", "/posts/sync-external", {
      headers: commandHeaders,
      payload: AnalyticsSyncExternalRequestSchema,
      success: AnalyticsSyncExternalResultSchema,
      error: [...workspaceErrors, SocialAccountNotFound, RateLimited],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Sync external posts from connected platforms (live)",
        description: `**Live platform call.** Fetches recent posts published outside Peal from connected accounts (Instagram, Facebook Pages, LinkedIn Pages, TikTok, YouTube, X, Threads, Pinterest, Bluesky, Mastodon) and imports them into Peal's snapshot store, deduplicating against existing Peal and external posts and respecting platform retention. Guarded by per-account rate limiting (${externalSyncLimitPerMinute} live sync per account per minute) and \`SocialAccountGate\` (token serialization and renewal); up to ${maxAccountsPerManualSync} accounts per workspace-wide request. Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("delta", "/delta", {
      headers: workspaceHeaders,
      query: {
        ...optionalScopeQuery,
        cursor: Schema.optionalKey(
          Schema.String.check(Schema.isMaxLength(200)).annotate({
            description:
              "Opaque high-water mark returned as `nextCursor` by the previous delta response. Omit on the initial backfill.",
          }),
        ),
        limit: positiveLimit(
          maxAnalyticsDeltaPageSize,
          `Maximum changed posts and accounts returned per entity type, 1 to ${maxAnalyticsDeltaPageSize} (default ${defaultAnalyticsDeltaPageSize}).`,
        ),
      },
      success: AnalyticsDeltaPageSchema,
      error: [...workspaceErrors, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Incremental analytics delta sync",
        description: `Warehouse-friendly incremental sync reading Peal's snapshot store (never burns platform API quotas): returns only tracked posts and active social accounts whose \`refreshedAt\` advanced strictly past \`cursor\`, ordered ascending by refresh time. Always store \`nextCursor\` and poll until \`hasMore\` is false; subscribe to the \`analytics.synced\` webhook to be notified whenever fresh metrics land. Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("contentDecay", "/content-decay", {
      headers: workspaceHeaders,
      query: {
        ...optionalRangeQuery,
        ...optionalScopeQuery,
        source: Schema.optionalKey(AnalyticsPostSourceFilterSchema),
      },
      success: AnalyticsContentDecaySchema,
      error: [...workspaceErrors, InvalidDateRange],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get content performance decay curve",
        description: `Computes average engagement, percentage of final engagement reached, impressions, views, and engagement rate across elapsed-time buckets (\`1h\` through \`30d\` since publish) from Peal's synced snapshot history (never burns platform API quotas). Defaults to the last ${defaultAnalyticsRangeDays} UTC days (at most ${maxAnalyticsRangeDays}). Empty buckets and unreported metrics stay null. Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("postingFrequency", "/posting-frequency", {
      headers: workspaceHeaders,
      query: {
        ...optionalRangeQuery,
        ...optionalScopeQuery,
        source: Schema.optionalKey(AnalyticsPostSourceFilterSchema),
      },
      success: AnalyticsPostingFrequencySchema,
      error: [...workspaceErrors, InvalidDateRange],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get posting frequency vs engagement correlation",
        description: `Groups posts into ISO weeks (Monday UTC) and cadence tiers (\`1-2/wk\`, \`3-5/wk\`, \`6-10/wk\`, \`11+/wk\`) from Peal's synced snapshot store (never burns platform API quotas), returning the Pearson correlation between weekly post volume and average per-post engagement (null under ${postingFrequencyMinimumCorrelationWeeks} active weeks or zero variance). Defaults to the last ${defaultAnalyticsRangeDays} UTC days (at most ${maxAnalyticsRangeDays}). Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get(
      "instagramAccountInsights",
      "/platforms/instagram/:socialAccountId/insights",
      {
        headers: workspaceHeaders,
        params: accountParam,
        query: optionalRangeQuery,
        success: InstagramAccountInsightsSchema,
        error: [...liveInsightErrors, InvalidDateRange],
      },
    ).annotateMerge(
      OpenApi.annotations({
        summary: "Get Instagram account insights (live)",
        description: `**Live platform call.** Queries Instagram Graph API account insights (reach, views, accounts engaged, interactions, profile views, website clicks, likes, comments, shares, saves, and daily reach/follower deltas). Guarded by per-account rate limiting (${liveInsightRequestsPerMinute} live insight calls per account per minute) and \`SocialAccountGate\`. Defaults to the last ${defaultAnalyticsRangeDays} UTC days (Meta serves up to 30 days for daily follower counts). Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get(
      "instagramDemographics",
      "/platforms/instagram/:socialAccountId/demographics",
      {
        headers: workspaceHeaders,
        params: accountParam,
        query: {
          metric: Schema.optionalKey(
            Schema.Literals(["follower_demographics", "engaged_audience_demographics"]).annotate({
              description:
                "Demographic audience cohort: `follower_demographics` (default) or `engaged_audience_demographics`.",
            }),
          ),
          timeframe: Schema.optionalKey(
            Schema.Literals(["this_month", "last_30_days", "last_90_days"]).annotate({
              description: "Timeframe for demographic breakdown (default `last_30_days`).",
            }),
          ),
        },
        success: AnalyticsAudienceDemographicsSchema,
        error: [...liveInsightErrors],
      },
    ).annotateMerge(
      OpenApi.annotations({
        summary: "Get Instagram audience demographics (live)",
        description: `**Live platform call.** Queries Instagram Graph API audience demographics (age/gender, top cities, top countries). Instagram requires at least 100 followers to return demographic breakdowns. Guarded by per-account rate limiting (${liveInsightRequestsPerMinute} calls/account/minute) and \`SocialAccountGate\`. Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get(
      "instagramFollowerHistory",
      "/platforms/instagram/:socialAccountId/follower-history",
      {
        headers: workspaceHeaders,
        params: accountParam,
        query: optionalRangeQuery,
        success: InstagramFollowerHistorySchema,
        error: [...liveInsightErrors, InvalidDateRange],
      },
    ).annotateMerge(
      OpenApi.annotations({
        summary: "Get Instagram follower history (live)",
        description: `**Live platform call.** Queries Instagram Graph API daily \`follower_count\` deltas (up to 30 days) alongside current follower count. For longer historical follower trends from Peal's snapshot store without calling Meta, use \`GET /api/v1/analytics/follower-stats\`. Guarded by per-account rate limiting (${liveInsightRequestsPerMinute} calls/account/minute) and \`SocialAccountGate\`. Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get(
      "instagramOnlineFollowers",
      "/platforms/instagram/:socialAccountId/online-followers",
      {
        headers: workspaceHeaders,
        params: accountParam,
        success: InstagramOnlineFollowersSchema,
        error: [...liveInsightErrors],
      },
    ).annotateMerge(
      OpenApi.annotations({
        summary: "Get Instagram online followers by hour (live)",
        description: `**Live platform call.** Queries Instagram Graph API \`online_followers\` hourly activity distribution (hours 0–23). Guarded by per-account rate limiting (${liveInsightRequestsPerMinute} calls/account/minute) and \`SocialAccountGate\`. Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("facebookPageInsights", "/platforms/facebook/:socialAccountId/insights", {
      headers: workspaceHeaders,
      params: accountParam,
      query: optionalRangeQuery,
      success: FacebookPageInsightsSchema,
      error: [...liveInsightErrors, InvalidDateRange],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get Facebook Page insights (live)",
        description: `**Live platform call.** Queries Facebook Graph API daily Page insights (impressions, reach, post engagements, page views, fans, fan adds/removes, video views) plus current followers/fans. Guarded by per-account rate limiting (${liveInsightRequestsPerMinute} calls/account/minute) and \`SocialAccountGate\`. Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get(
      "facebookPageDemographics",
      "/platforms/facebook/:socialAccountId/demographics",
      {
        headers: workspaceHeaders,
        params: accountParam,
        success: AnalyticsAudienceDemographicsSchema,
        error: [...liveInsightErrors],
      },
    ).annotateMerge(
      OpenApi.annotations({
        summary: "Get Facebook Page audience demographics (live)",
        description: `**Live platform call.** Queries Facebook Graph API Page audience demographics (age/gender, top cities, top countries). Guarded by per-account rate limiting (${liveInsightRequestsPerMinute} calls/account/minute) and \`SocialAccountGate\`. Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get(
      "facebookPostReactions",
      "/platforms/facebook/:socialAccountId/posts/:postId/reactions",
      {
        headers: workspaceHeaders,
        params: {
          ...accountParam,
          postId: Schema.String.annotate({
            description: "Tracked Peal target id or native Facebook Page post id.",
          }),
        },
        success: FacebookPostReactionsSchema,
        error: [...liveInsightErrors, PostNotFound],
      },
    ).annotateMerge(
      OpenApi.annotations({
        summary: "Get Facebook post reactions breakdown (live)",
        description: `**Live platform call.** Queries Facebook Graph API \`post_reactions_by_type_total\` breakdown (\`like\`, \`love\`, \`wow\`, \`haha\`, \`sad\`, \`angry\`) for one Page post. Guarded by per-account rate limiting (${liveInsightRequestsPerMinute} calls/account/minute) and \`SocialAccountGate\`. Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("youtubeChannelInsights", "/platforms/youtube/:socialAccountId/insights", {
      headers: workspaceHeaders,
      params: accountParam,
      query: optionalRangeQuery,
      success: YouTubeChannelInsightsSchema,
      error: [...liveInsightErrors, InvalidDateRange],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get YouTube channel insights (live)",
        description: `**Live platform call.** Queries YouTube Analytics API v2 channel summary metrics (views, watch time, average view duration/percentage, likes, dislikes, comments, shares, subscribers gained/lost). Requires the \`yt-analytics.readonly\` OAuth scope on the connected Google token. Guarded by per-account rate limiting (${liveInsightRequestsPerMinute} calls/account/minute) and \`SocialAccountGate\`. Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("youtubeDailyViews", "/platforms/youtube/:socialAccountId/daily-views", {
      headers: workspaceHeaders,
      params: accountParam,
      query: optionalRangeQuery,
      success: YouTubeDailyViewsSchema,
      error: [...liveInsightErrors, InvalidDateRange],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get YouTube daily views series (live)",
        description: `**Live platform call.** Queries YouTube Analytics API v2 daily views, watch time, engagement, and subscriber deltas over the requested date range. Requires the \`yt-analytics.readonly\` scope. Guarded by per-account rate limiting (${liveInsightRequestsPerMinute} calls/account/minute) and \`SocialAccountGate\`. Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get(
      "youtubeVideoRetention",
      "/platforms/youtube/:socialAccountId/videos/:videoId/retention",
      {
        headers: workspaceHeaders,
        params: {
          ...accountParam,
          videoId: Schema.String.annotate({
            description: "Tracked Peal target id or native YouTube video id.",
          }),
        },
        query: optionalRangeQuery,
        success: YouTubeVideoRetentionSchema,
        error: [...liveInsightErrors, InvalidDateRange, PostNotFound],
      },
    ).annotateMerge(
      OpenApi.annotations({
        summary: "Get YouTube video audience retention curve (live)",
        description: `**Live platform call.** Queries YouTube Analytics API v2 \`elapsedVideoTimeRatio\` audience watch ratio and relative retention performance for one video. Requires the \`yt-analytics.readonly\` scope. Guarded by per-account rate limiting (${liveInsightRequestsPerMinute} calls/account/minute) and \`SocialAccountGate\`. Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("youtubeDemographics", "/platforms/youtube/:socialAccountId/demographics", {
      headers: workspaceHeaders,
      params: accountParam,
      query: optionalRangeQuery,
      success: YouTubeDemographicsSchema,
      error: [...liveInsightErrors, InvalidDateRange],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get YouTube audience demographics (live)",
        description: `**Live platform call.** Queries YouTube Analytics API v2 viewer percentage by age group & gender and top countries by views and watch time. Requires the \`yt-analytics.readonly\` scope. Guarded by per-account rate limiting (${liveInsightRequestsPerMinute} calls/account/minute) and \`SocialAccountGate\`. Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get(
      "googleBusinessPerformance",
      "/platforms/google-business/:socialAccountId/performance",
      {
        headers: workspaceHeaders,
        params: accountParam,
        query: optionalRangeQuery,
        success: GoogleBusinessPerformanceSchema,
        error: [...liveInsightErrors, InvalidDateRange],
      },
    ).annotateMerge(
      OpenApi.annotations({
        summary: "Get Google Business Profile performance metrics (live)",
        description: `**Live platform call.** Queries Google Business Profile Performance API for daily and summary Search/Maps impressions (desktop & mobile), website clicks, call clicks, direction requests, and customer conversations. Guarded by per-account rate limiting (${liveInsightRequestsPerMinute} calls/account/minute) and \`SocialAccountGate\`. Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get(
      "googleBusinessSearchKeywords",
      "/platforms/google-business/:socialAccountId/search-keywords",
      {
        headers: workspaceHeaders,
        params: accountParam,
        query: {
          ...optionalRangeQuery,
          limit: positiveLimit(100, "Maximum search keywords to return, 1 to 100 (default 50)."),
        },
        success: GoogleBusinessSearchKeywordsSchema,
        error: [...liveInsightErrors, InvalidDateRange],
      },
    ).annotateMerge(
      OpenApi.annotations({
        summary: "Get Google Business Profile search keywords (live)",
        description: `**Live platform call.** Queries Google Business Profile Performance API monthly search keywords impressions for the location, preserving Google's privacy \`threshold\` vs exact \`impressions\` semantics. Guarded by per-account rate limiting (${liveInsightRequestsPerMinute} calls/account/minute) and \`SocialAccountGate\`. Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("tiktokAccountInsights", "/platforms/tiktok/:socialAccountId/insights", {
      headers: workspaceHeaders,
      params: accountParam,
      query: optionalRangeQuery,
      success: TikTokAccountInsightsSchema,
      error: [...liveInsightErrors, InvalidDateRange],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get TikTok account insights (live)",
        description: `**Live platform call.** Queries TikTok Display API account stats (\`followers\`, \`following\`, \`totalLikes\`, \`videoCount\`) plus a rollup of recent videos published inside the requested date range when \`video.list\` is granted. Guarded by per-account rate limiting (${liveInsightRequestsPerMinute} calls/account/minute) and \`SocialAccountGate\`. Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("tiktokDemographics", "/platforms/tiktok/:socialAccountId/demographics", {
      headers: workspaceHeaders,
      params: accountParam,
      success: TikTokDemographicsSchema,
      error: [...liveInsightErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get TikTok follower demographics (live)",
        description: `**Live platform call.** Queries TikTok Business Account API follower demographics (gender, country, age range). Requires the TikTok Business Account API \`business.account.insights\` scope; standard Display API accounts answer 409. Guarded by per-account rate limiting (${liveInsightRequestsPerMinute} calls/account/minute) and \`SocialAccountGate\`. Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get(
      "linkedinOrganizationInsights",
      "/platforms/linkedin/:socialAccountId/insights",
      {
        headers: workspaceHeaders,
        params: accountParam,
        query: optionalRangeQuery,
        success: LinkedInOrganizationInsightsSchema,
        error: [...liveInsightErrors, InvalidDateRange],
      },
    ).annotateMerge(
      OpenApi.annotations({
        summary: "Get LinkedIn organization analytics (live)",
        description: `**Live platform call.** Queries LinkedIn Community Management API for aggregate Organization Page share statistics (impressions, unique impressions, clicks, likes, comments, shares, engagement rate) and page views over the requested date range. Company pages with \`rw_organization_admin\` only. Guarded by per-account rate limiting (${liveInsightRequestsPerMinute} calls/account/minute) and \`SocialAccountGate\`. Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get(
      "linkedinFollowerDemographics",
      "/platforms/linkedin/:socialAccountId/demographics",
      {
        headers: workspaceHeaders,
        params: accountParam,
        success: LinkedInFollowerDemographicsSchema,
        error: [...liveInsightErrors],
      },
    ).annotateMerge(
      OpenApi.annotations({
        summary: "Get LinkedIn follower demographics (live)",
        description: `**Live platform call.** Queries LinkedIn Community Management API lifetime Organization Page follower statistics segmented by seniority, industry, job function, country, and company size (organic vs paid). Company pages with \`rw_organization_admin\` only. Guarded by per-account rate limiting (${liveInsightRequestsPerMinute} calls/account/minute) and \`SocialAccountGate\`. Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get(
      "linkedinPostReactions",
      "/platforms/linkedin/:socialAccountId/posts/:postId/reactions",
      {
        headers: workspaceHeaders,
        params: {
          ...accountParam,
          postId: Schema.String.annotate({
            description: "Tracked Peal target id or native LinkedIn post URN.",
          }),
        },
        success: LinkedInPostReactionsSchema,
        error: [...liveInsightErrors, PostNotFound],
      },
    ).annotateMerge(
      OpenApi.annotations({
        summary: "Get LinkedIn post reactions breakdown (live)",
        description: `**Live platform call.** Queries LinkedIn social metadata for one Organization post's reaction counts by type (\`like\`, \`celebrate\`, \`love\`, \`insightful\`, \`support\`, \`funny\`) and comment total. Guarded by per-account rate limiting (${liveInsightRequestsPerMinute} calls/account/minute) and \`SocialAccountGate\`. Needs analytics:read.`,
      }),
    ),
  )
  .annotateMerge(
    OpenApi.annotations({
      description:
        "Cross-platform performance metrics, best-time recommendations, demographics, and CSV or NDJSON exports.",
      externalDocs: docsLink("/peal-api/analytics#overview", "Analytics"),
      override: tagLabel("Analytics"),
    }),
  )
  .prefix("/api/v1/analytics") {}
