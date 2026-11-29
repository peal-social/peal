import { DateTime, Option, Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";

import { Authentication } from "./authentication.ts";
import { ChannelNotFound } from "./channel-not-found.ts";
import { docsLink } from "./docs-link.ts";
import { Forbidden } from "./forbidden.ts";
import { InstantSchema } from "./instant.ts";
import { InvalidDateRange } from "./invalid-date-range.ts";
import { InvalidTimeZone } from "./invalid-time-zone.ts";
import { PlatformSchema } from "./platform.ts";
import type { Platform } from "./platform.ts";
import { WeekdaySchema } from "./queues.ts";
import { WorkspaceAccess } from "./workspace-access.ts";
import { workspaceHeaders } from "./workspace-header.ts";

const isCalendarDay = (written: string): boolean => {
  const [year = 0, month = 0, day = 0] = written.split("-").map(Number);

  return Option.exists(
    DateTime.make({ day, month, year }),
    (midnight) => DateTime.getPartUtc(midnight, "day") === day
  );
};

export const CalendarDaySchema = Schema.String.check(
  Schema.isPattern(/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/u, {
    expected: "a day, as YYYY-MM-DD",
  }),
  // In JSON Schema, a day of the calendar is the `date` format; without a
  // JSON Schema of its own, this check would drop the description below.
  Schema.makeFilter(isCalendarDay, {
    expected: "a day on the calendar",
    toJsonSchema: () => ({ format: "date" }),
  })
).annotate({
  description:
    "A day on the calendar, as YYYY-MM-DD, in no particular time zone: the field that holds it says whose calendar.",
  identifier: "CalendarDay",
});

export type CalendarDay = typeof CalendarDaySchema.Type;

const CountSchema = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/**
 * The platforms Peal reads counts on so far: a post that went out on any
 * other has none. The server's list (src/analytics/domain/
 * counted-platforms.ts) is the source; a test keeps the two equal.
 */
export const countedPlatforms = [
  "mastodon",
  "bluesky",
  "tiktok",
  "youtube",
  "instagram",
  "pinterest",
  // Company pages only: a LinkedIn profile's posts have no counts.
  "linkedin",
  // Reactions, comments and shares; views once a Page grants its insights.
  "facebook",
  // Accounts that granted their insights.
  "threads",
  // On a server whose operator turned X reads on: X bills each one.
  "x",
] as const satisfies readonly Platform[];

const unknownCount = (what: string) =>
  Schema.NullOr(CountSchema).annotateKey({
    description: `${what}; null where the platform does not tell it, which is not zero.`,
  });

export const PostMetricsSchema = Schema.Struct({
  clicks: unknownCount("Clicks on the post"),
  impressions: unknownCount(
    "How many times the post was shown. Neither Mastodon nor Bluesky tells it"
  ),
  likes: CountSchema.annotateKey({
    description: "Likes: Mastodon's favourites, Pinterest's reactions.",
  }),
  quotes: unknownCount(
    "How many posts quote the post. Mastodon counts them from version 4.5"
  ),
  reach: unknownCount("How many accounts saw the post"),
  replies: CountSchema.annotateKey({ description: "Replies to the post." }),
  reposts: CountSchema.annotateKey({
    description: "Reposts: Mastodon's boosts, Pinterest's saves.",
  }),
  saves: unknownCount("Saves (bookmarks)"),
}).annotate({
  description:
    "A post's counts on its platform. A count the platform does not tell is null: unknown, never zero.",
  identifier: "PostMetrics",
});

export type PostMetrics = typeof PostMetricsSchema.Type;

/**
 * How many days after it went live Peal reads a post's counts. The
 * server's schedule (src/analytics/domain/collection-schedule.ts) is the
 * source; a test keeps the two equal.
 */
export const postCountsReadForDays = 30;

export const MetricsSnapshotSchema = Schema.Struct({
  collectedAt: InstantSchema.annotateKey({
    description: "When the counts were read, in UTC (ISO 8601).",
  }),
  metrics: PostMetricsSchema.annotateKey({
    description: "The counts as read then.",
  }),
}).annotate({
  description: "A post's counts as read at one moment.",
  identifier: "MetricsSnapshot",
});

export type MetricsSnapshot = typeof MetricsSnapshotSchema.Type;

const channelIdField = Schema.String.annotate({ format: "uuid" }).annotateKey({
  description: "The channel's id, as `channels.list` answers it.",
});

const permalinkField = Schema.NullOr(
  Schema.String.annotate({ format: "uri" })
).annotateKey({
  description:
    "The post's address on the platform; null when the platform gave none.",
});

const postIdField = Schema.String.annotate({ format: "uuid" }).annotateKey({
  description: "The post's id.",
});

const publishedAtField = InstantSchema.annotateKey({
  description: "When the post went live on the channel, in UTC (ISO 8601).",
});

const targetIdField = Schema.String.annotate({ format: "uuid" }).annotateKey({
  description:
    "The id of the post's target on the channel, as the post lists it in `targets`.",
});

const timeZoneField = Schema.String.annotateKey({
  description: "The IANA time zone the days run in, such as Europe/Paris.",
});

const rangeFrom = CalendarDaySchema.annotateKey({
  description: "The range's first day.",
});

const rangeTo = CalendarDaySchema.annotateKey({
  description: "The range's last day, included.",
});

export const TargetMetricsSchema = Schema.Struct({
  channelId: channelIdField,
  collecting: Schema.Boolean.annotateKey({
    description: `Whether its counts are still read: every hour for 48 hours after it went live, then every day until it is ${String(postCountsReadForDays)} days old.`,
  }),
  lastCollectedAt: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When its counts were read last, in UTC (ISO 8601); null when they were not read yet.",
  }),
  latest: Schema.NullOr(PostMetricsSchema).annotateKey({
    description: "Its counts as read last; null when they were not read yet.",
  }),
  permalink: permalinkField,
  publishedAt: publishedAtField,
  snapshots: Schema.Array(MetricsSnapshotSchema).annotateKey({
    description: "Every reading of its counts, oldest first.",
  }),
  targetId: targetIdField,
}).annotate({
  description: "A post on one of its channels, and its counts over time.",
  identifier: "TargetMetrics",
});

export type TargetMetrics = typeof TargetMetricsSchema.Type;

export const PostAnalyticsSchema = Schema.Struct({
  postId: postIdField,
  targets: Schema.Array(TargetMetricsSchema).annotateKey({
    description:
      "One entry per channel the post went live on, in the order it did. Empty while the post is not published, or its counts were not read yet.",
  }),
}).annotate({
  description: "What analytics read of a post, channel by channel.",
  identifier: "PostAnalytics",
});

export type PostAnalytics = typeof PostAnalyticsSchema.Type;

const addedUp = (what: string) =>
  CountSchema.annotateKey({
    description: `The posts' ${what}, added up.`,
  });

const addedUpOrNull = (what: string) =>
  Schema.NullOr(CountSchema).annotateKey({
    description: `The posts' ${what}, added up; null when no post had any.`,
  });

const postsCount = CountSchema.annotateKey({
  description:
    "How many posts went live, counting each channel a post went out on.",
});

const totals = {
  impressions: addedUpOrNull("impressions"),
  likes: addedUp("likes"),
  posts: postsCount,
  quotes: addedUpOrNull("quotes"),
  replies: addedUp("replies"),
  reposts: addedUp("reposts"),
};

export const MetricTotalsSchema = Schema.Struct(totals).annotate({
  description: "The latest counts of a range's posts, added up.",
  identifier: "MetricTotals",
});

export type MetricTotals = typeof MetricTotalsSchema.Type;

export const ChannelMetricsSchema = Schema.Struct({
  ...totals,
  channelId: channelIdField,
}).annotate({
  description: "The latest counts of a range's posts on one channel, added up.",
  identifier: "ChannelMetrics",
});

export type ChannelMetrics = typeof ChannelMetricsSchema.Type;

const gained = (what: string) =>
  Schema.Int.annotateKey({
    description: `The ${what} the range's posts gained that day; negative when more were taken back.`,
  });

const dayField = CalendarDaySchema.annotateKey({
  description: "The day, on the range's calendar.",
});

export const EngagementDaySchema = Schema.Struct({
  date: dayField,
  likes: gained("likes"),
  quotes: gained("quotes"),
  replies: gained("replies"),
  reposts: gained("reposts"),
}).annotate({
  description:
    "What a range's posts gained on one of its days: likes, reposts, replies and quotes. A count can go down, when people take a like back.",
  identifier: "EngagementDay",
});

export type EngagementDay = typeof EngagementDaySchema.Type;

const engagementField = CountSchema.annotateKey({
  description: "Likes, reposts, replies and quotes together.",
});

export const TopPostSchema = Schema.Struct({
  channelId: channelIdField,
  engagement: engagementField,
  metrics: PostMetricsSchema.annotateKey({
    description: "The post's latest counts on the channel.",
  }),
  permalink: permalinkField,
  postId: postIdField,
  publishedAt: publishedAtField,
  targetId: targetIdField,
}).annotate({
  description:
    "One of a range's posts that people did the most with, on one channel.",
  identifier: "TopPost",
});

export type TopPost = typeof TopPostSchema.Type;

export const AnalyticsSummarySchema = Schema.Struct({
  channels: Schema.Array(ChannelMetricsSchema).annotateKey({
    description: "The latest counts of the range's posts, by channel.",
  }),
  days: Schema.Array(EngagementDaySchema).annotateKey({
    description: "Every day of the range, in order.",
  }),
  from: rangeFrom,
  timeZone: timeZoneField,
  to: rangeTo,
  topPosts: Schema.Array(TopPostSchema).annotateKey({
    description: "The five posts of the range with the most engagement.",
  }),
  totals: MetricTotalsSchema.annotateKey({
    description: "The latest counts of all the range's posts, added up.",
  }),
}).annotate({
  description:
    "The workspace's posts published over a range of days, in a time zone: their latest counts, in all and by channel, what they gained each day, and the five people did the most with.",
  identifier: "AnalyticsSummary",
});

export type AnalyticsSummary = typeof AnalyticsSummarySchema.Type;

/** How many posts a dashboard ranks at most. */
export const maxTopPosts = 25;

/** The ranges a dashboard offers by a number of days, today included. */
export const dashboardPeriods = [7, 30, 90] as const;

export const DashboardTotalsSchema = Schema.Struct({
  clicks: addedUpOrNull("clicks"),
  engagement: engagementField,
  impressions: addedUpOrNull("impressions"),
  likes: addedUp("likes"),
  posts: postsCount,
  quotes: addedUpOrNull("quotes"),
  reach: addedUpOrNull("reach"),
  replies: addedUp("replies"),
  reposts: addedUp("reposts"),
  saves: addedUpOrNull("saves"),
}).annotate({
  description:
    "The latest counts of a range's posts, added up. Quotes, impressions, clicks, reach and saves are null when no post had any: unknown, never zero. Engagement is likes, reposts, replies and quotes together.",
  identifier: "DashboardTotals",
});

export type DashboardTotals = typeof DashboardTotalsSchema.Type;

export const FollowerChangeSchema = Schema.Struct({
  current: Schema.NullOr(CountSchema).annotateKey({
    description:
      "How many followers there were at the range's end; null where Peal has read none.",
  }),
  gained: Schema.NullOr(Schema.Int).annotateKey({
    description:
      "How many more followers than at the range's start, fewer when negative; null where Peal has read none.",
  }),
}).annotate({
  description:
    "Followers over a range: how many at its end, and how many more than at its start. `gained` counts from the first day Peal read the account when that is within the range, as Peal keeps followers from the day a channel is connected.",
  identifier: "FollowerChange",
});

export type FollowerChange = typeof FollowerChangeSchema.Type;

const comparison = {
  followers: FollowerChangeSchema.annotateKey({
    description: "Followers at the end of the range, and their change over it.",
  }),
  previousFollowers: FollowerChangeSchema.annotateKey({
    description:
      "Followers at the end of the range before, and their change over it.",
  }),
  // A platform's terms for developers may keep its numbers for less than
  // the range before goes back.
  previousKept: Schema.Boolean.annotate({
    description:
      "Whether the range before is still all kept. False when a platform's terms keep its numbers for less than the range before goes back (Pinterest 90 days, LinkedIn pages a year): previousTotals and previousFollowers then miss what was deleted, and no change against them should be shown.",
  }),
  previousTotals: DashboardTotalsSchema.annotateKey({
    description:
      "The totals of the posts published over the range before, of the same length.",
  }),
  totals: DashboardTotalsSchema.annotateKey({
    description: "The totals of the posts published over the range.",
  }),
};

export const ChannelDashboardSchema = Schema.Struct({
  ...comparison,
  channelId: channelIdField,
  platform: Schema.NullOr(PlatformSchema).annotateKey({
    description:
      "The channel's platform; null for a channel that left the workspace before Peal noted it.",
  }),
}).annotate({
  description: "A dashboard's numbers for one channel.",
  identifier: "ChannelDashboard",
});

export type ChannelDashboard = typeof ChannelDashboardSchema.Type;

export const PlatformDashboardSchema = Schema.Struct({
  ...comparison,
  platform: PlatformSchema.annotateKey({ description: "The platform." }),
}).annotate({
  description: "A dashboard's numbers for the channels of one platform.",
  identifier: "PlatformDashboard",
});

export type PlatformDashboard = typeof PlatformDashboardSchema.Type;

const accountDayCount = (what: string) =>
  Schema.NullOr(CountSchema).annotateKey({
    description: `${what}; null where no platform tells it.`,
  });

export const DashboardDaySchema = Schema.Struct({
  date: dayField,
  followers: Schema.NullOr(CountSchema).annotateKey({
    description:
      "The followers of the channels Peal had read by then, added up; null where it had read none.",
  }),
  likes: gained("likes"),
  quotes: gained("quotes"),
  reach: accountDayCount(
    "The reach the platforms counted for the accounts that UTC day"
  ),
  replies: gained("replies"),
  reposts: gained("reposts"),
  views: accountDayCount(
    "The views the platforms counted for the accounts that UTC day"
  ),
}).annotate({
  description:
    "One day of a dashboard: what the range's posts gained (a count can go down), the followers of the channels Peal had read by then, added up, and the views and reach the platforms counted for the accounts that day (a UTC day), null where none tells them.",
  identifier: "DashboardDay",
});

export type DashboardDay = typeof DashboardDaySchema.Type;

export const AnalyticsDashboardSchema = Schema.Struct({
  ...comparison,
  channels: Schema.Array(ChannelDashboardSchema).annotateKey({
    description: "The same numbers, by channel.",
  }),
  days: Schema.Array(DashboardDaySchema).annotateKey({
    description: "Every day of the range, in order.",
  }),
  from: rangeFrom,
  platforms: Schema.Array(PlatformDashboardSchema).annotateKey({
    description: "The same numbers, by platform.",
  }),
  previous: Schema.Struct({
    from: CalendarDaySchema.annotateKey({
      description: "The first day of the range before.",
    }),
    to: CalendarDaySchema.annotateKey({
      description: "The last day of the range before, included.",
    }),
  }).annotateKey({
    description:
      "The range before, of the same length, which the trend compares with.",
  }),
  timeZone: timeZoneField,
  to: rangeTo,
  topPosts: Schema.Array(TopPostSchema).annotateKey({
    description: `The posts with the most engagement, as many as \`topPosts\` asked: 5 unless said, ${String(maxTopPosts)} at most.`,
  }),
}).annotate({
  description:
    "A workspace's analytics over a range of days, in one answer: the range and the one before it, the totals and followers of each with what changed, the same by channel and by platform, each day, and the posts people did the most with.",
  identifier: "AnalyticsDashboard",
});

export type AnalyticsDashboard = typeof AnalyticsDashboardSchema.Type;

const channelDayCount = (what: string) =>
  Schema.NullOr(CountSchema).annotateKey({
    description: `${what}; null where the platform gives none, or on a day Peal read nothing.`,
  });

export const ChannelDaySchema = Schema.Struct({
  date: CalendarDaySchema.annotateKey({
    description:
      "The day: a UTC day, written under the range's calendar day of the same name.",
  }),
  followers: channelDayCount("The account's followers, as read that day"),
  following: channelDayCount(
    "How many accounts the account follows, as read that day"
  ),
  likes: gained("likes"),
  posts: channelDayCount("The account's posts, as read that day"),
  quotes: gained("quotes"),
  reach: channelDayCount("The reach the platform counted for the day"),
  replies: gained("replies"),
  reposts: gained("reposts"),
  views: channelDayCount("The views the platform counted for the day"),
}).annotate({
  description:
    "One day of a channel: its account as Peal read it that UTC day (followers, the accounts it follows, its posts), the views and reach its platform counted for the day, and what the channel's posts published in the range gained.",
  identifier: "ChannelDay",
});

export type ChannelDay = typeof ChannelDaySchema.Type;

export const ChannelSeriesSchema = Schema.Struct({
  channelId: channelIdField,
  days: Schema.Array(ChannelDaySchema).annotateKey({
    description: "Every day of the range, in order.",
  }),
  followers: FollowerChangeSchema.annotateKey({
    description:
      "The channel's followers at the end of the range, and their change over it.",
  }),
  from: rangeFrom,
  platform: Schema.NullOr(PlatformSchema).annotateKey({
    description:
      "The channel's platform; null for a channel that left the workspace before Peal noted it.",
  }),
  timeZone: timeZoneField,
  to: rangeTo,
  totals: DashboardTotalsSchema.annotateKey({
    description: "The totals of the channel's posts published over the range.",
  }),
}).annotate({
  description: "A channel's numbers day by day over a range.",
  identifier: "ChannelSeries",
});

export type ChannelSeries = typeof ChannelSeriesSchema.Type;

export const ExportKindSchema = Schema.Literals(["posts", "accounts"]).annotate(
  {
    description:
      "What an export lists: `posts`, each post published in the range on each channel with its latest counts; `accounts`, each channel's account day by day.",
    identifier: "AnalyticsExportKind",
  }
);

export type ExportKind = typeof ExportKindSchema.Type;

export const ExportFormatSchema = Schema.Literals(["csv", "json"]).annotate({
  description:
    "How an export is written: `csv`, RFC 4180 with a header line first; `json`, one JSON object a line (`application/x-ndjson`).",
  identifier: "AnalyticsExportFormat",
});

export type ExportFormat = typeof ExportFormatSchema.Type;

/** The columns of each kind of export, in the order a CSV writes them. */
export const exportColumns = {
  accounts: [
    "date",
    "channelId",
    "platform",
    "followers",
    "following",
    "posts",
    "views",
    "reach",
  ],
  posts: [
    "publishedAt",
    "postId",
    "targetId",
    "channelId",
    "platform",
    "permalink",
    "likes",
    "reposts",
    "replies",
    "quotes",
    "impressions",
    "clicks",
    "reach",
    "saves",
    "lastCollectedAt",
  ],
} as const satisfies Readonly<Record<ExportKind, readonly string[]>>;

const timeZoneParameter = Schema.String.annotate({
  description: "The IANA time zone the days run in, such as Europe/Paris.",
});

// A range of days: `days` for the last 7, 30 or 90 ending today in the
// zone, or `from` and `to`.
const range = {
  days: Schema.optionalKey(
    Schema.NumberFromString.pipe(
      Schema.decodeTo(Schema.Literals(dashboardPeriods))
    ).annotate({
      description:
        "The range as a number of days ending today in `timeZone`: 7, 30 or 90. Give it, or `from` and `to`.",
    })
  ),
  from: Schema.optionalKey(CalendarDaySchema).annotateKey({
    description:
      "The range's first day, YYYY-MM-DD, with `to`: at most 366 days, both included.",
  }),
  timeZone: timeZoneParameter,
  to: Schema.optionalKey(CalendarDaySchema).annotateKey({
    description: "The range's last day, YYYY-MM-DD, included.",
  }),
};

const rangeWords =
  "The range is `days` (7, 30 or 90: that many days ending today in `timeZone`), or `from` and `to`, both included and at most 366 days; `timeZone` is an IANA zone such as Europe/Paris.";

/** The days a reading of best times covers: the last 30, 90 or 180. */
export const bestTimesPeriods = [30, 90, 180] as const;

/** An hour with fewer posts than this has no median. */
export const bestTimesMinimumPostsPerHour = 3;

/** A channel with fewer posts than this in the range is not ranked. */
export const bestTimesMinimumPosts = 20;

/** How many hours `best` lists at most. */
export const bestTimesHours = 5;

/** A post younger than this many hours is left out: its counts still move. */
export const bestTimesSettlingHours = 48;

export const BestTimesHourSchema = Schema.Struct({
  hour: Schema.Int.check(
    Schema.isBetween({ maximum: 23, minimum: 0 })
  ).annotateKey({
    description: "The hour, from 0 to 23, in the reading's time zone.",
  }),
  median: Schema.NullOr(Schema.Number).annotateKey({
    description: `The median of what each of those posts was given: likes, reposts, replies and quotes together, those the platform gives. Null under ${String(bestTimesMinimumPostsPerHour)} posts in the hour, or when the range has too few posts to rank (\`enough\` false).`,
  }),
  posts: CountSchema.annotateKey({
    description: "How many of the channel's posts went live in that hour.",
  }),
  weekday: WeekdaySchema.annotateKey({
    description: "The weekday, in the reading's time zone.",
  }),
}).annotate({
  description:
    "A weekday and hour in the reading's time zone: how many of the channel's posts went live in it, and the median of what each was given.",
  identifier: "BestTimesHour",
});

export type BestTimesHour = typeof BestTimesHourSchema.Type;

export const BestTimesSchema = Schema.Struct({
  best: Schema.Array(BestTimesHourSchema).annotateKey({
    description: `The best hours, ${String(bestTimesHours)} at most, by median then by posts; empty when the range has too few posts.`,
  }),
  buckets: Schema.Array(BestTimesHourSchema).annotateKey({
    description: "Every weekday and hour with a post, by weekday then hour.",
  }),
  channelId: channelIdField,
  counted: Schema.Boolean.annotateKey({
    description:
      "Whether the platform gives any of likes, reposts, replies and quotes.",
  }),
  days: Schema.Int.annotateKey({
    description:
      "How many days were read: those asked, or fewer where the platform lets Peal keep less.",
  }),
  enough: Schema.Boolean.annotateKey({
    description: "Whether the range holds enough posts to rank its hours.",
  }),
  from: rangeFrom,
  minimumPosts: Schema.Int.annotateKey({
    description: "The fewest posts the range needs for its hours to be ranked.",
  }),
  minimumPostsPerHour: Schema.Int.annotateKey({
    description: "The fewest posts an hour needs to have a median.",
  }),
  platform: PlatformSchema.annotateKey({
    description: "The channel's platform.",
  }),
  posts: CountSchema.annotateKey({
    description: "How many posts were weighed.",
  }),
  recent: CountSchema.annotateKey({
    description: `How many posts were left out because they went live less than ${String(bestTimesSettlingHours)} hours ago.`,
  }),
  timeZone: timeZoneField,
  to: rangeTo,
}).annotate({
  description:
    "When one channel's posts did best over a range, by weekday and hour: a description of its past, never a prediction.",
  identifier: "BestTimes",
});

export type BestTimes = typeof BestTimesSchema.Type;

/** What a workspace's posts did on their platforms. */
export class AnalyticsApi extends HttpApiGroup.make("analytics")
  .add(
    HttpApiEndpoint.get("summary", "/summary", {
      error: [Forbidden, InvalidDateRange, InvalidTimeZone],
      headers: workspaceHeaders,

      query: {
        from: CalendarDaySchema.annotateKey({
          description:
            "The range's first day, YYYY-MM-DD: at most 366 days before `to`, both included.",
        }),
        timeZone: timeZoneParameter,
        to: CalendarDaySchema.annotateKey({
          description: "The range's last day, YYYY-MM-DD, included.",
        }),
      },
      success: AnalyticsSummarySchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Sums up the posts published from `from` to `to`, both included and at most 366 days, as days run in `timeZone` (an IANA zone such as Europe/Paris): their latest counts in all and by channel, what they gained each day, and the five with the most engagement (likes, reposts, replies and quotes). Counts are read from the platforms every hour for 48 hours after a post goes live, then every day until it is 30 days old. Needs analytics:read.",
        externalDocs: docsLink(
          "/guides/engage/analytics#api",
          "Analytics through the API"
        ),
        summary: "Summarize the workspace's analytics",
      })
    ),
    HttpApiEndpoint.get("dashboard", "/dashboard", {
      error: [Forbidden, InvalidDateRange, InvalidTimeZone],
      headers: workspaceHeaders,

      query: {
        ...range,
        topPosts: Schema.optionalKey(
          Schema.NumberFromString.pipe(
            Schema.decodeTo(
              Schema.Int.check(
                Schema.isBetween({ maximum: maxTopPosts, minimum: 0 })
              )
            )
          ).annotate({
            description: `How many posts to rank, from 0 to ${String(maxTopPosts)}. 5 when left out.`,
          })
        ),
      },
      success: AnalyticsDashboardSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Answers a workspace's analytics over a range in one call: the totals of the posts published in it and of those published in the range before, of the same length, so a client shows the trend; followers at the end of each and their change; the same by channel and by platform; each day's gains, followers and account views; and the \`topPosts\` (5 unless said, 25 at most) with the most engagement. ${rangeWords} Followers are kept from the day a channel is connected, read once a day; a number a platform does not give is null, never zero. Needs analytics:read.`,
        externalDocs: docsLink(
          "/guides/engage/analytics#api",
          "Analytics through the API"
        ),
        summary: "Get the workspace's analytics dashboard",
      })
    ),
    HttpApiEndpoint.get("channel", "/channels/:channelId", {
      error: [Forbidden, InvalidDateRange, InvalidTimeZone],
      headers: workspaceHeaders,
      params: {
        channelId: Schema.String.annotate({
          description: "The channel's id, as `channels.list` answers it.",
          format: "uuid",
        }),
      },
      query: range,
      success: ChannelSeriesSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Answers one channel's numbers day by day: its followers, the accounts it follows and its posts as read each UTC day, the views and reach its platform counted, and what its posts published in the range gained. ${rangeWords} A channel Peal has read nothing of answers days without numbers. Needs analytics:read.`,
        externalDocs: docsLink(
          "/guides/engage/analytics#api",
          "Analytics through the API"
        ),
        summary: "Get a channel's analytics over time",
      })
    ),
    HttpApiEndpoint.get("export", "/export", {
      error: [Forbidden, InvalidDateRange, InvalidTimeZone],
      headers: workspaceHeaders,

      query: {
        ...range,
        format: Schema.optionalKey(ExportFormatSchema).annotateKey({
          description:
            "How the file is written: `csv` (the default), RFC 4180 with a header line first, or `json`, one JSON object a line.",
        }),
        kind: ExportKindSchema.annotateKey({
          description:
            "What the file lists: `posts`, each post published in the range on each channel with its latest counts; `accounts`, each channel's account day by day.",
        }),
      },
      success: HttpApiSchema.StreamUint8Array({
        contentType: ["text/csv", "application/x-ndjson"],
      }),
    }).annotateMerge(
      OpenApi.annotations({
        description: `Streams the workspace's analytics as a file: \`kind=posts\` lists each post published in the range on each channel with its latest counts, \`kind=accounts\` each channel's account day by day. \`format=csv\` (the default) writes a header line then one line a row, as RFC 4180; \`format=json\` writes one JSON object a line (\`application/x-ndjson\`). A number a platform does not give is empty in CSV and null in JSON. ${rangeWords} Needs analytics:read.`,
        externalDocs: docsLink(
          "/guides/engage/analytics#api",
          "Analytics through the API"
        ),
        summary: "Export the workspace's analytics",
      })
    ),
    HttpApiEndpoint.get("bestTimes", "/best-times", {
      error: [Forbidden, ChannelNotFound, InvalidTimeZone],
      headers: workspaceHeaders,

      query: {
        channelId: Schema.String.annotate({
          description: "The channel's id, as `channels.list` answers it.",
          format: "uuid",
        }),
        days: Schema.optionalKey(
          Schema.NumberFromString.pipe(
            Schema.decodeTo(Schema.Literals(bestTimesPeriods))
          ).annotate({
            description:
              "How many days ending today to read: 30, 90 or 180. 90 when left out.",
          })
        ),
        timeZone: timeZoneParameter,
      },
      success: BestTimesSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Answers when one channel's posts did best, by weekday and hour as \`timeZone\` (an IANA zone) runs them, over the last \`days\` (30, 90 or 180, 90 unless given; fewer where the platform lets Peal keep less): for each hour, how many of its posts went live in it and the median of what each was given, likes, reposts, replies and quotes together, those the platform gives (\`counted\` is false where it gives none). It describes this channel's past and predicts nothing: counts of different platforms are never added, an hour with fewer than ${String(bestTimesMinimumPostsPerHour)} posts has no median, and a channel with fewer than ${String(bestTimesMinimumPosts)} posts in the range answers \`enough: false\` with no ranking. \`best\` lists at most ${String(bestTimesHours)} hours, by median then by posts. Posts younger than ${String(bestTimesSettlingHours)} hours are left out (\`recent\`), as are posts Peal deleted from the platform. Needs analytics:read.`,
        externalDocs: docsLink(
          "/guides/engage/analytics#best-times",
          "When posts did best"
        ),
        summary: "Get when a channel's posts did best",
      })
    ),
    HttpApiEndpoint.get("post", "/posts/:postId", {
      error: [Forbidden],
      headers: workspaceHeaders,
      params: {
        postId: Schema.String.annotate({
          description: "The post's id.",
          format: "uuid",
        }),
      },
      success: PostAnalyticsSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Answers with the counts of a post on each channel it went live on, over time. A post not published yet, or whose counts were not read yet, has no targets. Needs analytics:read.",
        externalDocs: docsLink(
          "/guides/engage/analytics#post",
          "A post's counts"
        ),
        summary: "Get a post's analytics",
      })
    )
  )
  .middleware(WorkspaceAccess)
  .middleware(Authentication)
  .prefix("/api/v1/analytics") {}
