import {
  createAdAccountAdcreatives,
  createAdAccountAds,
  createAdAccountAdsets,
  createAdAccountCampaigns,
  createAdCopies,
  createAdSetCopies,
  createCampaignCopies,
  deleteAd,
  deleteAdSet,
  deleteCampaign,
  getAd,
  getAdSet,
  getCampaign,
  listAdAccountAds,
  listAdAccountAdsets,
  listAdAccountCampaigns,
  updateAd,
  updateAdSet,
  updateCampaign,
} from "@distilled.cloud/meta-business/meta-business";
import type { MetaBusinessOpContext } from "@distilled.cloud/meta-business/Protocol";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type {
  AdBidStrategy,
  AdCreativeSpec,
  AdEntityStatus,
  AdObjective,
  AdOptimizationGoal,
  AdTargetingSpec,
  AdWritableStatus,
} from "peal-contract/AdsSchemas";
import { NetworkRefused } from "peal-domain-ads/Placement/NetworkErrors";
import type {
  ManagedAd,
  ManagedAdReview,
  ManagedAdSet,
  ManagedCampaign,
  ManagementReads,
  ManagementWrites,
  NetworkManagementAdapter,
} from "../../Ads/ManagementTypes.ts";
import type { Reach } from "../../Ads/NetworkAdapter.ts";
import {
  decoded,
  type Failed,
  type GraphUsage,
  IdText,
  Made,
  nextCursor,
  Paging,
} from "../Meta/Graph.ts";

export type MetaRunner = <A, E extends { readonly _tag: string }>(
  token: Redacted.Redacted<string>,
  call: Effect.Effect<A, E, MetaBusinessOpContext>,
  observe?: (usage: GraphUsage) => void,
) => Effect.Effect<A, Failed>;

const Text = Schema.Union([Schema.String, Schema.Number]);

const CampaignDetail = Schema.Struct({
  id: IdText,
  name: Schema.optional(Schema.String),
  status: Schema.optional(Schema.String),
  effective_status: Schema.optional(Schema.String),
  objective: Schema.optional(Schema.String),
  buying_type: Schema.optional(Schema.String),
  daily_budget: Schema.optional(Text),
  lifetime_budget: Schema.optional(Text),
  spend_cap: Schema.optional(Text),
  created_time: Schema.optional(Schema.String),
  updated_time: Schema.optional(Schema.String),
});
const CampaignPage = Schema.Struct({ data: Schema.Array(CampaignDetail), paging: Paging });

const AdSetDetail = Schema.Struct({
  id: IdText,
  campaign_id: Schema.optional(IdText),
  name: Schema.optional(Schema.String),
  status: Schema.optional(Schema.String),
  effective_status: Schema.optional(Schema.String),
  optimization_goal: Schema.optional(Schema.String),
  billing_event: Schema.optional(Schema.String),
  bid_strategy: Schema.optional(Schema.String),
  bid_amount: Schema.optional(Text),
  daily_budget: Schema.optional(Text),
  lifetime_budget: Schema.optional(Text),
  start_time: Schema.optional(Schema.String),
  end_time: Schema.optional(Schema.String),
});
const AdSetPage = Schema.Struct({ data: Schema.Array(AdSetDetail), paging: Paging });

const AdIssueInfo = Schema.Struct({
  error_code: Schema.optional(Text),
  level: Schema.optional(Schema.String),
  error_type: Schema.optional(Schema.String),
});

const AdDetail = Schema.Struct({
  id: IdText,
  campaign_id: Schema.optional(IdText),
  adset_id: Schema.optional(IdText),
  name: Schema.optional(Schema.String),
  status: Schema.optional(Schema.String),
  effective_status: Schema.optional(Schema.String),
  created_time: Schema.optional(Schema.String),
  creative: Schema.optional(Schema.Struct({ id: Schema.optional(IdText) })),
  issues_info: AdIssueInfo.pipe(Schema.Array, Schema.optional),
});
const AdPage = Schema.Struct({ data: Schema.Array(AdDetail), paging: Paging });

const Copied = Schema.Struct({
  copied_campaign_id: Schema.optional(IdText),
  copied_adset_id: Schema.optional(IdText),
  copied_ad_id: Schema.optional(IdText),
  id: Schema.optional(IdText),
});

const actOf = (reach: Pick<Reach, "networkAccountId">) =>
  `act_${reach.networkAccountId.slice(reach.networkAccountId.indexOf(":") + 1)}`;

const idOf = (value: string | number) => String(value);

const intOf = (value: string | number | undefined): number | null => {
  if (value === undefined) return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
};

const dateOf = (value: string | undefined): DateTime.Utc | null =>
  value === undefined ? null : Option.getOrNull(DateTime.make(new Date(value)));

const statusMap: Readonly<Record<string, AdEntityStatus>> = {
  ACTIVE: "active",
  PAUSED: "paused",
  CAMPAIGN_PAUSED: "paused",
  ADSET_PAUSED: "paused",
  PENDING_REVIEW: "inReview",
  PREAPPROVED: "inReview",
  IN_PROCESS: "inReview",
  DISAPPROVED: "rejected",
  WITH_ISSUES: "rejected",
  ARCHIVED: "archived",
  DELETED: "deleted",
};

const normalizeStatus = (effective?: string, configured?: string): AdEntityStatus =>
  statusMap[effective ?? configured ?? ""] ?? "other";

const metaWritableStatus: Readonly<Record<AdWritableStatus, "ACTIVE" | "PAUSED" | "ARCHIVED">> = {
  active: "ACTIVE",
  paused: "PAUSED",
  archived: "ARCHIVED",
};

const metaObjectiveMap: Readonly<Record<AdObjective, string>> = {
  awareness: "OUTCOME_AWARENESS",
  traffic: "OUTCOME_TRAFFIC",
  engagement: "OUTCOME_ENGAGEMENT",
  leads: "OUTCOME_LEADS",
  appPromotion: "OUTCOME_APP_PROMOTION",
  sales: "OUTCOME_SALES",
  videoViews: "OUTCOME_AWARENESS",
  messages: "OUTCOME_ENGAGEMENT",
  calls: "OUTCOME_LEADS",
};

const metaOptimizationMap: Readonly<Record<AdOptimizationGoal, string>> = {
  impressions: "IMPRESSIONS",
  reach: "REACH",
  linkClicks: "LINK_CLICKS",
  landingPageViews: "LANDING_PAGE_VIEWS",
  postEngagement: "POST_ENGAGEMENT",
  leadGeneration: "LEAD_GENERATION",
  conversions: "OFFSITE_CONVERSIONS",
  videoViews: "THRUPLAY",
  conversations: "CONVERSATIONS",
  qualityCall: "QUALITY_CALL",
  appInstalls: "APP_INSTALLS",
};

const metaBidStrategyMap: Readonly<Record<AdBidStrategy, string>> = {
  lowestCost: "LOWEST_COST_WITHOUT_CAP",
  costCap: "COST_CAP",
  bidCap: "LOWEST_COST_WITH_BID_CAP",
  targetRoas: "LOWEST_COST_WITH_MIN_ROAS",
  manualCpc: "LOWEST_COST_WITH_BID_CAP",
};

const toMetaTargeting = (targeting: AdTargetingSpec): Record<string, unknown> => {
  const result: Record<string, unknown> = {
    geo_locations: { countries: [...targeting.countries] },
    age_min: targeting.ageMin ?? 18,
    age_max: targeting.ageMax ?? 65,
    targeting_automation: { advantage_audience: 0 },
  };
  if (targeting.genders !== undefined && targeting.genders.length > 0) {
    const mapped = targeting.genders.flatMap((g) =>
      g === "male" ? [1] : g === "female" ? [2] : [],
    );
    if (mapped.length > 0) result["genders"] = mapped;
  }
  if (targeting.interestIds !== undefined && targeting.interestIds.length > 0) {
    result["flexible_spec"] = [{ interests: targeting.interestIds.map((id) => ({ id })) }];
  }
  if (targeting.customAudienceIds !== undefined && targeting.customAudienceIds.length > 0) {
    result["custom_audiences"] = targeting.customAudienceIds.map((id) => ({ id }));
  }
  if (
    targeting.excludedCustomAudienceIds !== undefined &&
    targeting.excludedCustomAudienceIds.length > 0
  ) {
    result["excluded_custom_audiences"] = targeting.excludedCustomAudienceIds.map((id) => ({ id }));
  }
  if (targeting.publisherPlatforms !== undefined && targeting.publisherPlatforms.length > 0) {
    const metaPlatforms = targeting.publisherPlatforms.filter(
      (p) => p === "facebook" || p === "instagram" || p === "audience_network" || p === "messenger",
    );
    if (metaPlatforms.length > 0) result["publisher_platforms"] = metaPlatforms;
  }
  if (targeting.devicePlatforms !== undefined && targeting.devicePlatforms.length > 0) {
    result["device_platforms"] = [...targeting.devicePlatforms];
  }
  return result;
};

const toManagedCampaign = (row: typeof CampaignDetail.Type): ManagedCampaign => ({
  id: idOf(row.id),
  name: row.name ?? idOf(row.id),
  status: normalizeStatus(row.effective_status, row.status),
  objective: row.objective ?? null,
  buyingType: row.buying_type ?? null,
  dailyBudget: intOf(row.daily_budget),
  lifetimeBudget: intOf(row.lifetime_budget),
  spendCap: intOf(row.spend_cap),
  createdAt: dateOf(row.created_time),
  updatedAt: dateOf(row.updated_time),
});

const toManagedAdSet = (row: typeof AdSetDetail.Type): ManagedAdSet => ({
  id: idOf(row.id),
  campaignId: row.campaign_id === undefined ? "" : idOf(row.campaign_id),
  name: row.name ?? idOf(row.id),
  status: normalizeStatus(row.effective_status, row.status),
  optimizationGoal: row.optimization_goal ?? null,
  billingEvent: row.billing_event ?? null,
  bidStrategy: row.bid_strategy ?? null,
  bidAmount: intOf(row.bid_amount),
  dailyBudget: intOf(row.daily_budget),
  lifetimeBudget: intOf(row.lifetime_budget),
  startsAt: dateOf(row.start_time),
  endsAt: dateOf(row.end_time),
  targeting: null,
});

const toManagedAd = (row: typeof AdDetail.Type): ManagedAd => ({
  id: idOf(row.id),
  campaignId: row.campaign_id === undefined ? null : idOf(row.campaign_id),
  adSetId: row.adset_id === undefined ? "" : idOf(row.adset_id),
  creativeId: row.creative?.id === undefined ? null : idOf(row.creative.id),
  name: row.name ?? idOf(row.id),
  status: normalizeStatus(row.effective_status, row.status),
  effectiveStatus: row.effective_status ?? row.status ?? null,
  createdAt: dateOf(row.created_time),
});

const campaignFields = [
  "id",
  "name",
  "status",
  "effective_status",
  "objective",
  "buying_type",
  "daily_budget",
  "lifetime_budget",
  "spend_cap",
  "created_time",
  "updated_time",
];

const adSetFields = [
  "id",
  "campaign_id",
  "name",
  "status",
  "effective_status",
  "optimization_goal",
  "billing_event",
  "bid_strategy",
  "bid_amount",
  "daily_budget",
  "lifetime_budget",
  "start_time",
  "end_time",
];

const adFields = [
  "id",
  "campaign_id",
  "adset_id",
  "name",
  "status",
  "effective_status",
  "created_time",
  "creative{id}",
  "issues_info",
];

const buildInlineCreativeSpec = (creative: AdCreativeSpec): Record<string, unknown> => {
  if (creative.postId !== undefined) {
    return { object_story_id: creative.postId };
  }
  const linkData: Record<string, unknown> = {
    ...(creative.primaryText === undefined ? {} : { message: creative.primaryText }),
    ...(creative.headline === undefined ? {} : { name: creative.headline }),
    ...(creative.description === undefined ? {} : { description: creative.description }),
    ...(creative.destinationUrl === undefined ? {} : { link: creative.destinationUrl }),
    ...(creative.imageHash === undefined ? {} : { image_hash: creative.imageHash }),
    ...(creative.imageUrl === undefined ? {} : { picture: creative.imageUrl }),
    ...(creative.callToAction === undefined
      ? {}
      : {
          call_to_action: {
            type: creative.callToAction,
            ...(creative.leadFormId !== undefined
              ? { value: { lead_gen_form_id: creative.leadFormId } }
              : creative.phoneNumber !== undefined
                ? { value: { link: `tel:${creative.phoneNumber}` } }
                : creative.destinationUrl !== undefined
                  ? { value: { link: creative.destinationUrl } }
                  : {}),
          },
        }),
  };
  return {
    ...(creative.name === undefined ? {} : { name: creative.name }),
    object_story_spec: {
      ...(creative.pageId === undefined ? {} : { page_id: creative.pageId }),
      ...(creative.instagramAccountId === undefined
        ? {}
        : { instagram_user_id: creative.instagramAccountId }),
      ...(creative.videoId !== undefined
        ? {
            video_data: {
              video_id: creative.videoId,
              ...(creative.primaryText === undefined ? {} : { message: creative.primaryText }),
              ...(creative.headline === undefined ? {} : { title: creative.headline }),
              ...(creative.imageHash === undefined ? {} : { image_hash: creative.imageHash }),
            },
          }
        : { link_data: linkData }),
    },
  };
};

export const metaAdsManagement = (
  on: MetaRunner,
  readFailure: (failed: Failed) => ManagementReads,
  writeFailure: (failed: Failed) => ManagementWrites,
): NetworkManagementAdapter => {
  const resolveCreative = (
    reach: Reach,
    creative: AdCreativeSpec,
    fallbackName: string,
  ): Effect.Effect<{ readonly id: string }, ManagementWrites> =>
    creative.creativeId !== undefined
      ? Effect.succeed({ id: creative.creativeId })
      : on(
          reach.token,
          createAdAccountAdcreatives({
            ad_account_id: actOf(reach),
            name: creative.name ?? fallbackName,
            ...buildInlineCreativeSpec(creative),
          }),
        ).pipe(
          Effect.flatMap(decoded(Made)),
          Effect.map(({ id }) => ({ id: idOf(id) })),
          Effect.mapError(writeFailure),
        );

  const management: NetworkManagementAdapter = {
    listCampaigns: (reach) =>
      on(
        reach.token,
        listAdAccountCampaigns({
          ad_account_id: actOf(reach),
          fields: campaignFields,
          limit: reach.limit ?? 50,
          ...(reach.cursor === undefined ? {} : { after: reach.cursor }),
        }),
      ).pipe(
        Effect.flatMap(decoded(CampaignPage)),
        Effect.map((page) => ({
          items: page.data.map(toManagedCampaign),
          nextCursor: nextCursor(page.paging),
        })),
        Effect.mapError(readFailure),
      ),

    getCampaign: (reach) =>
      on(reach.token, getCampaign({ campaign_id: reach.campaignId, fields: campaignFields })).pipe(
        Effect.flatMap(decoded(CampaignDetail)),
        Effect.map(toManagedCampaign),
        Effect.mapError(readFailure),
      ),

    createCampaign: (reach) =>
      Effect.gen(function* () {
        const created = yield* on(
          reach.token,
          createAdAccountCampaigns({
            ad_account_id: actOf(reach),
            name: reach.name,
            objective: metaObjectiveMap[reach.objective],
            buying_type: "AUCTION",
            special_ad_categories: [],
            status: "PAUSED",
            ...(reach.budget?.type === "daily" ? { daily_budget: reach.budget.amount } : {}),
            ...(reach.budget?.type === "lifetime" ? { lifetime_budget: reach.budget.amount } : {}),
            ...(reach.spendCap === undefined ? {} : { spend_cap: reach.spendCap }),
            ...(reach.budget === undefined ? { is_adset_budget_sharing_enabled: false } : {}),
          }),
        ).pipe(Effect.flatMap(decoded(Made)), Effect.mapError(writeFailure));
        const now = yield* DateTime.now;
        return {
          id: idOf(created.id),
          name: reach.name,
          status: "paused" as const,
          objective: metaObjectiveMap[reach.objective],
          buyingType: "AUCTION",
          dailyBudget: reach.budget?.type === "daily" ? reach.budget.amount : null,
          lifetimeBudget: reach.budget?.type === "lifetime" ? reach.budget.amount : null,
          spendCap: reach.spendCap ?? null,
          createdAt: now,
          updatedAt: now,
        };
      }),

    updateCampaign: (reach) =>
      Effect.gen(function* () {
        yield* on(
          reach.token,
          updateCampaign({
            campaign_id: reach.campaignId,
            ...(reach.name === undefined ? {} : { name: reach.name }),
            ...(reach.budget?.type === "daily" ? { daily_budget: reach.budget.amount } : {}),
            ...(reach.budget?.type === "lifetime" ? { lifetime_budget: reach.budget.amount } : {}),
            ...(reach.spendCap === undefined || reach.spendCap === null
              ? {}
              : { spend_cap: reach.spendCap }),
          }),
        ).pipe(Effect.mapError(writeFailure));
        return yield* on(
          reach.token,
          getCampaign({ campaign_id: reach.campaignId, fields: campaignFields }),
        ).pipe(
          Effect.flatMap(decoded(CampaignDetail)),
          Effect.map(toManagedCampaign),
          Effect.mapError(readFailure),
        );
      }),

    deleteCampaign: (reach) =>
      on(reach.token, deleteCampaign({ campaign_id: reach.campaignId })).pipe(
        Effect.mapError(writeFailure),
        Effect.asVoid,
      ),

    setCampaignStatus: (reach) =>
      Effect.gen(function* () {
        yield* on(
          reach.token,
          updateCampaign({
            campaign_id: reach.campaignId,
            status: metaWritableStatus[reach.status],
          }),
        ).pipe(Effect.mapError(writeFailure));
        return yield* on(
          reach.token,
          getCampaign({ campaign_id: reach.campaignId, fields: campaignFields }),
        ).pipe(
          Effect.flatMap(decoded(CampaignDetail)),
          Effect.map(toManagedCampaign),
          Effect.mapError(readFailure),
        );
      }),

    duplicateCampaign: (reach) =>
      on(
        reach.token,
        createCampaignCopies({
          campaign_id: reach.objectId,
          status_option: "PAUSED",
          ...(reach.deepCopy === undefined ? {} : { deep_copy: reach.deepCopy }),
          ...(reach.name === undefined
            ? {}
            : { rename_options: { rename_strategy: "NO_RENAME", rename_suffix: "" } }),
        }),
      ).pipe(
        Effect.flatMap(decoded(Copied)),
        Effect.mapError(writeFailure),
        Effect.flatMap((copied) => {
          const copiedId = copied.copied_campaign_id ?? copied.id;
          if (copiedId === undefined) {
            return Effect.fail(NetworkRefused.make({ kind: "other", code: "unreadableCopy" }));
          }
          return Effect.succeed({ copiedId: idOf(copiedId), status: "paused" as const });
        }),
      ),

    listAdSets: (reach) =>
      on(
        reach.token,
        listAdAccountAdsets({
          ad_account_id: actOf(reach),
          fields: adSetFields,
          limit: reach.limit ?? 50,
          ...(reach.cursor === undefined ? {} : { after: reach.cursor }),
        }),
      ).pipe(
        Effect.flatMap(decoded(AdSetPage)),
        Effect.map((page) => ({
          items: page.data
            .map(toManagedAdSet)
            .filter((row) => reach.campaignId === undefined || row.campaignId === reach.campaignId),
          nextCursor: nextCursor(page.paging),
        })),
        Effect.mapError(readFailure),
      ),

    getAdSet: (reach) =>
      on(reach.token, getAdSet({ ad_set_id: reach.adSetId, fields: adSetFields })).pipe(
        Effect.flatMap(decoded(AdSetDetail)),
        Effect.map(toManagedAdSet),
        Effect.mapError(readFailure),
      ),

    createAdSet: (reach) =>
      Effect.gen(function* () {
        const optimizationGoal =
          reach.optimizationGoal === undefined
            ? "LINK_CLICKS"
            : metaOptimizationMap[reach.optimizationGoal];
        const bidStrategy =
          reach.bidStrategy === undefined
            ? "LOWEST_COST_WITHOUT_CAP"
            : metaBidStrategyMap[reach.bidStrategy];
        const created = yield* on(
          reach.token,
          createAdAccountAdsets({
            ad_account_id: actOf(reach),
            campaign_id: reach.campaignId,
            name: reach.name,
            status: "PAUSED",
            billing_event: "IMPRESSIONS",
            optimization_goal: optimizationGoal,
            bid_strategy: bidStrategy,
            ...(reach.bidAmount === undefined ? {} : { bid_amount: reach.bidAmount }),
            start_time: DateTime.formatIso(reach.startsAt),
            end_time: DateTime.formatIso(reach.endsAt),
            ...(reach.budget.type === "daily"
              ? { daily_budget: reach.budget.amount }
              : { lifetime_budget: reach.budget.amount }),
            targeting: toMetaTargeting(reach.targeting),
            ...(reach.beneficiary === null ? {} : { dsa_beneficiary: reach.beneficiary }),
            ...(reach.payer === null ? {} : { dsa_payor: reach.payer }),
          }),
        ).pipe(Effect.flatMap(decoded(Made)), Effect.mapError(writeFailure));
        return {
          id: idOf(created.id),
          campaignId: reach.campaignId,
          name: reach.name,
          status: "paused" as const,
          optimizationGoal,
          billingEvent: "IMPRESSIONS",
          bidStrategy,
          bidAmount: reach.bidAmount ?? null,
          dailyBudget: reach.budget.type === "daily" ? reach.budget.amount : null,
          lifetimeBudget: reach.budget.type === "lifetime" ? reach.budget.amount : null,
          startsAt: reach.startsAt,
          endsAt: reach.endsAt,
          targeting: reach.targeting,
        };
      }),

    updateAdSet: (reach) =>
      Effect.gen(function* () {
        yield* on(
          reach.token,
          updateAdSet({
            ad_set_id: reach.adSetId,
            ...(reach.name === undefined ? {} : { name: reach.name }),
            ...(reach.budget?.type === "daily" ? { daily_budget: reach.budget.amount } : {}),
            ...(reach.budget?.type === "lifetime" ? { lifetime_budget: reach.budget.amount } : {}),
            ...(reach.bidAmount === undefined ? {} : { bid_amount: reach.bidAmount }),
            ...(reach.endsAt === undefined ? {} : { end_time: DateTime.formatIso(reach.endsAt) }),
            ...(reach.targeting === undefined
              ? {}
              : { targeting: toMetaTargeting(reach.targeting) }),
            ...(reach.beneficiary === undefined || reach.beneficiary === null
              ? {}
              : { dsa_beneficiary: reach.beneficiary }),
            ...(reach.payer === undefined || reach.payer === null
              ? {}
              : { dsa_payor: reach.payer }),
          }),
        ).pipe(Effect.mapError(writeFailure));
        return yield* on(
          reach.token,
          getAdSet({ ad_set_id: reach.adSetId, fields: adSetFields }),
        ).pipe(
          Effect.flatMap(decoded(AdSetDetail)),
          Effect.map(toManagedAdSet),
          Effect.mapError(readFailure),
        );
      }),

    deleteAdSet: (reach) =>
      on(reach.token, deleteAdSet({ ad_set_id: reach.adSetId })).pipe(
        Effect.mapError(writeFailure),
        Effect.asVoid,
      ),

    setAdSetStatus: (reach) =>
      Effect.gen(function* () {
        yield* on(
          reach.token,
          updateAdSet({
            ad_set_id: reach.adSetId,
            status: metaWritableStatus[reach.status],
          }),
        ).pipe(Effect.mapError(writeFailure));
        return yield* on(
          reach.token,
          getAdSet({ ad_set_id: reach.adSetId, fields: adSetFields }),
        ).pipe(
          Effect.flatMap(decoded(AdSetDetail)),
          Effect.map(toManagedAdSet),
          Effect.mapError(readFailure),
        );
      }),

    duplicateAdSet: (reach) =>
      on(
        reach.token,
        createAdSetCopies({
          ad_set_id: reach.objectId,
          status_option: "PAUSED",
          ...(reach.parentId === undefined ? {} : { campaign_id: reach.parentId }),
          ...(reach.deepCopy === undefined ? {} : { deep_copy: reach.deepCopy }),
        }),
      ).pipe(
        Effect.flatMap(decoded(Copied)),
        Effect.mapError(writeFailure),
        Effect.flatMap((copied) => {
          const copiedId = copied.copied_adset_id ?? copied.id;
          if (copiedId === undefined) {
            return Effect.fail(NetworkRefused.make({ kind: "other", code: "unreadableCopy" }));
          }
          return Effect.succeed({ copiedId: idOf(copiedId), status: "paused" as const });
        }),
      ),

    listAds: (reach) =>
      on(
        reach.token,
        listAdAccountAds({
          ad_account_id: actOf(reach),
          fields: adFields,
          limit: reach.limit ?? 50,
          ...(reach.cursor === undefined ? {} : { after: reach.cursor }),
        }),
      ).pipe(
        Effect.flatMap(decoded(AdPage)),
        Effect.map((page) => ({
          items: page.data
            .map(toManagedAd)
            .filter(
              (row) =>
                (reach.campaignId === undefined || row.campaignId === reach.campaignId) &&
                (reach.adSetId === undefined || row.adSetId === reach.adSetId),
            ),
          nextCursor: nextCursor(page.paging),
        })),
        Effect.mapError(readFailure),
      ),

    getAd: (reach) =>
      on(reach.token, getAd({ ad_id: reach.adId, fields: adFields })).pipe(
        Effect.flatMap(decoded(AdDetail)),
        Effect.map(toManagedAd),
        Effect.mapError(readFailure),
      ),

    createAd: (reach) =>
      Effect.gen(function* () {
        const creativeRef = yield* resolveCreative(reach, reach.creative, reach.name);
        const created = yield* on(
          reach.token,
          createAdAccountAds({
            ad_account_id: actOf(reach),
            adset_id: reach.adSetId,
            name: reach.name,
            creative: creativeRef,
            status: "PAUSED",
          }),
        ).pipe(Effect.flatMap(decoded(Made)), Effect.mapError(writeFailure));
        const now = yield* DateTime.now;
        return {
          id: idOf(created.id),
          campaignId: null,
          adSetId: reach.adSetId,
          creativeId: creativeRef.id,
          name: reach.name,
          status: "paused" as const,
          effectiveStatus: "PAUSED",
          createdAt: now,
        };
      }),

    updateAd: (reach) =>
      Effect.gen(function* () {
        const creativeRef =
          reach.creative === undefined
            ? undefined
            : yield* resolveCreative(reach, reach.creative, reach.name ?? reach.adId);
        yield* on(
          reach.token,
          updateAd({
            ad_id: reach.adId,
            ...(reach.name === undefined ? {} : { name: reach.name }),
            ...(creativeRef === undefined ? {} : { creative: creativeRef }),
          }),
        ).pipe(Effect.mapError(writeFailure));
        return yield* on(reach.token, getAd({ ad_id: reach.adId, fields: adFields })).pipe(
          Effect.flatMap(decoded(AdDetail)),
          Effect.map(toManagedAd),
          Effect.mapError(readFailure),
        );
      }),

    deleteAd: (reach) =>
      on(reach.token, deleteAd({ ad_id: reach.adId })).pipe(
        Effect.mapError(writeFailure),
        Effect.asVoid,
      ),

    setAdStatus: (reach) =>
      Effect.gen(function* () {
        yield* on(
          reach.token,
          updateAd({
            ad_id: reach.adId,
            status: metaWritableStatus[reach.status],
          }),
        ).pipe(Effect.mapError(writeFailure));
        return yield* on(reach.token, getAd({ ad_id: reach.adId, fields: adFields })).pipe(
          Effect.flatMap(decoded(AdDetail)),
          Effect.map(toManagedAd),
          Effect.mapError(readFailure),
        );
      }),

    duplicateAd: (reach) =>
      on(
        reach.token,
        createAdCopies({
          ad_id: reach.objectId,
          status_option: "PAUSED",
          ...(reach.parentId === undefined ? {} : { adset_id: reach.parentId }),
        }),
      ).pipe(
        Effect.flatMap(decoded(Copied)),
        Effect.mapError(writeFailure),
        Effect.flatMap((copied) => {
          const copiedId = copied.copied_ad_id ?? copied.id;
          if (copiedId === undefined) {
            return Effect.fail(NetworkRefused.make({ kind: "other", code: "unreadableCopy" }));
          }
          return Effect.succeed({ copiedId: idOf(copiedId), status: "paused" as const });
        }),
      ),

    getAdReview: (reach) =>
      on(
        reach.token,
        getAd({ ad_id: reach.adId, fields: ["id", "status", "effective_status", "issues_info"] }),
      ).pipe(
        Effect.flatMap(decoded(AdDetail)),
        Effect.map((ad): ManagedAdReview => {
          const eff = ad.effective_status ?? ad.status ?? null;
          const issues = (ad.issues_info ?? []).map((issue) => ({
            code: issue.error_code === undefined ? "meta_issue" : `meta.${idOf(issue.error_code)}`,
            level:
              issue.level === "WARNING"
                ? ("warning" as const)
                : issue.level === "INFO"
                  ? ("info" as const)
                  : ("error" as const),
            field: issue.error_type ?? null,
          }));
          const reviewStatus: ManagedAdReview["reviewStatus"] =
            eff === "DISAPPROVED"
              ? "rejected"
              : eff === "WITH_ISSUES" || issues.length > 0
                ? "withIssues"
                : eff === "PENDING_REVIEW" || eff === "PREAPPROVED" || eff === "IN_PROCESS"
                  ? "inReview"
                  : eff === "PAUSED" || eff === "CAMPAIGN_PAUSED" || eff === "ADSET_PAUSED"
                    ? "paused"
                    : eff === "ACTIVE"
                      ? "approved"
                      : "unknown";
          return {
            adId: idOf(ad.id),
            reviewStatus,
            effectiveStatus: eff,
            issues,
          };
        }),
        Effect.mapError(readFailure),
      ),
  };

  return management;
};
