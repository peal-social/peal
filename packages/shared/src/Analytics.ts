import * as Schema from "effect/Schema";
import {
  adCampaignMetadataFields,
  adResultFields,
  AttributionWindow,
  Iso4217Currency,
} from "./Ads.ts";
import {
  AdAccountId,
  AdCampaignId,
  AdId,
  AdSetId,
  PostId,
  ProfileId,
  SocialAccountId,
  WorkspaceId,
} from "./Ids.ts";
import { SocialPlatform } from "./Platforms.ts";

const NonNegInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const NullableNonNegInt = Schema.NullOr(NonNegInt);
const NullableNonNegFinite = Schema.NullOr(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)));

/** Strict organic vs. paid analytics scope tag — organic and paid rows are never summed. */
export const AnalyticsScope = Schema.Literals(["organic", "paid"]).annotate({
  description: "Analytics scope (`organic` or `paid`); organic and paid metrics are never blended.",
  identifier: "AnalyticsScope",
});
export type AnalyticsScope = typeof AnalyticsScope.Type;

export const AnalyticsGranularity = Schema.Literals(["day", "lifetime"]).annotate({
  description: "Time grain for a synced analytics snapshot (`day` or `lifetime`).",
  identifier: "AnalyticsGranularity",
});
export type AnalyticsGranularity = typeof AnalyticsGranularity.Type;

/** Canonical organic post metric snapshot using explicit `null` for structurally unavailable metrics. */
export const OrganicPostMetricSnapshot = Schema.Struct({
  avgWatchTimeMs: NullableNonNegInt,
  caption: Schema.optionalKey(
    Schema.NullOr(Schema.String).annotate({
      description: "Start of the post's text, or its title in Peal. `null` when there is none.",
    }),
  ),
  clicks: NullableNonNegInt,
  comments: NullableNonNegInt,
  completionRate: NullableNonNegFinite,
  connectionId: SocialAccountId,
  deltaSeq: Schema.optionalKey(NonNegInt),
  granularity: AnalyticsGranularity,
  impressions: NullableNonNegInt,
  isFinalized: Schema.Boolean,
  likes: NullableNonNegInt,
  organizationId: WorkspaceId,
  permalink: Schema.optionalKey(
    Schema.NullOr(Schema.String).annotate({
      description: "Address of the post on the network.",
    }),
  ),
  platform: SocialPlatform,
  platformPostId: Schema.NonEmptyString,
  postId: Schema.NullOr(PostId).annotate({
    description: "The Peal post this came from, or `null` for a post made outside Peal.",
  }),
  profileId: Schema.NullOr(ProfileId),
  publishedAt: Schema.optionalKey(
    Schema.DateTimeUtcFromString.annotate({
      description: "When the post went out on the network.",
    }),
  ),
  quotes: NullableNonNegInt,
  reach: NullableNonNegInt,
  saves: NullableNonNegInt,
  scope: Schema.Literal("organic"),
  shares: NullableNonNegInt,
  snapshotDate: Schema.NonEmptyString,
  syncedAt: Schema.DateTimeUtcFromString,
  views: NullableNonNegInt,
  watchTimeMs: NullableNonNegInt,
}).annotate({
  description:
    "Strictly organic post metric snapshot; unavailable platform metrics are always `null`, never coerced to `0`.",
  identifier: "OrganicPostMetricSnapshot",
});
export type OrganicPostMetricSnapshot = typeof OrganicPostMetricSnapshot.Type;

/** Canonical organic account-level metric snapshot. */
export const OrganicAccountMetricSnapshot = Schema.Struct({
  connectionId: SocialAccountId,
  deltaSeq: Schema.optionalKey(NonNegInt),
  followersCount: NullableNonNegInt,
  followersDelta: Schema.NullOr(Schema.Int),
  impressions: NullableNonNegInt,
  isFinalized: Schema.Boolean,
  organizationId: WorkspaceId,
  platform: SocialPlatform,
  profileId: Schema.NullOr(ProfileId),
  profileViews: NullableNonNegInt,
  reach: NullableNonNegInt,
  scope: Schema.Literal("organic"),
  snapshotDate: Schema.NonEmptyString,
  syncedAt: Schema.DateTimeUtcFromString,
  views: NullableNonNegInt,
  websiteClicks: NullableNonNegInt,
}).annotate({
  description:
    "Strictly organic account-level metric snapshot; unavailable platform metrics are always `null`.",
  identifier: "OrganicAccountMetricSnapshot",
});
export type OrganicAccountMetricSnapshot = typeof OrganicAccountMetricSnapshot.Type;

/** Canonical paid ad daily metric row (strictly separated from organic rows; joined only via `linkedPostId`). */
export const PaidAdDailyMetric = Schema.Struct({
  ...adCampaignMetadataFields,
  ...adResultFields,
  adAccountId: AdAccountId,
  adId: Schema.NullOr(AdId),
  adSetId: Schema.NullOr(AdSetId),
  attributionWindow: AttributionWindow,
  campaignId: AdCampaignId,
  clicks: NonNegInt,
  conversionAction: Schema.NonEmptyString,
  conversionValueMinorUnits: NullableNonNegInt,
  conversions: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  cpcMinorUnits: NullableNonNegInt,
  cpmMinorUnits: NullableNonNegInt,
  ctr: NullableNonNegFinite,
  currency: Iso4217Currency,
  day: Schema.NonEmptyString,
  deltaSeq: Schema.optionalKey(NonNegInt),
  impressions: NonNegInt,
  isFinalized: Schema.Boolean,
  linkedPostId: Schema.NullOr(PostId),
  nativeBoostPostRef: Schema.NullOr(Schema.String),
  network: Schema.Literals(["meta", "google", "tiktok", "x"]),
  organizationId: WorkspaceId,
  profileId: Schema.NullOr(ProfileId),
  reach: NullableNonNegInt,
  roas: NullableNonNegFinite,
  scope: Schema.Literal("paid"),
  spendMinorUnits: NonNegInt,
  syncedAt: Schema.DateTimeUtcFromString,
}).annotate({
  description:
    "Strictly paid ad daily metric row with explicit attribution window, ISO-4217 currency minor units, and optional organic post correlation.",
  identifier: "PaidAdDailyMetric",
});
export type PaidAdDailyMetric = typeof PaidAdDailyMetric.Type;

/** Incremental delta sync page returned by `GET /v1/analytics/delta`. */
export const AnalyticsDeltaPage = Schema.Struct({
  cursor: Schema.String,
  hasMore: Schema.Boolean,
  nextCursor: Schema.String,
  organicAccounts: Schema.Array(OrganicAccountMetricSnapshot),
  organicPosts: Schema.Array(OrganicPostMetricSnapshot),
  paidAds: Schema.Array(PaidAdDailyMetric),
  paidAdsIncluded: Schema.Boolean,
  strictSeparationInvariant: Schema.Literal("organic_and_paid_never_blended"),
}).annotate({
  description:
    "Cursor-based incremental analytics delta page strictly separating organic snapshots and paid ad metrics.",
  identifier: "AnalyticsDeltaPage",
});
export type AnalyticsDeltaPage = typeof AnalyticsDeltaPage.Type;
