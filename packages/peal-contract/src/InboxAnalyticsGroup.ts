import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { AnalyticsPeriodSchema } from "./AnalyticsGroup.ts";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  ConversationNotFound,
  InvalidCursor,
  InvalidDateRange,
  InvalidRequest,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";
import { ConversationStatusSchema } from "./MessagesGroup.ts";
import { nextCursor, pageQuery } from "./Page.ts";
import { InboxPlatformSchema } from "./platform.ts";

// Unified Inbox performance analytics (`/api/v1/analytics/inbox/*`): volume,
// day-by-hour activity heatmap, channel/platform source breakdown, response and
// resolution SLAs, top accounts, and per-conversation metrics. Read-only: never
// meters outbound messages or burns external platform API quotas.

export const defaultInboxAnalyticsConversationsPageSize = 30;
export const maxInboxAnalyticsConversationsPageSize = 100;
export const defaultTopAccountsLimit = 20;
export const maxTopAccountsLimit = 100;

const baseAnalyticsQuery = {
  from: Schema.optionalKey(
    CalendarDay.annotate({
      description:
        "First UTC calendar day included (`YYYY-MM-DD`). Defaults to 29 days before `to`.",
    }),
  ),
  to: Schema.optionalKey(
    CalendarDay.annotate({
      description: "Last UTC calendar day included (`YYYY-MM-DD`). Defaults to today in UTC.",
    }),
  ),
  socialAccountId: Schema.optionalKey(
    Schema.String.annotate({
      description: "Scope metrics to one connected social account.",
    }),
  ),
  platform: Schema.optionalKey(
    InboxPlatformSchema.annotate({
      description: "Scope metrics to one inbox platform.",
    }),
  ),
};

const timeZoneParam = Schema.optionalKey(
  Schema.String.annotate({
    description:
      "IANA time zone for bucketing days and hours (for example `America/New_York` or `Europe/Paris`). Defaults to `UTC`.",
  }),
);

export const InboxVolumeBucketSchema = Schema.Struct({
  date: Schema.String.annotate({
    description: "Calendar date (`YYYY-MM-DD`) in the requested time zone.",
  }),
  inbound: Schema.Int.annotate({ description: "Direct messages received from contacts." }),
  outbound: Schema.Int.annotate({
    description: "Direct messages sent by connected social accounts.",
  }),
  comments: Schema.Int.annotate({ description: "Public comments synced across posts and ads." }),
  reviews: Schema.Int.annotate({
    description: "Reviews synced across Google Business Profile and Facebook Pages.",
  }),
  mentions: Schema.Int.annotate({
    description: "Brand mentions and tags synced across social accounts.",
  }),
  total: Schema.Int.annotate({ description: "Combined inbox items for this date." }),
}).annotate({
  identifier: "InboxVolumeBucket",
  description: "Daily inbox activity counts across DMs, comments, reviews, and mentions.",
});

export const InboxVolumeTotalsSchema = Schema.Struct({
  inbound: Schema.Int,
  outbound: Schema.Int,
  comments: Schema.Int,
  reviews: Schema.Int,
  mentions: Schema.Int,
  total: Schema.Int,
}).annotate({
  identifier: "InboxVolumeTotals",
  description: "Total inbox activity counts over the requested date range.",
});

export const InboxVolumeResponseSchema = Schema.Struct({
  period: AnalyticsPeriodSchema,
  timeZone: Schema.String.annotate({ description: "IANA time zone used to bucket days." }),
  totals: InboxVolumeTotalsSchema,
  days: Schema.Array(InboxVolumeBucketSchema),
}).annotate({
  identifier: "InboxVolumeResponse",
  description: "Daily inbox volume breakdown across every unified inbox channel.",
});

export const InboxHeatmapCellSchema = Schema.Struct({
  dayOfWeek: Schema.Int.annotate({
    description: "Day of week in the requested time zone (`0` = Sunday .. `6` = Saturday).",
  }),
  hour: Schema.Int.annotate({ description: "Hour of day in the requested time zone (`0`..`23`)." }),
  count: Schema.Int.annotate({
    description: "Combined inbox items in this day-of-week × hour cell.",
  }),
  inbound: Schema.Int,
  outbound: Schema.Int,
  comments: Schema.Int,
  reviews: Schema.Int,
  mentions: Schema.Int,
}).annotate({
  identifier: "InboxHeatmapCell",
  description: "One cell of the 7 × 24 day-of-week by hour inbox activity heatmap.",
});

export const InboxHeatmapResponseSchema = Schema.Struct({
  period: AnalyticsPeriodSchema,
  timeZone: Schema.String.annotate({
    description: "IANA time zone used to compute weekday and hour buckets.",
  }),
  total: Schema.Int.annotate({
    description: "Total inbox items counted across all 168 heatmap cells.",
  }),
  cells: Schema.Array(InboxHeatmapCellSchema).annotate({
    description: "All 168 day-of-week × hour cells (`0..6` × `0..23`), ordered by day then hour.",
  }),
}).annotate({
  identifier: "InboxHeatmapResponse",
  description: "7 × 24 day-of-week by hour inbox activity heatmap.",
});

export const InboxSourceKindSchema = Schema.Literals([
  "dm",
  "comment",
  "review",
  "mention",
]).annotate({
  identifier: "InboxSourceKind",
  description: "Unified inbox channel category.",
});

export const InboxSourceKindRowSchema = Schema.Struct({
  kind: InboxSourceKindSchema,
  count: Schema.Int,
  share: Schema.Finite.annotate({ description: "Share of total inbox items (`0` to `1`)." }),
}).annotate({
  identifier: "InboxSourceKindRow",
  description: "Activity count and share for one inbox channel kind.",
});

export const InboxSourcePlatformRowSchema = Schema.Struct({
  platform: InboxPlatformSchema,
  inboundMessages: Schema.Int,
  outboundMessages: Schema.Int,
  comments: Schema.Int,
  reviews: Schema.Int,
  mentions: Schema.Int,
  total: Schema.Int,
  share: Schema.Finite.annotate({ description: "Share of total inbox items (`0` to `1`)." }),
}).annotate({
  identifier: "InboxSourcePlatformRow",
  description: "Activity counts and share for one platform across all inbox channels.",
});

export const InboxSourceBreakdownResponseSchema = Schema.Struct({
  period: AnalyticsPeriodSchema,
  total: Schema.Int,
  byKind: Schema.Array(InboxSourceKindRowSchema),
  byPlatform: Schema.Array(InboxSourcePlatformRowSchema),
}).annotate({
  identifier: "InboxSourceBreakdownResponse",
  description: "Inbox volume split by channel kind and platform.",
});

export const InboxResponseTimeResponseSchema = Schema.Struct({
  period: AnalyticsPeriodSchema,
  conversationsAnalyzed: Schema.Int.annotate({
    description: "Total conversations with activity in the requested period.",
  }),
  respondedCount: Schema.Int.annotate({
    description: "Conversations that received an outbound reply after their first inbound message.",
  }),
  medianFirstResponseSeconds: Schema.NullOr(Schema.Int).annotate({
    description:
      "Median seconds from first inbound message to first outbound reply, or null when no samples exist.",
  }),
  p95FirstResponseSeconds: Schema.NullOr(Schema.Int).annotate({
    description:
      "95th-percentile seconds from first inbound message to first outbound reply, or null when no samples exist.",
  }),
  avgFirstResponseSeconds: Schema.NullOr(Schema.Int).annotate({
    description:
      "Mean seconds from first inbound message to first outbound reply, or null when no samples exist.",
  }),
  resolvedCount: Schema.Int.annotate({
    description:
      "Archived conversations with an inbound message included in resolution time calculations.",
  }),
  medianResolutionSeconds: Schema.NullOr(Schema.Int).annotate({
    description:
      "Median seconds from first inbound message to resolution for archived conversations, or null when none exist.",
  }),
  p95ResolutionSeconds: Schema.NullOr(Schema.Int).annotate({
    description:
      "95th-percentile seconds from first inbound message to resolution, or null when none exist.",
  }),
  avgResolutionSeconds: Schema.NullOr(Schema.Int).annotate({
    description: "Mean seconds from first inbound message to resolution, or null when none exist.",
  }),
}).annotate({
  identifier: "InboxResponseTimeResponse",
  description: "First-response and resolution SLA metrics across workspace conversations.",
});

export const InboxTopAccountRowSchema = Schema.Struct({
  socialAccountId: Schema.String,
  platform: InboxPlatformSchema,
  inboundMessages: Schema.Int,
  outboundMessages: Schema.Int,
  comments: Schema.Int,
  reviews: Schema.Int,
  mentions: Schema.Int,
  total: Schema.Int,
  medianFirstResponseSeconds: Schema.NullOr(Schema.Int).annotate({
    description: "Median first-response time in seconds for this account's conversations, or null.",
  }),
}).annotate({
  identifier: "InboxTopAccountRow",
  description: "Inbox activity and median response time for one connected social account.",
});

export const InboxTopAccountsResponseSchema = Schema.Struct({
  period: AnalyticsPeriodSchema,
  items: Schema.Array(InboxTopAccountRowSchema),
}).annotate({
  identifier: "InboxTopAccountsResponse",
  description: "Connected social accounts ranked by total inbox activity volume.",
});

export const InboxConversationAnalyticsSchema = Schema.Struct({
  conversationId: Schema.String.annotate({
    description: "URL-safe public conversation identifier (`conv_...`).",
  }),
  socialAccountId: Schema.String,
  platform: InboxPlatformSchema,
  status: ConversationStatusSchema,
  inboundCount: Schema.Int,
  outboundCount: Schema.Int,
  totalMessages: Schema.Int,
  firstInboundAt: Schema.NullOr(Schema.DateTimeUtc),
  firstOutboundAt: Schema.NullOr(Schema.DateTimeUtc),
  firstResponseSeconds: Schema.NullOr(Schema.Int),
  resolutionSeconds: Schema.NullOr(Schema.Int),
  lastMessageAt: Schema.DateTimeUtc,
}).annotate({
  identifier: "InboxConversationAnalytics",
  description: "Non-PII response and message volume metrics for one conversation.",
});

export const InboxConversationAnalyticsDetailSchema = Schema.Struct({
  conversationId: Schema.String.annotate({
    description: "URL-safe public conversation identifier (`conv_...`).",
  }),
  socialAccountId: Schema.String,
  platform: InboxPlatformSchema,
  status: ConversationStatusSchema,
  inboundCount: Schema.Int,
  outboundCount: Schema.Int,
  totalMessages: Schema.Int,
  firstInboundAt: Schema.NullOr(Schema.DateTimeUtc),
  firstOutboundAt: Schema.NullOr(Schema.DateTimeUtc),
  firstResponseSeconds: Schema.NullOr(Schema.Int),
  resolutionSeconds: Schema.NullOr(Schema.Int),
  turnCount: Schema.Int.annotate({
    description: "Number of consecutive sender-direction turns in the conversation.",
  }),
  averageReplyGapSeconds: Schema.NullOr(Schema.Int).annotate({
    description: "Mean seconds between each customer message burst and the next reply, or null.",
  }),
  lastMessageAt: Schema.DateTimeUtc,
}).annotate({
  identifier: "InboxConversationAnalyticsDetail",
  description: "Detailed response, resolution, and turn metrics for a single conversation.",
});

export const InboxConversationAnalyticsPageSchema = Schema.Struct({
  period: AnalyticsPeriodSchema,
  items: Schema.Array(InboxConversationAnalyticsSchema),
  nextCursor,
}).annotate({
  identifier: "InboxConversationAnalyticsPage",
  description: "One page of per-conversation inbox performance metrics.",
});

export const InboxAnalyticsGroup = HttpApiGroup.make("inboxAnalytics")
  .add(
    HttpApiEndpoint.get("volume", "/api/v1/analytics/inbox/volume", {
      headers: workspaceHeaders,
      query: {
        ...baseAnalyticsQuery,
        timeZone: timeZoneParam,
      },
      success: InboxVolumeResponseSchema,
      error: [...workspaceErrors, InvalidDateRange, InvalidRequest],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Daily inbox volume across DMs, comments, reviews, and mentions",
        description:
          "Returns daily counts and period totals of inbound DMs, outbound DMs, comments, reviews, and mentions bucketed in the requested IANA time zone.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("heatmap", "/api/v1/analytics/inbox/heatmap", {
      headers: workspaceHeaders,
      query: {
        ...baseAnalyticsQuery,
        timeZone: timeZoneParam,
      },
      success: InboxHeatmapResponseSchema,
      error: [...workspaceErrors, InvalidDateRange, InvalidRequest],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "7 × 24 day-of-week by hour inbox activity heatmap",
        description:
          "Returns all 168 day-of-week (`0` = Sunday .. `6` = Saturday) by hour (`0`..`23`) inbox activity cells in the requested IANA time zone.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("sourceBreakdown", "/api/v1/analytics/inbox/source-breakdown", {
      headers: workspaceHeaders,
      query: baseAnalyticsQuery,
      success: InboxSourceBreakdownResponseSchema,
      error: [...workspaceErrors, InvalidDateRange],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Inbox volume breakdown by channel kind and platform",
        description:
          "Returns inbox volume totals and relative shares split by channel kind (`dm`, `comment`, `review`, `mention`) and by connected platform.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("responseTime", "/api/v1/analytics/inbox/response-time", {
      headers: workspaceHeaders,
      query: baseAnalyticsQuery,
      success: InboxResponseTimeResponseSchema,
      error: [...workspaceErrors, InvalidDateRange],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Median, p95, and average first-response and resolution times",
        description:
          "Returns first-response time (first inbound message to first outbound reply) and resolution time (first inbound message to resolution for archived conversations) percentiles across workspace conversations.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("topAccounts", "/api/v1/analytics/inbox/top-accounts", {
      headers: workspaceHeaders,
      query: {
        from: baseAnalyticsQuery.from,
        to: baseAnalyticsQuery.to,
        platform: baseAnalyticsQuery.platform,
        limit: Schema.optionalKey(
          Schema.FiniteFromString.check(
            Schema.isInt(),
            Schema.isGreaterThanOrEqualTo(1),
            Schema.isLessThanOrEqualTo(maxTopAccountsLimit),
          ).annotate({
            description: `Maximum number of accounts returned (1–${maxTopAccountsLimit}, default ${defaultTopAccountsLimit}).`,
          }),
        ),
      },
      success: InboxTopAccountsResponseSchema,
      error: [...workspaceErrors, InvalidDateRange],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Social accounts ranked by total inbox activity volume",
        description:
          "Returns connected social accounts ordered by combined inbox volume (DMs, comments, reviews, mentions) along with per-account median first-response seconds.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("conversations", "/api/v1/analytics/inbox/conversations", {
      headers: workspaceHeaders,
      query: {
        ...baseAnalyticsQuery,
        status: Schema.optionalKey(
          ConversationStatusSchema.annotate({
            description: "Filter conversations by lifecycle status (`active` or `archived`).",
          }),
        ),
        ...pageQuery(maxInboxAnalyticsConversationsPageSize),
      },
      success: InboxConversationAnalyticsPageSchema,
      error: [...workspaceErrors, InvalidDateRange, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Paginated per-conversation inbox performance metrics",
        description:
          "Returns cursor-paginated non-PII volume, first-response, and resolution metrics for workspace conversations active within the requested date range.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("conversation", "/api/v1/analytics/inbox/conversations/:conversationId", {
      headers: workspaceHeaders,
      params: {
        conversationId: Schema.String.annotate({
          description: "Public conversation identifier (`conv_...`).",
        }),
      },
      success: InboxConversationAnalyticsDetailSchema,
      error: [...workspaceErrors, ConversationNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Detailed performance metrics for one conversation",
        description:
          "Returns non-PII message counts, first-response time, resolution time, turn count, and average reply gap for a single conversation.",
      }),
    ),
  )
  .annotateMerge(
    OpenApi.annotations({
      description:
        "Support-desk performance analytics over unified inbox activity (DMs, comments, reviews, mentions): daily volume, 7 × 24 activity heatmap, source breakdown, first-response and resolution SLAs, top accounts, and per-conversation metrics. Requires `inbox:read` (and `messages:read` for conversation-level details); reads never consume outbound message quota.",
      externalDocs: docsLink("/peal-api/analytics#exports", "Inbox Analytics API"),
      override: tagLabel("Inbox analytics"),
    }),
  );
