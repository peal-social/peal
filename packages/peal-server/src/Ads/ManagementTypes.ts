import type * as DateTime from "effect/DateTime";
import type * as Effect from "effect/Effect";
import type {
  AdBidStrategy,
  AdBudgetInput,
  AdCreativeSpec,
  AdEntityStatus,
  AdObjective,
  AdOptimizationGoal,
  AdTargetingSpec,
  AdWritableStatus,
} from "peal-contract/AdsSchemas";
import type {
  AdBreakdownDimension,
  AdInsightRow,
  AdPreview,
  AdPreviewFormat,
} from "peal-contract/AdsSchemasB2";
import type {
  AdAudienceCompanyInput,
  AdAudienceSubtype,
  AdCustomerFileSource,
  AdTargetingOption,
  AdTargetingOptionType,
} from "peal-contract/AdsSchemasC1";
import type { AdLeadField, AdLeadFormQuestion } from "peal-contract/AdsSchemasC2";
import type {
  NetworkRefused,
  NetworkUnavailable,
  OutcomeUnknown,
  TokenRejected,
} from "peal-domain-ads/Placement/NetworkErrors";
import type { HashedAudienceUser, HashedConversionEvent } from "./AudienceHashing.ts";
import type { Reach } from "./NetworkAdapter.ts";

export type ManagementReads = NetworkRefused | NetworkUnavailable | TokenRejected;
export type ManagementWrites = ManagementReads | OutcomeUnknown;

export interface ManagedPage<A> {
  readonly items: ReadonlyArray<A>;
  readonly nextCursor: string | null;
}

export interface ManagedCampaign {
  readonly id: string;
  readonly name: string;
  readonly status: AdEntityStatus;
  readonly objective: string | null;
  readonly buyingType: string | null;
  readonly dailyBudget: number | null;
  readonly lifetimeBudget: number | null;
  readonly spendCap: number | null;
  readonly createdAt: DateTime.Utc | null;
  readonly updatedAt: DateTime.Utc | null;
}

export interface CreateCampaignInput {
  readonly name: string;
  readonly objective: AdObjective;
  readonly budget?: AdBudgetInput | undefined;
  readonly spendCap?: number | undefined;
  readonly specialAdCategory?: string | undefined;
}

export interface UpdateCampaignInput {
  readonly campaignId: string;
  readonly name?: string | undefined;
  readonly budget?: AdBudgetInput | undefined;
  readonly spendCap?: number | null | undefined;
}

export interface ManagedAdSet {
  readonly id: string;
  readonly campaignId: string;
  readonly name: string;
  readonly status: AdEntityStatus;
  readonly optimizationGoal: string | null;
  readonly billingEvent: string | null;
  readonly bidStrategy: string | null;
  readonly bidAmount: number | null;
  readonly dailyBudget: number | null;
  readonly lifetimeBudget: number | null;
  readonly startsAt: DateTime.Utc | null;
  readonly endsAt: DateTime.Utc | null;
  readonly targeting: AdTargetingSpec | null;
}

export interface CreateAdSetInput {
  readonly campaignId: string;
  readonly name: string;
  readonly objective?: AdObjective | undefined;
  readonly optimizationGoal?: AdOptimizationGoal | undefined;
  readonly bidStrategy?: AdBidStrategy | undefined;
  readonly bidAmount?: number | undefined;
  readonly budget: AdBudgetInput;
  readonly startsAt: DateTime.Utc;
  readonly endsAt: DateTime.Utc;
  readonly targeting: AdTargetingSpec;
  readonly beneficiary: string | null;
  readonly payer: string | null;
}

export interface UpdateAdSetInput {
  readonly adSetId: string;
  readonly name?: string | undefined;
  readonly budget?: AdBudgetInput | undefined;
  readonly bidAmount?: number | undefined;
  readonly endsAt?: DateTime.Utc | undefined;
  readonly targeting?: AdTargetingSpec | undefined;
  readonly beneficiary?: string | null | undefined;
  readonly payer?: string | null | undefined;
}

export interface ManagedAd {
  readonly id: string;
  readonly campaignId: string | null;
  readonly adSetId: string;
  readonly creativeId: string | null;
  readonly name: string;
  readonly status: AdEntityStatus;
  readonly effectiveStatus: string | null;
  readonly createdAt: DateTime.Utc | null;
}

export interface CreateAdInput {
  readonly adSetId: string;
  readonly name: string;
  readonly creative: AdCreativeSpec;
}

export interface UpdateAdInput {
  readonly adId: string;
  readonly name?: string | undefined;
  readonly creative?: AdCreativeSpec | undefined;
}

export interface DuplicateObjectInput {
  readonly objectId: string;
  readonly name?: string | undefined;
  readonly parentId?: string | undefined;
  readonly deepCopy?: boolean | undefined;
}

export interface ManagedCreative {
  readonly id: string;
  readonly name: string;
  readonly title: string | null;
  readonly body: string | null;
  readonly callToAction: string | null;
  readonly destinationUrl: string | null;
  readonly imageHash: string | null;
  readonly imageUrl: string | null;
  readonly videoId: string | null;
  readonly thumbnailUrl: string | null;
  readonly status: string | null;
}

export interface ManagedImage {
  readonly hash: string;
  readonly name: string | null;
  readonly url: string | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly createdAt: DateTime.Utc | null;
}

export interface ManagedVideo {
  readonly id: string;
  readonly title: string | null;
  readonly description: string | null;
  readonly lengthSeconds: number | null;
  readonly thumbnailUrl: string | null;
  readonly status: string | null;
  readonly createdAt: DateTime.Utc | null;
}

export interface InsightsQueryInput {
  readonly level: "account" | "campaign" | "adSet" | "ad";
  readonly objectId?: string | undefined;
  readonly since: string;
  readonly until: string;
  readonly breakdowns: ReadonlyArray<AdBreakdownDimension>;
  readonly timeIncrement?: "1" | "all_days" | "monthly" | undefined;
  readonly limit?: number | undefined;
  readonly currency: string;
}

export interface ManagedReport {
  readonly reportId: string;
  readonly status: "pending" | "running" | "completed" | "failed";
  readonly percentComplete: number;
  readonly rows: ReadonlyArray<AdInsightRow>;
}

export interface ManagedAdReview {
  readonly adId: string;
  readonly reviewStatus: "approved" | "inReview" | "rejected" | "withIssues" | "paused" | "unknown";
  readonly effectiveStatus: string | null;
  readonly issues: ReadonlyArray<{
    readonly code: string;
    readonly level: "error" | "warning" | "info";
    readonly field: string | null;
  }>;
}

export interface ManagedReachEstimate {
  readonly estimateReady: boolean;
  readonly usersLowerBound: number | null;
  readonly usersUpperBound: number | null;
}

export interface ManagedBidPricing {
  readonly estimateReady: boolean;
  readonly suggestedBidMin: number | null;
  readonly suggestedBidMedian: number | null;
  readonly suggestedBidMax: number | null;
  readonly estimatedDailyReachLowerBound: number | null;
  readonly estimatedDailyReachUpperBound: number | null;
}

export interface ManagedAudience {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly subtype: AdAudienceSubtype;
  readonly approximateCountLowerBound: number | null;
  readonly approximateCountUpperBound: number | null;
  readonly customerFileSource: string | null;
  readonly status: string | null;
  readonly createdAt: DateTime.Utc | null;
  readonly updatedAt: DateTime.Utc | null;
}

export interface CreateAudienceInput {
  readonly name: string;
  readonly description?: string | undefined;
  readonly subtype: AdAudienceSubtype;
  readonly customerFileSource?: AdCustomerFileSource | undefined;
  readonly retentionDays?: number | undefined;
  readonly pixelId?: string | undefined;
  readonly lookalikeOriginAudienceId?: string | undefined;
  readonly lookalikeCountry?: string | undefined;
  readonly lookalikeRatio?: number | undefined;
}

export interface ManagedSavedAudience {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly approximateCountLowerBound: number | null;
  readonly approximateCountUpperBound: number | null;
  readonly targeting: AdTargetingSpec | null;
  readonly createdAt: DateTime.Utc | null;
  readonly updatedAt: DateTime.Utc | null;
}

export interface ManagedLeadForm {
  readonly id: string;
  readonly pageId: string | null;
  readonly name: string;
  readonly status: string | null;
  readonly locale: string | null;
  readonly privacyPolicyUrl: string | null;
  readonly leadsCount: number | null;
  readonly questions: ReadonlyArray<AdLeadFormQuestion>;
  readonly createdAt: DateTime.Utc | null;
}

export interface ManagedLead {
  readonly id: string;
  readonly formId: string;
  readonly adId: string | null;
  readonly campaignId: string | null;
  readonly isTest: boolean;
  readonly fields: ReadonlyArray<AdLeadField>;
  readonly createdAt: DateTime.Utc | null;
}

export interface ManagedTrackingTag {
  readonly id: string;
  readonly name: string;
  readonly platform: string;
  readonly status: string | null;
  readonly snippet: string | null;
  readonly automaticMatchingEnabled: boolean | null;
  readonly lastFiredAt: DateTime.Utc | null;
  readonly createdAt: DateTime.Utc | null;
}

export interface ManagedTrackingTagDiagnostic {
  readonly key: string;
  readonly title: string;
  readonly result: string;
  readonly description: string | null;
}

export interface ManagedTrackingTagStat {
  readonly event: string;
  readonly count: number;
  readonly period: string | null;
}

/**
 * Full ad management operations on a network adapter. Every mutating create
 * creates objects PAUSED; activation is always a separate `set*Status` call
 * ordered innermost-out by the server so money invariants hold uniformly
 * across all ad networks.
 */
export interface NetworkManagementAdapter {
  // Campaigns
  readonly listCampaigns?: (
    reach: Reach & { readonly limit?: number; readonly cursor?: string },
  ) => Effect.Effect<ManagedPage<ManagedCampaign>, ManagementReads>;
  readonly getCampaign?: (
    reach: Reach & { readonly campaignId: string },
  ) => Effect.Effect<ManagedCampaign | null, ManagementReads>;
  readonly createCampaign?: (
    reach: Reach & CreateCampaignInput,
  ) => Effect.Effect<ManagedCampaign, ManagementWrites>;
  readonly updateCampaign?: (
    reach: Reach & UpdateCampaignInput,
  ) => Effect.Effect<ManagedCampaign, ManagementWrites>;
  readonly deleteCampaign?: (
    reach: Reach & { readonly campaignId: string },
  ) => Effect.Effect<void, ManagementWrites>;
  readonly setCampaignStatus?: (
    reach: Reach & { readonly campaignId: string; readonly status: AdWritableStatus },
  ) => Effect.Effect<ManagedCampaign, ManagementWrites>;
  readonly duplicateCampaign?: (
    reach: Reach & DuplicateObjectInput,
  ) => Effect.Effect<
    { readonly copiedId: string; readonly status: AdEntityStatus },
    ManagementWrites
  >;

  // Ad Sets
  readonly listAdSets?: (
    reach: Reach & {
      readonly campaignId?: string;
      readonly limit?: number;
      readonly cursor?: string;
    },
  ) => Effect.Effect<ManagedPage<ManagedAdSet>, ManagementReads>;
  readonly getAdSet?: (
    reach: Reach & { readonly adSetId: string },
  ) => Effect.Effect<ManagedAdSet | null, ManagementReads>;
  readonly createAdSet?: (
    reach: Reach & CreateAdSetInput,
  ) => Effect.Effect<ManagedAdSet, ManagementWrites>;
  readonly updateAdSet?: (
    reach: Reach & UpdateAdSetInput,
  ) => Effect.Effect<ManagedAdSet, ManagementWrites>;
  readonly deleteAdSet?: (
    reach: Reach & { readonly adSetId: string },
  ) => Effect.Effect<void, ManagementWrites>;
  readonly setAdSetStatus?: (
    reach: Reach & { readonly adSetId: string; readonly status: AdWritableStatus },
  ) => Effect.Effect<ManagedAdSet, ManagementWrites>;
  readonly duplicateAdSet?: (
    reach: Reach & DuplicateObjectInput,
  ) => Effect.Effect<
    { readonly copiedId: string; readonly status: AdEntityStatus },
    ManagementWrites
  >;

  // Ads
  readonly listAds?: (
    reach: Reach & {
      readonly campaignId?: string;
      readonly adSetId?: string;
      readonly limit?: number;
      readonly cursor?: string;
    },
  ) => Effect.Effect<ManagedPage<ManagedAd>, ManagementReads>;
  readonly getAd?: (
    reach: Reach & { readonly adId: string },
  ) => Effect.Effect<ManagedAd | null, ManagementReads>;
  readonly createAd?: (reach: Reach & CreateAdInput) => Effect.Effect<ManagedAd, ManagementWrites>;
  readonly updateAd?: (reach: Reach & UpdateAdInput) => Effect.Effect<ManagedAd, ManagementWrites>;
  readonly deleteAd?: (
    reach: Reach & { readonly adId: string },
  ) => Effect.Effect<void, ManagementWrites>;
  readonly setAdStatus?: (
    reach: Reach & { readonly adId: string; readonly status: AdWritableStatus },
  ) => Effect.Effect<ManagedAd, ManagementWrites>;
  readonly duplicateAd?: (
    reach: Reach & DuplicateObjectInput,
  ) => Effect.Effect<
    { readonly copiedId: string; readonly status: AdEntityStatus },
    ManagementWrites
  >;
  readonly getAdReview?: (
    reach: Reach & { readonly adId: string },
  ) => Effect.Effect<ManagedAdReview | null, ManagementReads>;

  // Phase B2: Creatives, Images, Videos & Previews
  readonly listCreatives?: (
    reach: Reach & { readonly limit?: number; readonly cursor?: string },
  ) => Effect.Effect<ManagedPage<ManagedCreative>, ManagementReads>;
  readonly getCreative?: (
    reach: Reach & { readonly creativeId: string },
  ) => Effect.Effect<ManagedCreative | null, ManagementReads>;
  readonly createCreative?: (
    reach: Reach & { readonly name: string; readonly creative: AdCreativeSpec },
  ) => Effect.Effect<ManagedCreative, ManagementWrites>;
  readonly updateCreative?: (
    reach: Reach & {
      readonly creativeId: string;
      readonly name?: string | undefined;
      readonly status?: "active" | "deleted" | undefined;
    },
  ) => Effect.Effect<ManagedCreative, ManagementWrites>;
  readonly deleteCreative?: (
    reach: Reach & { readonly creativeId: string },
  ) => Effect.Effect<void, ManagementWrites>;
  readonly listImages?: (
    reach: Reach & { readonly limit?: number; readonly cursor?: string },
  ) => Effect.Effect<ManagedPage<ManagedImage>, ManagementReads>;
  readonly uploadImage?: (
    reach: Reach & {
      readonly name?: string | undefined;
      readonly bytesBase64?: string | undefined;
      readonly sourceUrl?: string | undefined;
    },
  ) => Effect.Effect<ManagedImage, ManagementWrites>;
  readonly listVideos?: (
    reach: Reach & { readonly limit?: number; readonly cursor?: string },
  ) => Effect.Effect<ManagedPage<ManagedVideo>, ManagementReads>;
  readonly uploadVideo?: (
    reach: Reach & {
      readonly fileUrl: string;
      readonly title?: string | undefined;
      readonly description?: string | undefined;
    },
  ) => Effect.Effect<ManagedVideo, ManagementWrites>;
  readonly deleteVideo?: (
    reach: Reach & { readonly videoId: string },
  ) => Effect.Effect<void, ManagementWrites>;
  readonly generatePreview?: (
    reach: Reach & { readonly format: AdPreviewFormat; readonly creative: AdCreativeSpec },
  ) => Effect.Effect<AdPreview, ManagementReads>;
  readonly getAdPreview?: (
    reach: Reach & { readonly adId: string; readonly format: AdPreviewFormat },
  ) => Effect.Effect<AdPreview, ManagementReads>;

  // Phase B2: Granular Insights & Async Reports
  readonly queryInsights?: (
    reach: Reach & InsightsQueryInput,
  ) => Effect.Effect<ReadonlyArray<AdInsightRow>, ManagementReads>;
  readonly createReport?: (
    reach: Reach & InsightsQueryInput,
  ) => Effect.Effect<ManagedReport, ManagementWrites>;
  readonly getReport?: (
    reach: Reach & { readonly reportId: string; readonly currency: string },
  ) => Effect.Effect<ManagedReport | null, ManagementReads>;

  // Phase C1: Targeting Discovery & Custom/Saved Audiences
  readonly searchTargeting?: (
    reach: Reach & {
      readonly q: string;
      readonly type?: AdTargetingOptionType | undefined;
      readonly limit?: number | undefined;
    },
  ) => Effect.Effect<ReadonlyArray<AdTargetingOption>, ManagementReads>;
  readonly browseTargeting?: (
    reach: Reach & {
      readonly type?: AdTargetingOptionType | undefined;
      readonly limit?: number | undefined;
    },
  ) => Effect.Effect<ReadonlyArray<AdTargetingOption>, ManagementReads>;
  readonly estimateReach?: (
    reach: Reach & {
      readonly targeting: AdTargetingSpec;
      readonly optimizationGoal?: AdOptimizationGoal | undefined;
    },
  ) => Effect.Effect<ManagedReachEstimate, ManagementReads>;
  readonly estimateBidPricing?: (
    reach: Reach & {
      readonly targeting: AdTargetingSpec;
      readonly optimizationGoal: AdOptimizationGoal;
      readonly currency: string;
    },
  ) => Effect.Effect<ManagedBidPricing, ManagementReads>;
  readonly listAudiences?: (
    reach: Reach & { readonly limit?: number; readonly cursor?: string },
  ) => Effect.Effect<ManagedPage<ManagedAudience>, ManagementReads>;
  readonly getAudience?: (
    reach: Reach & { readonly audienceId: string },
  ) => Effect.Effect<ManagedAudience | null, ManagementReads>;
  readonly createAudience?: (
    reach: Reach & CreateAudienceInput,
  ) => Effect.Effect<ManagedAudience, ManagementWrites>;
  readonly updateAudience?: (
    reach: Reach & {
      readonly audienceId: string;
      readonly name?: string | undefined;
      readonly description?: string | undefined;
    },
  ) => Effect.Effect<ManagedAudience, ManagementWrites>;
  readonly deleteAudience?: (
    reach: Reach & { readonly audienceId: string },
  ) => Effect.Effect<void, ManagementWrites>;
  readonly addAudienceUsers?: (
    reach: Reach & {
      readonly audienceId: string;
      readonly customerFileSource: AdCustomerFileSource;
      readonly users: ReadonlyArray<HashedAudienceUser>;
    },
  ) => Effect.Effect<
    { readonly receivedCount: number; readonly sessionId: string | null },
    ManagementWrites
  >;
  readonly removeAudienceUsers?: (
    reach: Reach & {
      readonly audienceId: string;
      readonly customerFileSource: AdCustomerFileSource;
      readonly users: ReadonlyArray<HashedAudienceUser>;
    },
  ) => Effect.Effect<
    { readonly receivedCount: number; readonly sessionId: string | null },
    ManagementWrites
  >;
  readonly addAudienceCompanies?: (
    reach: Reach & {
      readonly audienceId: string;
      readonly companies: ReadonlyArray<AdAudienceCompanyInput>;
    },
  ) => Effect.Effect<{ readonly receivedCount: number }, ManagementWrites>;
  readonly listSavedAudiences?: (
    reach: Reach & { readonly limit?: number; readonly cursor?: string },
  ) => Effect.Effect<ManagedPage<ManagedSavedAudience>, ManagementReads>;

  // Phase C2: Lead Gen, Pixels / Tracking Tags & Server-Side Conversions API
  readonly listLeadForms?: (
    reach: Reach & { readonly pageId?: string; readonly limit?: number; readonly cursor?: string },
  ) => Effect.Effect<ManagedPage<ManagedLeadForm>, ManagementReads>;
  readonly getLeadForm?: (
    reach: Reach & { readonly formId: string },
  ) => Effect.Effect<ManagedLeadForm | null, ManagementReads>;
  readonly createLeadForm?: (
    reach: Reach & {
      readonly pageId: string;
      readonly name: string;
      readonly locale?: string | undefined;
      readonly privacyPolicyUrl: string;
      readonly followUpActionUrl?: string | undefined;
      readonly questions: ReadonlyArray<AdLeadFormQuestion>;
    },
  ) => Effect.Effect<ManagedLeadForm, ManagementWrites>;
  readonly deleteLeadForm?: (
    reach: Reach & { readonly formId: string },
  ) => Effect.Effect<void, ManagementWrites>;
  readonly listLeads?: (
    reach: Reach & {
      readonly formId?: string;
      readonly adId?: string;
      readonly limit?: number;
      readonly cursor?: string;
    },
  ) => Effect.Effect<ManagedPage<ManagedLead>, ManagementReads>;
  readonly createTestLead?: (
    reach: Reach & { readonly formId: string; readonly fields?: ReadonlyArray<AdLeadField> },
  ) => Effect.Effect<ManagedLead, ManagementWrites>;
  readonly deleteLead?: (
    reach: Reach & { readonly leadId: string },
  ) => Effect.Effect<void, ManagementWrites>;
  readonly listTrackingTags?: (
    reach: Reach,
  ) => Effect.Effect<ReadonlyArray<ManagedTrackingTag>, ManagementReads>;
  readonly createTrackingTag?: (
    reach: Reach & { readonly name: string },
  ) => Effect.Effect<ManagedTrackingTag, ManagementWrites>;
  readonly updateTrackingTag?: (
    reach: Reach & {
      readonly tagId: string;
      readonly name?: string | undefined;
      readonly automaticMatchingEnabled?: boolean | undefined;
    },
  ) => Effect.Effect<ManagedTrackingTag, ManagementWrites>;
  readonly getTrackingTagDiagnostics?: (
    reach: Reach & { readonly tagId: string },
  ) => Effect.Effect<ReadonlyArray<ManagedTrackingTagDiagnostic>, ManagementReads>;
  readonly getTrackingTagStats?: (
    reach: Reach & { readonly tagId: string },
  ) => Effect.Effect<ReadonlyArray<ManagedTrackingTagStat>, ManagementReads>;
  readonly sendConversionEvents?: (
    reach: Reach & {
      readonly tagId: string;
      readonly testEventCode?: string | undefined;
      readonly events: ReadonlyArray<HashedConversionEvent>;
    },
  ) => Effect.Effect<{ readonly receivedCount: number }, ManagementWrites>;
}
