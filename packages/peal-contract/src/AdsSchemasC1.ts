import * as Schema from "effect/Schema";
import { AdOptimizationGoalSchema, AdTargetingSpecSchema } from "./AdsSchemas.ts";
import { pageOf } from "./Page.ts";

export const maxAudiencePageSize = 200;
export const defaultAudiencePageSize = 50;

// --- Targeting Discovery ---------------------------------------------------

export const AdTargetingOptionTypeSchema = Schema.Literals([
  "interest",
  "behavior",
  "demographic",
  "employer",
  "jobTitle",
  "industry",
  "location",
  "locale",
  "keyword",
  "community",
  "other",
]).annotate({
  identifier: "AdTargetingOptionType",
  description: "Category of a discoverable targeting option.",
});
export type AdTargetingOptionType = typeof AdTargetingOptionTypeSchema.Type;

export const AdTargetingOptionSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  type: AdTargetingOptionTypeSchema,
  path: Schema.Array(Schema.String),
  description: Schema.NullOr(Schema.String),
  audienceSizeLowerBound: Schema.NullOr(Schema.Int),
  audienceSizeUpperBound: Schema.NullOr(Schema.Int),
}).annotate({
  identifier: "AdTargetingOption",
  description: "A targeting option returned by interest search, targeting search, or browse.",
});
export type AdTargetingOption = typeof AdTargetingOptionSchema.Type;

export const AdTargetingSearchResultSchema = Schema.Struct({
  adAccountId: Schema.String,
  items: Schema.Array(AdTargetingOptionSchema),
}).annotate({
  identifier: "AdTargetingSearchResult",
  description: "Matching targeting options from an ad network.",
});
export type AdTargetingSearchResult = typeof AdTargetingSearchResultSchema.Type;

export const EstimateAdReachSchema = Schema.Struct({
  adAccountId: Schema.String,
  targeting: AdTargetingSpecSchema,
  optimizationGoal: Schema.optionalKey(AdOptimizationGoalSchema),
}).annotate({
  identifier: "EstimateAdReach",
  description: "Request an estimated audience size for a targeting specification.",
});
export type EstimateAdReach = typeof EstimateAdReachSchema.Type;

export const AdReachEstimateSchema = Schema.Struct({
  adAccountId: Schema.String,
  estimateReady: Schema.Boolean,
  usersLowerBound: Schema.NullOr(Schema.Int),
  usersUpperBound: Schema.NullOr(Schema.Int),
}).annotate({
  identifier: "AdReachEstimate",
  description: "Estimated reachable users for a targeting specification.",
});
export type AdReachEstimate = typeof AdReachEstimateSchema.Type;

export const EstimateAdBidPricingSchema = Schema.Struct({
  adAccountId: Schema.String,
  targeting: AdTargetingSpecSchema,
  optimizationGoal: AdOptimizationGoalSchema,
  currency: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u))),
}).annotate({
  identifier: "EstimateAdBidPricing",
  description: "Request suggested bid pricing and estimated monthly active reach for targeting.",
});
export type EstimateAdBidPricing = typeof EstimateAdBidPricingSchema.Type;

export const AdBidPricingSchema = Schema.Struct({
  adAccountId: Schema.String,
  currency: Schema.String,
  estimateReady: Schema.Boolean,
  suggestedBidMin: Schema.NullOr(Schema.Int),
  suggestedBidMedian: Schema.NullOr(Schema.Int),
  suggestedBidMax: Schema.NullOr(Schema.Int),
  estimatedDailyReachLowerBound: Schema.NullOr(Schema.Int),
  estimatedDailyReachUpperBound: Schema.NullOr(Schema.Int),
}).annotate({
  identifier: "AdBidPricing",
  description: "Suggested bid guidance in integer minor units and estimated reach bounds.",
});
export type AdBidPricing = typeof AdBidPricingSchema.Type;

// --- Custom & Saved Audiences ----------------------------------------------

export const AdAudienceSubtypeSchema = Schema.Literals([
  "custom",
  "website",
  "app",
  "engagement",
  "lookalike",
  "companyList",
  "other",
]).annotate({
  identifier: "AdAudienceSubtype",
  description: "Type of custom audience.",
});
export type AdAudienceSubtype = typeof AdAudienceSubtypeSchema.Type;

/**
 * Mandatory data-sourcing declaration required by ad networks (Meta, Google, LinkedIn, etc.)
 * before uploading customer lists.
 */
export const AdCustomerFileSourceSchema = Schema.Literals([
  "USER_PROVIDED_ONLY",
  "PARTNER_PROVIDED_ONLY",
  "BOTH_USER_AND_PARTNER_PROVIDED",
]).annotate({
  identifier: "AdCustomerFileSource",
  description:
    "Explicit declaration of how customer-list records were sourced (`USER_PROVIDED_ONLY`, `PARTNER_PROVIDED_ONLY`, or `BOTH_USER_AND_PARTNER_PROVIDED`).",
});
export type AdCustomerFileSource = typeof AdCustomerFileSourceSchema.Type;

export const AdAudienceSchema = Schema.Struct({
  id: Schema.String,
  adAccountId: Schema.String,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  subtype: AdAudienceSubtypeSchema,
  approximateCountLowerBound: Schema.NullOr(Schema.Int),
  approximateCountUpperBound: Schema.NullOr(Schema.Int),
  customerFileSource: Schema.NullOr(Schema.String),
  status: Schema.NullOr(Schema.String),
  createdAt: Schema.NullOr(Schema.DateTimeUtc),
  updatedAt: Schema.NullOr(Schema.DateTimeUtc),
}).annotate({
  identifier: "AdAudience",
  description: "A custom audience on a connected ad account.",
});
export type AdAudience = typeof AdAudienceSchema.Type;

export const AdAudiencePageSchema = pageOf(AdAudienceSchema, "AdAudiencePage");

export const CreateAdAudienceSchema = Schema.Struct({
  adAccountId: Schema.String,
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255)),
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1000))),
  subtype: AdAudienceSubtypeSchema,
  customerFileSource: Schema.optionalKey(AdCustomerFileSourceSchema),
  consentConfirmed: Schema.optionalKey(Schema.Boolean),
  retentionDays: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 540 })),
  ),
  pixelId: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1))),
  lookalikeOriginAudienceId: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1))),
  lookalikeCountry: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[A-Z]{2}$/u))),
  lookalikeRatio: Schema.optionalKey(
    Schema.Number.check(Schema.isBetween({ minimum: 0.01, maximum: 0.2 })),
  ),
}).annotate({
  identifier: "CreateAdAudience",
  description:
    "Create a custom or lookalike audience. Customer-list audiences (`subtype: 'custom'`) require `customerFileSource` and `consentConfirmed: true`.",
});
export type CreateAdAudience = typeof CreateAdAudienceSchema.Type;

export const UpdateAdAudienceSchema = Schema.Struct({
  adAccountId: Schema.String,
  name: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255))),
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1000))),
}).annotate({
  identifier: "UpdateAdAudience",
  description: "Update a custom audience's name or description.",
});
export type UpdateAdAudience = typeof UpdateAdAudienceSchema.Type;

/**
 * Individual customer record submitted for audience membership.
 * Peal normalizes and SHA-256 hashes every PII field server-side before forwarding to the ad network
 * and never persists or logs the raw values. Pre-hashed 64-char lowercase hex SHA-256 values are accepted as-is.
 */
export const AdAudienceUserInputSchema = Schema.Struct({
  email: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(320))),
  phone: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64))),
  firstName: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  ),
  lastName: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128))),
  city: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128))),
  state: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128))),
  country: Schema.optionalKey(Schema.String.check(Schema.isMinLength(2), Schema.isMaxLength(64))),
  postalCode: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64)),
  ),
  externalId: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)),
  ),
}).annotate({
  identifier: "AdAudienceUserInput",
  description:
    "One user record for custom audience matching. Normalized and SHA-256 hashed server-side before leaving Peal; never stored or logged in plaintext.",
});
export type AdAudienceUserInput = typeof AdAudienceUserInputSchema.Type;

export const ModifyAdAudienceUsersSchema = Schema.Struct({
  adAccountId: Schema.String,
  customerFileSource: AdCustomerFileSourceSchema,
  consentConfirmed: Schema.Literal(true).annotate({
    description:
      "Must be `true`, confirming lawful collection and consent for custom audience matching.",
  }),
  users: Schema.Array(AdAudienceUserInputSchema).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(10_000),
  ),
}).annotate({
  identifier: "ModifyAdAudienceUsers",
  description:
    "Add or remove users in a custom audience. All PII is normalized and SHA-256 hashed server-side before leaving Peal.",
});
export type ModifyAdAudienceUsers = typeof ModifyAdAudienceUsersSchema.Type;

export const AdAudienceUsersResultSchema = Schema.Struct({
  audienceId: Schema.String,
  adAccountId: Schema.String,
  receivedCount: Schema.Int,
  invalidCount: Schema.Int,
  hashedServerSide: Schema.Literal(true),
  sessionId: Schema.NullOr(Schema.String),
}).annotate({
  identifier: "AdAudienceUsersResult",
  description:
    "Summary of a SHA-256 hashed custom audience user upload or removal (contains no PII).",
});
export type AdAudienceUsersResult = typeof AdAudienceUsersResultSchema.Type;

export const AdAudienceCompanyInputSchema = Schema.Struct({
  companyName: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255)),
  ),
  companyDomain: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255)),
  ),
  linkedinOrgUrn: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255)),
  ),
  stockSymbol: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(32)),
  ),
  country: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[A-Z]{2}$/u))),
}).annotate({
  identifier: "AdAudienceCompanyInput",
  description: "One company entry for B2B matched company audiences (e.g. LinkedIn).",
});
export type AdAudienceCompanyInput = typeof AdAudienceCompanyInputSchema.Type;

export const UploadAdAudienceCompaniesSchema = Schema.Struct({
  adAccountId: Schema.String,
  consentConfirmed: Schema.Literal(true),
  companies: Schema.Array(AdAudienceCompanyInputSchema).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(10_000),
  ),
}).annotate({
  identifier: "UploadAdAudienceCompanies",
  description: "Upload companies into a B2B matched company audience (LinkedIn).",
});
export type UploadAdAudienceCompanies = typeof UploadAdAudienceCompaniesSchema.Type;

export const AdAudienceCompaniesResultSchema = Schema.Struct({
  audienceId: Schema.String,
  adAccountId: Schema.String,
  receivedCount: Schema.Int,
}).annotate({
  identifier: "AdAudienceCompaniesResult",
  description: "Summary of a company audience upload.",
});
export type AdAudienceCompaniesResult = typeof AdAudienceCompaniesResultSchema.Type;

export const AdSavedAudienceSchema = Schema.Struct({
  id: Schema.String,
  adAccountId: Schema.String,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  approximateCountLowerBound: Schema.NullOr(Schema.Int),
  approximateCountUpperBound: Schema.NullOr(Schema.Int),
  targeting: Schema.NullOr(AdTargetingSpecSchema),
  createdAt: Schema.NullOr(Schema.DateTimeUtc),
  updatedAt: Schema.NullOr(Schema.DateTimeUtc),
}).annotate({
  identifier: "AdSavedAudience",
  description: "A reusable saved targeting audience on a connected ad account.",
});
export type AdSavedAudience = typeof AdSavedAudienceSchema.Type;

export const AdSavedAudiencePageSchema = pageOf(AdSavedAudienceSchema, "AdSavedAudiencePage");
