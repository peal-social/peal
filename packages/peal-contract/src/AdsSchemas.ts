import * as Schema from "effect/Schema";
import { pageOf } from "./Page.ts";

/** Maximum items in a bulk status update call. */
export const maxBulkStatusIds = 50;
/** Maximum page size for ad sets and ads listings. */
export const maxAdSetPageSize = 200;
export const defaultAdSetPageSize = 50;
export const maxAdPageSize = 200;
export const defaultAdPageSize = 50;

/** Normalized lifecycle status for campaigns, ad sets, and ads. */
export const AdEntityStatusSchema = Schema.Literals([
  "active",
  "paused",
  "inReview",
  "rejected",
  "completed",
  "archived",
  "deleted",
  "unconfirmed",
  "other",
]).annotate({
  identifier: "AdEntityStatus",
  description:
    "Normalized lifecycle status for a campaign, ad set, or ad (`unconfirmed` when an activation's answer was lost and a human must verify).",
});
export type AdEntityStatus = typeof AdEntityStatusSchema.Type;

/** Target status accepted by status transition endpoints. */
export const AdWritableStatusSchema = Schema.Literals(["active", "paused", "archived"]).annotate({
  identifier: "AdWritableStatus",
  description: "Desired status for a campaign, ad set, or ad (`active`, `paused`, or `archived`).",
});
export type AdWritableStatus = typeof AdWritableStatusSchema.Type;

/** Normalized campaign objective across ad networks. */
export const AdObjectiveSchema = Schema.Literals([
  "awareness",
  "traffic",
  "engagement",
  "leads",
  "appPromotion",
  "sales",
  "videoViews",
  "messages",
  "calls",
]).annotate({
  identifier: "AdObjective",
  description:
    "Campaign objective (`awareness`, `traffic`, `engagement`, `leads`, `appPromotion`, `sales`, `videoViews`, `messages`, or `calls`).",
});
export type AdObjective = typeof AdObjectiveSchema.Type;

/** Normalized optimization goal for an ad set. */
export const AdOptimizationGoalSchema = Schema.Literals([
  "impressions",
  "reach",
  "linkClicks",
  "landingPageViews",
  "postEngagement",
  "leadGeneration",
  "conversions",
  "videoViews",
  "conversations",
  "qualityCall",
  "appInstalls",
]).annotate({
  identifier: "AdOptimizationGoal",
  description: "What delivery optimizes for on an ad set.",
});
export type AdOptimizationGoal = typeof AdOptimizationGoalSchema.Type;

/** Normalized bid strategy for an ad set or campaign. */
export const AdBidStrategySchema = Schema.Literals([
  "lowestCost",
  "costCap",
  "bidCap",
  "targetRoas",
  "manualCpc",
]).annotate({
  identifier: "AdBidStrategy",
  description: "Bidding strategy for an ad set or campaign.",
});
export type AdBidStrategy = typeof AdBidStrategySchema.Type;

/** Reusable budget specification in integer minor units of the account's currency. */
export const AdBudgetInputSchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("daily"),
    amount: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000_000_000 })),
  }),
  Schema.Struct({
    type: Schema.Literal("lifetime"),
    amount: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000_000_000 })),
  }),
]).annotate({
  identifier: "AdBudgetInput",
  description: "Daily or lifetime budget in integer minor units of the account's currency.",
});
export type AdBudgetInput = typeof AdBudgetInputSchema.Type;

/** Extended audience targeting specification for standalone ads and ad sets. */
export const AdTargetingSpecSchema = Schema.Struct({
  countries: Schema.Array(Schema.String.check(Schema.isPattern(/^[A-Z]{2}$/u))).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(25),
  ),
  ageMin: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 18, maximum: 65 }))),
  ageMax: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 18, maximum: 65 }))),
  genders: Schema.Literals(["all", "male", "female"]).pipe(Schema.Array, Schema.optionalKey),
  locales: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(50))),
  interestIds: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(200))),
  behaviorIds: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(200))),
  customAudienceIds: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(100))),
  excludedCustomAudienceIds: Schema.optionalKey(
    Schema.Array(Schema.String).check(Schema.isMaxLength(100)),
  ),
  publisherPlatforms: Schema.Literals([
    "facebook",
    "instagram",
    "audience_network",
    "messenger",
    "search",
    "display",
    "youtube",
    "linkedin",
    "tiktok",
    "pinterest",
    "x",
    "reddit",
    "snapchat",
    "microsoft",
  ]).pipe(Schema.Array, Schema.optionalKey),
  devicePlatforms: Schema.Literals(["mobile", "desktop"]).pipe(Schema.Array, Schema.optionalKey),
  keywords: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(200))),
  negativeKeywords: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(200))),
  communities: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(100))),
  jobTitles: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(100))),
  industries: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(100))),
  companySizes: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(20))),
  seniorities: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(20))),
}).annotate({
  identifier: "AdTargetingSpec",
  description:
    "Cross-network audience targeting: countries, age bounds, genders, interests, custom audiences, placements, keywords, communities, and B2B firmographics.",
});
export type AdTargetingSpec = typeof AdTargetingSpecSchema.Type;

/** Inline or referenced creative specification for standalone ads and ad creation. */
export const AdCreativeSpecSchema = Schema.Struct({
  creativeId: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255))),
  headline: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255))),
  primaryText: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4000)),
  ),
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1000))),
  callToAction: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
  destinationUrl: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2048))),
  imageHash: Schema.optionalKey(Schema.String),
  imageUrl: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2048))),
  videoId: Schema.optionalKey(Schema.String),
  pageId: Schema.optionalKey(Schema.String),
  instagramAccountId: Schema.optionalKey(Schema.String),
  postId: Schema.optionalKey(Schema.String),
  leadFormId: Schema.optionalKey(Schema.String),
  phoneNumber: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(32))),
  messagingChannel: Schema.optionalKey(
    Schema.Literals(["whatsapp", "messenger", "instagram_direct"]),
  ),
}).annotate({
  identifier: "AdCreativeSpec",
  description:
    "Reference an existing `creativeId` or supply inline copy, media, CTA, and destination.",
});
export type AdCreativeSpec = typeof AdCreativeSpecSchema.Type;

/** Request body for `POST /api/v1/ads/create`: builds campaign + ad set + ad atomically under Ceiling. */
export const CreateStandaloneAdSchema = Schema.Struct({
  adAccountId: Schema.String.annotate({
    description: "Connected ad account id (`<network>:<id>@<workspaceId>`).",
  }),
  commitmentId: Schema.optionalKey(
    Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,64}$/u)).annotate({
      description:
        "Optional caller-chosen commitment id. Derived from `Idempotency-Key` or generated fresh when omitted.",
    }),
  ),
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255)).annotate({
    description: "Name applied to the created campaign, ad set, and ad.",
  }),
  objective: AdObjectiveSchema,
  optimizationGoal: Schema.optionalKey(AdOptimizationGoalSchema),
  bidStrategy: Schema.optionalKey(AdBidStrategySchema),
  bidAmount: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000_000_000 })),
  ),
  budget: AdBudgetInputSchema,
  currency: Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u)),
  startsAt: Schema.DateTimeUtc.pipe(Schema.NullOr, Schema.optionalKey),
  endsAt: Schema.DateTimeUtc,
  targeting: AdTargetingSpecSchema,
  creative: AdCreativeSpecSchema,
  specialAdCategory: Schema.optionalKey(
    Schema.Literals([
      "none",
      "housing",
      "employment",
      "financialProductsServices",
      "issuesElectionsPolitics",
    ]),
  ),
  beneficiary: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)).pipe(
    Schema.NullOr,
    Schema.optionalKey,
  ),
  payer: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)).pipe(
    Schema.NullOr,
    Schema.optionalKey,
  ),
  activate: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "Defaults to `false` (created `PAUSED`). When `true`, enables innermost-out (ad -> ad set -> campaign) after ceiling admission.",
    }),
  ),
  validateOnly: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "When `true`, validates permissions, ceiling, currency, `managedAds` allowance, and rules without writing to the network or committing spend.",
    }),
  ),
}).annotate({
  identifier: "CreateStandaloneAd",
  description:
    "Atomically creates a standalone campaign, ad set, and ad under the ad account's monthly spending ceiling.",
});
export type CreateStandaloneAd = typeof CreateStandaloneAdSchema.Type;

/** Result of `POST /api/v1/ads/create`. */
export const StandaloneAdResultSchema = Schema.Struct({
  dryRun: Schema.Boolean,
  status: Schema.Literals(["paused", "active", "unconfirmed", "failed"]),
  commitmentId: Schema.String,
  adAccountId: Schema.String,
  campaignId: Schema.NullOr(Schema.String),
  adSetId: Schema.NullOr(Schema.String),
  adId: Schema.NullOr(Schema.String),
  creativeId: Schema.NullOr(Schema.String),
  committed: Schema.Int,
  currency: Schema.String,
  months: Schema.Array(Schema.String),
  startsAt: Schema.DateTimeUtc,
  endsAt: Schema.DateTimeUtc,
}).annotate({
  identifier: "StandaloneAdResult",
  description: "Created hierarchy ids, ceiling commitment, and status (or dry-run validation).",
});
export type StandaloneAdResult = typeof StandaloneAdResultSchema.Type;

// --- Campaigns CRUD --------------------------------------------------------

/** Detailed campaign representation returned by campaign CRUD endpoints. */
export const AdCampaignDetailsSchema = Schema.Struct({
  id: Schema.String,
  adAccountId: Schema.String,
  name: Schema.String,
  status: AdEntityStatusSchema,
  objective: Schema.NullOr(Schema.String),
  buyingType: Schema.NullOr(Schema.String),
  dailyBudget: Schema.NullOr(Schema.Int),
  lifetimeBudget: Schema.NullOr(Schema.Int),
  spendCap: Schema.NullOr(Schema.Int),
  currency: Schema.String,
  createdAt: Schema.NullOr(Schema.DateTimeUtc),
  updatedAt: Schema.NullOr(Schema.DateTimeUtc),
}).annotate({
  identifier: "AdCampaignDetails",
  description: "Full details of one campaign on a connected ad account.",
});
export type AdCampaignDetails = typeof AdCampaignDetailsSchema.Type;

/** Request body to create a standalone campaign (defaults to `PAUSED`). */
export const CreateCampaignSchema = Schema.Struct({
  adAccountId: Schema.String,
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255)),
  objective: AdObjectiveSchema,
  status: Schema.optionalKey(Schema.Literals(["paused", "active"])),
  budget: Schema.optionalKey(AdBudgetInputSchema),
  currency: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u))),
  startsAt: Schema.DateTimeUtc.pipe(Schema.NullOr, Schema.optionalKey),
  endsAt: Schema.optionalKey(Schema.DateTimeUtc),
  targeting: Schema.optionalKey(AdTargetingSpecSchema),
  spendCap: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000_000_000 })),
  ),
  specialAdCategory: Schema.optionalKey(
    Schema.Literals([
      "none",
      "housing",
      "employment",
      "financialProductsServices",
      "issuesElectionsPolitics",
    ]),
  ),
  beneficiary: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)).pipe(
    Schema.NullOr,
    Schema.optionalKey,
  ),
  payer: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)).pipe(
    Schema.NullOr,
    Schema.optionalKey,
  ),
}).annotate({
  identifier: "CreateCampaign",
  description: "Create a campaign on a connected ad account (defaults to `paused`).",
});
export type CreateCampaign = typeof CreateCampaignSchema.Type;

/** Request body to update an existing campaign. */
export const UpdateCampaignSchema = Schema.Struct({
  adAccountId: Schema.String,
  name: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255))),
  budget: Schema.optionalKey(AdBudgetInputSchema),
  currency: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u))),
  spendCap: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000_000_000 })).pipe(
    Schema.NullOr,
    Schema.optionalKey,
  ),
  endsAt: Schema.optionalKey(Schema.DateTimeUtc),
  targeting: Schema.optionalKey(AdTargetingSpecSchema),
  beneficiary: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)).pipe(
    Schema.NullOr,
    Schema.optionalKey,
  ),
  payer: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)).pipe(
    Schema.NullOr,
    Schema.optionalKey,
  ),
}).annotate({
  identifier: "UpdateCampaign",
  description: "Update mutable fields of an existing campaign.",
});
export type UpdateCampaign = typeof UpdateCampaignSchema.Type;

/** Request body to transition a campaign, ad set, or ad's status. */
export const SetAdStatusSchema = Schema.Struct({
  adAccountId: Schema.String,
  status: AdWritableStatusSchema,
}).annotate({
  identifier: "SetAdStatus",
  description: "Transition a campaign, ad set, or ad to `active`, `paused`, or `archived`.",
});
export type SetAdStatus = typeof SetAdStatusSchema.Type;

/** Request body for `POST /api/v1/ads/campaigns/bulk-status`. */
export const BulkCampaignStatusSchema = Schema.Struct({
  adAccountId: Schema.String,
  campaignIds: Schema.Array(Schema.String).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(maxBulkStatusIds),
  ),
  status: AdWritableStatusSchema,
}).annotate({
  identifier: "BulkCampaignStatus",
  description: `Transition up to ${maxBulkStatusIds} campaigns on one ad account in sequence through its gate.`,
});
export type BulkCampaignStatus = typeof BulkCampaignStatusSchema.Type;

/** One outcome item in a bulk status update response. */
export const BulkCampaignStatusItemSchema = Schema.Struct({
  campaignId: Schema.String,
  status: AdEntityStatusSchema,
  ok: Schema.Boolean,
  errorCode: Schema.NullOr(Schema.String),
}).annotate({
  identifier: "BulkCampaignStatusItem",
  description: "Per-campaign result of a bulk status update (coded error only on failure).",
});

export const BulkCampaignStatusResultSchema = Schema.Struct({
  results: Schema.Array(BulkCampaignStatusItemSchema),
}).annotate({
  identifier: "BulkCampaignStatusResult",
  description: "Ordered per-campaign outcomes of a bulk status update.",
});
export type BulkCampaignStatusResult = typeof BulkCampaignStatusResultSchema.Type;

/** Request body to duplicate a campaign, ad set, or ad (always defaults to `paused`). */
export const DuplicateAdObjectSchema = Schema.Struct({
  adAccountId: Schema.String,
  name: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255))),
  parentId: Schema.optionalKey(Schema.String),
  deepCopy: Schema.optionalKey(Schema.Boolean),
  status: Schema.optionalKey(Schema.Literals(["paused", "active"])),
}).annotate({
  identifier: "DuplicateAdObject",
  description: "Duplicate a campaign, ad set, or ad (defaults to `paused`).",
});
export type DuplicateAdObject = typeof DuplicateAdObjectSchema.Type;

/** Result of duplicating a campaign, ad set, or ad. */
export const DuplicateAdObjectResultSchema = Schema.Struct({
  sourceId: Schema.String,
  copiedId: Schema.String,
  status: AdEntityStatusSchema,
}).annotate({
  identifier: "DuplicateAdObjectResult",
  description: "The original and duplicated object ids and resulting status.",
});
export type DuplicateAdObjectResult = typeof DuplicateAdObjectResultSchema.Type;

// --- Ad Sets CRUD ----------------------------------------------------------

export const AdSetSchema = Schema.Struct({
  id: Schema.String,
  adAccountId: Schema.String,
  campaignId: Schema.String,
  name: Schema.String,
  status: AdEntityStatusSchema,
  optimizationGoal: Schema.NullOr(Schema.String),
  billingEvent: Schema.NullOr(Schema.String),
  bidStrategy: Schema.NullOr(Schema.String),
  bidAmount: Schema.NullOr(Schema.Int),
  dailyBudget: Schema.NullOr(Schema.Int),
  lifetimeBudget: Schema.NullOr(Schema.Int),
  currency: Schema.String,
  startsAt: Schema.NullOr(Schema.DateTimeUtc),
  endsAt: Schema.NullOr(Schema.DateTimeUtc),
  targeting: Schema.NullOr(AdTargetingSpecSchema),
}).annotate({
  identifier: "AdSet",
  description: "An ad set / ad group on a connected ad account.",
});
export type AdSet = typeof AdSetSchema.Type;

export const AdSetPageSchema = pageOf(AdSetSchema, "AdSetPage");

export const CreateAdSetSchema = Schema.Struct({
  adAccountId: Schema.String,
  campaignId: Schema.String,
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255)),
  status: Schema.optionalKey(Schema.Literals(["paused", "active"])),
  optimizationGoal: Schema.optionalKey(AdOptimizationGoalSchema),
  bidStrategy: Schema.optionalKey(AdBidStrategySchema),
  bidAmount: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000_000_000 })),
  ),
  budget: AdBudgetInputSchema,
  currency: Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u)),
  startsAt: Schema.DateTimeUtc.pipe(Schema.NullOr, Schema.optionalKey),
  endsAt: Schema.DateTimeUtc,
  targeting: AdTargetingSpecSchema,
  specialAdCategory: Schema.optionalKey(
    Schema.Literals([
      "none",
      "housing",
      "employment",
      "financialProductsServices",
      "issuesElectionsPolitics",
    ]),
  ),
  beneficiary: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)).pipe(
    Schema.NullOr,
    Schema.optionalKey,
  ),
  payer: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)).pipe(
    Schema.NullOr,
    Schema.optionalKey,
  ),
}).annotate({
  identifier: "CreateAdSet",
  description:
    "Create an ad set under an existing campaign (defaults to `paused`; reserves spend against Ceiling).",
});
export type CreateAdSet = typeof CreateAdSetSchema.Type;

export const UpdateAdSetSchema = Schema.Struct({
  adAccountId: Schema.String,
  name: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255))),
  budget: Schema.optionalKey(AdBudgetInputSchema),
  currency: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u))),
  bidAmount: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000_000_000 })),
  ),
  endsAt: Schema.optionalKey(Schema.DateTimeUtc),
  targeting: Schema.optionalKey(AdTargetingSpecSchema),
  beneficiary: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)).pipe(
    Schema.NullOr,
    Schema.optionalKey,
  ),
  payer: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)).pipe(
    Schema.NullOr,
    Schema.optionalKey,
  ),
}).annotate({
  identifier: "UpdateAdSet",
  description: "Update mutable fields of an existing ad set.",
});
export type UpdateAdSet = typeof UpdateAdSetSchema.Type;

// --- Ads CRUD, Review & Alerts ---------------------------------------------

export const AdSchema = Schema.Struct({
  id: Schema.String,
  adAccountId: Schema.String,
  campaignId: Schema.NullOr(Schema.String),
  adSetId: Schema.String,
  creativeId: Schema.NullOr(Schema.String),
  name: Schema.String,
  status: AdEntityStatusSchema,
  effectiveStatus: Schema.NullOr(Schema.String),
  createdAt: Schema.NullOr(Schema.DateTimeUtc),
}).annotate({
  identifier: "Ad",
  description: "An ad on a connected ad account.",
});
export type Ad = typeof AdSchema.Type;

export const AdPageSchema = pageOf(AdSchema, "AdPage");

export const UpdateAdSchema = Schema.Struct({
  adAccountId: Schema.String,
  name: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255))),
  creative: Schema.optionalKey(AdCreativeSpecSchema),
}).annotate({
  identifier: "UpdateAd",
  description: "Update mutable fields (name or creative) of an existing ad.",
});
export type UpdateAd = typeof UpdateAdSchema.Type;

/** Platform review verdict and coded policy issues for one ad (never raw network text). */
export const AdReviewIssueSchema = Schema.Struct({
  code: Schema.String,
  level: Schema.Literals(["error", "warning", "info"]),
  field: Schema.NullOr(Schema.String),
}).annotate({
  identifier: "AdReviewIssue",
  description: "A coded platform review or delivery issue (never raw message strings).",
});

export const AdReviewSchema = Schema.Struct({
  adId: Schema.String,
  adAccountId: Schema.String,
  reviewStatus: Schema.Literals([
    "approved",
    "inReview",
    "rejected",
    "withIssues",
    "paused",
    "unknown",
  ]),
  effectiveStatus: Schema.NullOr(Schema.String),
  issues: Schema.Array(AdReviewIssueSchema),
}).annotate({
  identifier: "AdReview",
  description: "Platform review verdict and coded issues for one ad.",
});
export type AdReview = typeof AdReviewSchema.Type;

/** An actionable alert surfaced for a workspace's ad accounts, boosts, or ads. */
export const AdAlertSchema = Schema.Struct({
  id: Schema.String,
  adAccountId: Schema.String,
  kind: Schema.Literals([
    "adRejected",
    "accountUnusable",
    "reconnectNeeded",
    "unconfirmedBoost",
    "spendCapNearing",
    "ceilingNearing",
  ]),
  severity: Schema.Literals(["critical", "warning", "info"]),
  objectKind: Schema.Literals(["account", "boost", "campaign", "adSet", "ad"]),
  objectId: Schema.String,
  code: Schema.NullOr(Schema.String),
  dismissed: Schema.Boolean,
  detectedAt: Schema.DateTimeUtc,
}).annotate({
  identifier: "AdAlert",
  description: "An actionable ads alert with coded details and dismissal state.",
});
export type AdAlert = typeof AdAlertSchema.Type;

export const AdAlertListSchema = Schema.Struct({
  items: Schema.Array(AdAlertSchema),
}).annotate({
  identifier: "AdAlertList",
  description: "Active (and optionally dismissed) ads alerts for the workspace.",
});
export type AdAlertList = typeof AdAlertListSchema.Type;

// --- Unified Hierarchy Tree ------------------------------------------------

export const AdTreeMetricsSchema = Schema.Struct({
  spend: Schema.Int,
  impressions: Schema.Int,
  clicks: Schema.Int,
  results: Schema.NullOr(Schema.Int),
  ctr: Schema.NullOr(Schema.Number),
  cpc: Schema.NullOr(Schema.Int),
  cpm: Schema.NullOr(Schema.Int),
}).annotate({
  identifier: "AdTreeMetrics",
  description: "Metrics snapshot for one node in the campaign -> ad set -> ad tree.",
});
export type AdTreeMetrics = typeof AdTreeMetricsSchema.Type;

export const AdTreeAdNodeSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  status: AdEntityStatusSchema,
  creativeId: Schema.NullOr(Schema.String),
  metrics: AdTreeMetricsSchema,
  comparison: Schema.NullOr(AdTreeMetricsSchema),
}).annotate({
  identifier: "AdTreeAdNode",
  description: "Leaf ad node in the unified ads tree.",
});

export const AdTreeAdSetNodeSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  status: AdEntityStatusSchema,
  dailyBudget: Schema.NullOr(Schema.Int),
  lifetimeBudget: Schema.NullOr(Schema.Int),
  metrics: AdTreeMetricsSchema,
  comparison: Schema.NullOr(AdTreeMetricsSchema),
  ads: Schema.Array(AdTreeAdNodeSchema),
}).annotate({
  identifier: "AdTreeAdSetNode",
  description: "Ad set node with its child ads in the unified ads tree.",
});

export const AdTreeCampaignNodeSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  status: AdEntityStatusSchema,
  objective: Schema.NullOr(Schema.String),
  dailyBudget: Schema.NullOr(Schema.Int),
  lifetimeBudget: Schema.NullOr(Schema.Int),
  metrics: AdTreeMetricsSchema,
  comparison: Schema.NullOr(AdTreeMetricsSchema),
  adSets: Schema.Array(AdTreeAdSetNodeSchema),
}).annotate({
  identifier: "AdTreeCampaignNode",
  description: "Campaign node with its nested ad sets and ads.",
});

export const AdTreeSchema = Schema.Struct({
  adAccountId: Schema.String,
  currency: Schema.String,
  since: Schema.NullOr(Schema.String),
  until: Schema.NullOr(Schema.String),
  compareSince: Schema.NullOr(Schema.String),
  compareUntil: Schema.NullOr(Schema.String),
  totals: AdTreeMetricsSchema,
  comparisonTotals: Schema.NullOr(AdTreeMetricsSchema),
  campaigns: Schema.Array(AdTreeCampaignNodeSchema),
}).annotate({
  identifier: "AdTree",
  description:
    "Unified campaign -> ad set -> ad tree with aggregated metrics and optional period-over-period comparison.",
});
export type AdTree = typeof AdTreeSchema.Type;
