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
  NetworkRefused,
  NetworkUnavailable,
  OutcomeUnknown,
  TokenRejected,
} from "peal-domain-ads/Placement/NetworkErrors";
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
}
