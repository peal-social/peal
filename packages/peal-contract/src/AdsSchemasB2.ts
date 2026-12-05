import * as Schema from "effect/Schema";
import { AdCreativeSpecSchema, AdTreeMetricsSchema } from "./AdsSchemas.ts";
import { pageOf } from "./Page.ts";

export const maxCreativePageSize = 200;
export const defaultCreativePageSize = 50;

/** Supported breakdown dimensions for granular ads analytics and live insights. */
export const AdBreakdownDimensionSchema = Schema.Literals([
  "age",
  "gender",
  "country",
  "publisher_platform",
  "device_platform",
  "region",
]).annotate({
  identifier: "AdBreakdownDimension",
  description:
    "Demographic or placement breakdown dimension (`age`, `gender`, `country`, `publisher_platform`, `device_platform`, or `region`).",
});
export type AdBreakdownDimension = typeof AdBreakdownDimensionSchema.Type;

/** Ad preview placement format. */
export const AdPreviewFormatSchema = Schema.Literals([
  "DESKTOP_FEED_STANDARD",
  "MOBILE_FEED_STANDARD",
  "INSTAGRAM_STANDARD",
  "INSTAGRAM_STORY",
  "INSTAGRAM_REELS",
  "FACEBOOK_STORY_MOBILE",
  "RIGHT_COLUMN_STANDARD",
]).annotate({
  identifier: "AdPreviewFormat",
  description: "Ad placement format for rendering a preview.",
});
export type AdPreviewFormat = typeof AdPreviewFormatSchema.Type;

// --- Creatives, Images, Videos & Previews ----------------------------------

export const AdCreativeSchema = Schema.Struct({
  id: Schema.String,
  adAccountId: Schema.String,
  name: Schema.String,
  title: Schema.NullOr(Schema.String),
  body: Schema.NullOr(Schema.String),
  callToAction: Schema.NullOr(Schema.String),
  destinationUrl: Schema.NullOr(Schema.String),
  imageHash: Schema.NullOr(Schema.String),
  imageUrl: Schema.NullOr(Schema.String),
  videoId: Schema.NullOr(Schema.String),
  thumbnailUrl: Schema.NullOr(Schema.String),
  status: Schema.NullOr(Schema.String),
}).annotate({
  identifier: "AdCreative",
  description: "An ad creative on a connected ad account.",
});
export type AdCreative = typeof AdCreativeSchema.Type;

export const AdCreativePageSchema = pageOf(AdCreativeSchema, "AdCreativePage");

export const CreateAdCreativeSchema = Schema.Struct({
  adAccountId: Schema.String,
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255)),
  creative: AdCreativeSpecSchema,
}).annotate({
  identifier: "CreateAdCreative",
  description: "Create a reusable ad creative on a connected ad account.",
});
export type CreateAdCreative = typeof CreateAdCreativeSchema.Type;

export const UpdateAdCreativeSchema = Schema.Struct({
  adAccountId: Schema.String,
  name: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255))),
  status: Schema.optionalKey(Schema.Literals(["active", "deleted"])),
}).annotate({
  identifier: "UpdateAdCreative",
  description: "Update mutable fields of an existing ad creative.",
});
export type UpdateAdCreative = typeof UpdateAdCreativeSchema.Type;

export const AdImageSchema = Schema.Struct({
  hash: Schema.String,
  adAccountId: Schema.String,
  name: Schema.NullOr(Schema.String),
  url: Schema.NullOr(Schema.String),
  width: Schema.NullOr(Schema.Int),
  height: Schema.NullOr(Schema.Int),
  createdAt: Schema.NullOr(Schema.DateTimeUtc),
}).annotate({
  identifier: "AdImage",
  description: "An uploaded image asset in the ad account's media library.",
});
export type AdImage = typeof AdImageSchema.Type;

export const AdImagePageSchema = pageOf(AdImageSchema, "AdImagePage");

export const UploadAdImageSchema = Schema.Struct({
  adAccountId: Schema.String,
  name: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255))),
  bytesBase64: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1))),
  sourceUrl: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2048))),
}).annotate({
  identifier: "UploadAdImage",
  description: "Upload an image to the ad account's library from base64 bytes or a source URL.",
});
export type UploadAdImage = typeof UploadAdImageSchema.Type;

export const AdVideoSchema = Schema.Struct({
  id: Schema.String,
  adAccountId: Schema.String,
  title: Schema.NullOr(Schema.String),
  description: Schema.NullOr(Schema.String),
  lengthSeconds: Schema.NullOr(Schema.Number),
  thumbnailUrl: Schema.NullOr(Schema.String),
  status: Schema.NullOr(Schema.String),
  createdAt: Schema.NullOr(Schema.DateTimeUtc),
}).annotate({
  identifier: "AdVideo",
  description: "An uploaded video asset in the ad account's media library.",
});
export type AdVideo = typeof AdVideoSchema.Type;

export const AdVideoPageSchema = pageOf(AdVideoSchema, "AdVideoPage");

export const UploadAdVideoSchema = Schema.Struct({
  adAccountId: Schema.String,
  fileUrl: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2048)),
  title: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255))),
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2000))),
}).annotate({
  identifier: "UploadAdVideo",
  description: "Upload a video to the ad account's library from a media URL.",
});
export type UploadAdVideo = typeof UploadAdVideoSchema.Type;

export const GenerateAdPreviewSchema = Schema.Struct({
  adAccountId: Schema.String,
  format: AdPreviewFormatSchema,
  creative: AdCreativeSpecSchema,
}).annotate({
  identifier: "GenerateAdPreview",
  description: "Render a placement preview for a creative specification.",
});
export type GenerateAdPreview = typeof GenerateAdPreviewSchema.Type;

export const AdPreviewSchema = Schema.Struct({
  format: Schema.String,
  iframeHtml: Schema.NullOr(Schema.String),
  previewUrl: Schema.NullOr(Schema.String),
}).annotate({
  identifier: "AdPreview",
  description: "Rendered ad preview markup or shareable URL for the requested format.",
});
export type AdPreview = typeof AdPreviewSchema.Type;

// --- Granular Insights, Breakdowns, Performance, Timeline & Async Reports ---

export const AdInsightRowSchema = Schema.Struct({
  objectId: Schema.NullOr(Schema.String),
  objectName: Schema.NullOr(Schema.String),
  day: Schema.NullOr(Schema.String),
  spend: Schema.Int,
  impressions: Schema.Int,
  reach: Schema.NullOr(Schema.Int),
  clicks: Schema.Int,
  results: Schema.NullOr(Schema.Int),
  ctr: Schema.NullOr(Schema.Number),
  cpc: Schema.NullOr(Schema.Int),
  cpm: Schema.NullOr(Schema.Int),
  breakdowns: Schema.Record(Schema.String, Schema.String),
}).annotate({
  identifier: "AdInsightRow",
  description: "One row of granular ad insights, optionally segmented by breakdowns and date.",
});
export type AdInsightRow = typeof AdInsightRowSchema.Type;

export const AdAnalyticsSchema = Schema.Struct({
  adAccountId: Schema.String,
  objectKind: Schema.Literals(["account", "campaign", "adSet", "ad"]),
  objectId: Schema.String,
  currency: Schema.String,
  since: Schema.String,
  until: Schema.String,
  breakdowns: Schema.Array(AdBreakdownDimensionSchema),
  totals: AdTreeMetricsSchema,
  rows: Schema.Array(AdInsightRowSchema),
}).annotate({
  identifier: "AdAnalytics",
  description: "Granular analytics with optional demographic or placement breakdowns.",
});
export type AdAnalytics = typeof AdAnalyticsSchema.Type;

export const AdsPerformanceSchema = Schema.Struct({
  adAccountId: Schema.String,
  currency: Schema.String,
  since: Schema.String,
  until: Schema.String,
  compareSince: Schema.NullOr(Schema.String),
  compareUntil: Schema.NullOr(Schema.String),
  totals: AdTreeMetricsSchema,
  comparison: Schema.NullOr(AdTreeMetricsSchema),
  activeCampaigns: Schema.Int,
  topCampaigns: Schema.Array(
    Schema.Struct({
      campaignId: Schema.String,
      name: Schema.String,
      status: Schema.String,
      metrics: AdTreeMetricsSchema,
    }),
  ),
}).annotate({
  identifier: "AdsPerformance",
  description: "Account-wide KPI performance summary with top campaigns and optional comparison.",
});
export type AdsPerformance = typeof AdsPerformanceSchema.Type;

export const AdsTimelinePointSchema = Schema.Struct({
  period: Schema.String,
  metrics: AdTreeMetricsSchema,
}).annotate({
  identifier: "AdsTimelinePoint",
  description: "One time-series bucket (day, week, or month) of ad performance.",
});

export const AdsTimelineSchema = Schema.Struct({
  adAccountId: Schema.String,
  currency: Schema.String,
  since: Schema.String,
  until: Schema.String,
  granularity: Schema.Literals(["day", "week", "month"]),
  points: Schema.Array(AdsTimelinePointSchema),
  totals: AdTreeMetricsSchema,
}).annotate({
  identifier: "AdsTimeline",
  description: "Chronological ad spend and performance time series.",
});
export type AdsTimeline = typeof AdsTimelineSchema.Type;

export const AdsInsightsQueryResultSchema = Schema.Struct({
  adAccountId: Schema.String,
  level: Schema.Literals(["account", "campaign", "adSet", "ad"]),
  currency: Schema.String,
  since: Schema.String,
  until: Schema.String,
  breakdowns: Schema.Array(AdBreakdownDimensionSchema),
  rows: Schema.Array(AdInsightRowSchema),
}).annotate({
  identifier: "AdsInsightsQueryResult",
  description: "Live insights query answer from the ad network.",
});
export type AdsInsightsQueryResult = typeof AdsInsightsQueryResultSchema.Type;

export const CreateAdsReportSchema = Schema.Struct({
  adAccountId: Schema.String,
  level: Schema.Literals(["account", "campaign", "adSet", "ad"]),
  since: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u)),
  until: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u)),
  breakdowns: AdBreakdownDimensionSchema.pipe(Schema.Array, Schema.optionalKey),
  timeIncrement: Schema.optionalKey(Schema.Literals(["1", "all_days", "monthly"])),
}).annotate({
  identifier: "CreateAdsReport",
  description: "Start an asynchronous ad insights report job at the ad network.",
});
export type CreateAdsReport = typeof CreateAdsReportSchema.Type;

export const AdsReportSchema = Schema.Struct({
  reportId: Schema.String,
  adAccountId: Schema.String,
  status: Schema.Literals(["pending", "running", "completed", "failed"]),
  percentComplete: Schema.Int,
  rows: Schema.Array(AdInsightRowSchema),
}).annotate({
  identifier: "AdsReport",
  description: "Status and (when completed) rows of an asynchronous ad insights report.",
});
export type AdsReport = typeof AdsReportSchema.Type;

// --- Staged Changes (Safe Human-in-the-Loop Review for AI Agents) ----------

export const StagedChangeKindSchema = Schema.Literals([
  "createStandaloneAd",
  "createCampaign",
  "updateCampaign",
  "setCampaignStatus",
  "createAdSet",
  "updateAdSet",
  "setAdSetStatus",
  "updateAd",
  "setAdStatus",
]).annotate({
  identifier: "StagedChangeKind",
  description: "Kind of ad mutation held in a staged change awaiting human confirmation.",
});
export type StagedChangeKind = typeof StagedChangeKindSchema.Type;

export const StagedChangeStatusSchema = Schema.Literals([
  "pending",
  "confirmed",
  "unconfirmed",
  "failed",
  "discarded",
]).annotate({
  identifier: "StagedChangeStatus",
  description: "Lifecycle status of a staged change.",
});
export type StagedChangeStatus = typeof StagedChangeStatusSchema.Type;

export const StagedChangeSchema = Schema.Struct({
  id: Schema.String,
  adAccountId: Schema.String,
  kind: StagedChangeKindSchema,
  targetId: Schema.NullOr(Schema.String),
  summary: Schema.String,
  payload: Schema.Record(Schema.String, Schema.Unknown),
  estimatedSpend: Schema.NullOr(Schema.Int),
  currency: Schema.NullOr(Schema.String),
  status: StagedChangeStatusSchema,
  resultObjectId: Schema.NullOr(Schema.String),
  failureCode: Schema.NullOr(Schema.String),
  createdBy: Schema.String,
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
  confirmedAt: Schema.NullOr(Schema.DateTimeUtc),
}).annotate({
  identifier: "StagedChange",
  description:
    "A proposed ad mutation staged for human-in-the-loop review before committing spend or touching the ad network.",
});
export type StagedChange = typeof StagedChangeSchema.Type;

export const StagedChangeListSchema = Schema.Struct({
  items: Schema.Array(StagedChangeSchema),
}).annotate({
  identifier: "StagedChangeList",
  description: "Staged ad changes in the workspace.",
});

export const CreateStagedChangeSchema = Schema.Struct({
  adAccountId: Schema.String,
  kind: StagedChangeKindSchema,
  targetId: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  summary: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500)),
  payload: Schema.Record(Schema.String, Schema.Unknown),
  estimatedSpend: Schema.Int.check(
    Schema.isBetween({ minimum: 0, maximum: 1_000_000_000_000 }),
  ).pipe(Schema.NullOr, Schema.optionalKey),
  currency: Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u)).pipe(
    Schema.NullOr,
    Schema.optionalKey,
  ),
}).annotate({
  identifier: "CreateStagedChange",
  description:
    "Stage a proposed ad change for human review without committing spend or calling the ad network.",
});
export type CreateStagedChange = typeof CreateStagedChangeSchema.Type;

export const UpdateStagedChangeSchema = Schema.Struct({
  summary: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500))),
  payload: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  estimatedSpend: Schema.Int.check(
    Schema.isBetween({ minimum: 0, maximum: 1_000_000_000_000 }),
  ).pipe(Schema.NullOr, Schema.optionalKey),
}).annotate({
  identifier: "UpdateStagedChange",
  description:
    "Edit a pending staged change's summary, payload, or spend estimate before confirmation.",
});
export type UpdateStagedChange = typeof UpdateStagedChangeSchema.Type;
