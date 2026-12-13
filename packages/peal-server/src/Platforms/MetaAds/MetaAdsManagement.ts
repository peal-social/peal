import {
  createAdAccountAdcreatives,
  createAdAccountAdimages,
  createAdAccountAds,
  createAdAccountAdsets,
  createAdAccountAdvideos,
  createAdAccountCampaigns,
  createAdAccountInsights,
  createAdCopies,
  createAdSetCopies,
  createCampaignCopies,
  deleteAd,
  deleteAdCreative,
  deleteAdSet,
  deleteAdVideo,
  deleteCampaign,
  getAd,
  getAdCreative,
  getAdReportRun,
  getAdSet,
  getCampaign,
  listAdAccountAdcreatives,
  listAdAccountAdimages,
  listAdAccountAds,
  listAdAccountAdsets,
  listAdAccountAdvideos,
  listAdAccountCampaigns,
  listAdAccountGeneratepreviews,
  listAdAccountInsights,
  listAdInsights,
  listAdPreviews,
  listAdReportRunInsights,
  listCampaignInsights,
  updateAd,
  updateAdCreative,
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
import type { AdInsightRow, AdPreview } from "peal-contract/AdsSchemasB2";
import { NetworkRefused } from "peal-domain-ads/Placement/NetworkErrors";
import type {
  ManagedAd,
  ManagedAdReview,
  ManagedAdSet,
  ManagedCampaign,
  ManagedCreative,
  ManagedImage,
  ManagedReport,
  ManagedVideo,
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
import { makeMetaAdsLeadsAndPixels } from "./MetaAdsLeadsAndPixels.ts";
import { makeMetaAdsTargeting } from "./MetaAdsTargeting.ts";

export type MetaRunner = <A, E extends { readonly _tag: string }>(
  token: Redacted.Redacted<string>,
  call: Effect.Effect<A, E, MetaBusinessOpContext>,
  observe?: (usage: GraphUsage) => void,
) => Effect.Effect<A, Failed>;

const Text = Schema.Union([Schema.String, Schema.Finite]);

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

const CreativeDetail = Schema.Struct({
  id: IdText,
  name: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  body: Schema.optional(Schema.String),
  call_to_action_type: Schema.optional(Schema.String),
  link_url: Schema.optional(Schema.String),
  image_hash: Schema.optional(Schema.String),
  image_url: Schema.optional(Schema.String),
  video_id: Schema.optional(IdText),
  thumbnail_url: Schema.optional(Schema.String),
  status: Schema.optional(Schema.String),
});
const CreativePage = Schema.Struct({ data: Schema.Array(CreativeDetail), paging: Paging });

const ImageDetail = Schema.Struct({
  hash: Schema.String,
  name: Schema.optional(Schema.String),
  url: Schema.optional(Schema.String),
  width: Schema.optional(Schema.Finite),
  height: Schema.optional(Schema.Finite),
  created_time: Schema.optional(Schema.String),
});
const ImagePage = Schema.Struct({ data: Schema.Array(ImageDetail), paging: Paging });
const ImageUploadAnswer = Schema.Struct({
  images: Schema.optional(Schema.Record(Schema.String, ImageDetail)),
});

const VideoDetail = Schema.Struct({
  id: IdText,
  title: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  length: Schema.optional(Schema.Finite),
  picture: Schema.optional(Schema.String),
  status: Schema.optional(Schema.Struct({ video_status: Schema.optional(Schema.String) })),
  created_time: Schema.optional(Schema.String),
});
const VideoPage = Schema.Struct({ data: Schema.Array(VideoDetail), paging: Paging });

const PreviewPage = Schema.Struct({
  data: Schema.Array(Schema.Struct({ body: Schema.optional(Schema.String) })),
});

const LiveInsightRow = Schema.Struct({
  campaign_id: Schema.optional(IdText),
  campaign_name: Schema.optional(Schema.String),
  adset_id: Schema.optional(IdText),
  adset_name: Schema.optional(Schema.String),
  ad_id: Schema.optional(IdText),
  ad_name: Schema.optional(Schema.String),
  account_id: Schema.optional(IdText),
  account_name: Schema.optional(Schema.String),
  date_start: Schema.optional(Schema.String),
  spend: Schema.optional(Text),
  impressions: Schema.optional(Text),
  reach: Schema.optional(Text),
  clicks: Schema.optional(Text),
  age: Schema.optional(Schema.String),
  gender: Schema.optional(Schema.String),
  country: Schema.optional(Schema.String),
  region: Schema.optional(Schema.String),
  publisher_platform: Schema.optional(Schema.String),
  device_platform: Schema.optional(Schema.String),
  actions: Schema.Struct({ action_type: Schema.String, value: Text }).pipe(
    Schema.Array,
    Schema.optional,
  ),
});
const LiveInsightPage = Schema.Struct({ data: Schema.Array(LiveInsightRow), paging: Paging });

const ReportRunDetail = Schema.Struct({
  id: Schema.optional(IdText),
  report_run_id: Schema.optional(IdText),
  async_status: Schema.optional(Schema.String),
  async_percent_completion: Schema.optional(Schema.Finite),
});

const creativeFields = [
  "id",
  "name",
  "title",
  "body",
  "call_to_action_type",
  "link_url",
  "image_hash",
  "image_url",
  "video_id",
  "thumbnail_url",
  "status",
];

const imageFields = ["hash", "name", "url", "width", "height", "created_time"];
const videoFields = ["id", "title", "description", "length", "picture", "status", "created_time"];

const wholeUnitCurrencies: ReadonlySet<string> = new Set([
  "CLP",
  "COP",
  "CRC",
  "HUF",
  "IDR",
  "ISK",
  "JPY",
  "KRW",
  "PYG",
  "TWD",
  "VND",
]);

const minorUnitsFromDecimal = (written: string | number | undefined, currency: string): number => {
  if (written === undefined) return 0;
  const text = String(written);
  const match = /^(?<whole>\d{1,13})(?:\.(?<fraction>\d{1,6}))?$/u.exec(text)?.groups;
  if (match === undefined) return 0;
  const digits = wholeUnitCurrencies.has(currency) ? 0 : 2;
  const frac = (match["fraction"] ?? "").padEnd(6, "0");
  return (
    Number(`${match["whole"] ?? "0"}${frac.slice(0, digits)}`) +
    (/[1-9]/u.test(frac.slice(digits)) ? 1 : 0)
  );
};

const toManagedCreative = (row: typeof CreativeDetail.Type): ManagedCreative => ({
  id: idOf(row.id),
  name: row.name ?? idOf(row.id),
  title: row.title ?? null,
  body: row.body ?? null,
  callToAction: row.call_to_action_type ?? null,
  destinationUrl: row.link_url ?? null,
  imageHash: row.image_hash ?? null,
  imageUrl: row.image_url ?? null,
  videoId: row.video_id === undefined ? null : idOf(row.video_id),
  thumbnailUrl: row.thumbnail_url ?? null,
  status: row.status ?? null,
});

const toManagedImage = (row: typeof ImageDetail.Type): ManagedImage => ({
  hash: row.hash,
  name: row.name ?? null,
  url: row.url ?? null,
  width: row.width === undefined ? null : Math.trunc(row.width),
  height: row.height === undefined ? null : Math.trunc(row.height),
  createdAt: dateOf(row.created_time),
});

const toManagedVideo = (row: typeof VideoDetail.Type): ManagedVideo => ({
  id: idOf(row.id),
  title: row.title ?? null,
  description: row.description ?? null,
  lengthSeconds: row.length ?? null,
  thumbnailUrl: row.picture ?? null,
  status: row.status?.video_status ?? null,
  createdAt: dateOf(row.created_time),
});

const toInsightRow = (
  row: typeof LiveInsightRow.Type,
  currency: string,
  level: "account" | "campaign" | "adSet" | "ad",
): AdInsightRow => {
  const spend = minorUnitsFromDecimal(row.spend, currency);
  const impressions = intOf(row.impressions) ?? 0;
  const clicks = intOf(row.clicks) ?? 0;
  const reach = intOf(row.reach);
  const firstAction = row.actions?.[0];
  const results = firstAction === undefined ? null : intOf(firstAction.value);
  const breakdowns: Record<string, string> = {};
  if (row.age !== undefined) breakdowns["age"] = row.age;
  if (row.gender !== undefined) breakdowns["gender"] = row.gender;
  if (row.country !== undefined) breakdowns["country"] = row.country;
  if (row.region !== undefined) breakdowns["region"] = row.region;
  if (row.publisher_platform !== undefined)
    breakdowns["publisher_platform"] = row.publisher_platform;
  if (row.device_platform !== undefined) breakdowns["device_platform"] = row.device_platform;
  let objectId: string | number | undefined;
  let objectName: string | undefined;
  if (level === "ad") {
    objectId = row.ad_id;
    objectName = row.ad_name;
  } else if (level === "adSet") {
    objectId = row.adset_id;
    objectName = row.adset_name;
  } else if (level === "campaign") {
    objectId = row.campaign_id;
    objectName = row.campaign_name;
  } else {
    objectId = row.account_id;
    objectName = row.account_name;
  }
  return {
    objectId: objectId === undefined ? null : idOf(objectId),
    objectName: objectName ?? null,
    day: row.date_start ?? null,
    spend,
    impressions,
    reach,
    clicks,
    results,
    ctr: impressions > 0 ? Number(((clicks / impressions) * 100).toFixed(4)) : null,
    cpc: clicks > 0 ? Math.round(spend / clicks) : null,
    cpm: impressions > 0 ? Math.round((spend * 1000) / impressions) : null,
    breakdowns,
  };
};

const actOf = (reach: Pick<Reach, "networkAccountId">) =>
  `act_${reach.networkAccountId.slice(reach.networkAccountId.indexOf(":") + 1)}`;

const idOf = (value: string | number) => String(value);

const intOf = (value: string | number | undefined): number | null => {
  if (value === undefined) return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
};

const dateOf = (value: string | undefined): DateTime.Utc | null =>
  value === undefined ? null : Option.getOrNull(DateTime.make(value));

const statusMap: ReadonlyMap<string, AdEntityStatus> = new Map([
  ["ACTIVE", "active"],
  ["PAUSED", "paused"],
  ["CAMPAIGN_PAUSED", "paused"],
  ["ADSET_PAUSED", "paused"],
  ["PENDING_REVIEW", "inReview"],
  ["PREAPPROVED", "inReview"],
  ["IN_PROCESS", "inReview"],
  ["DISAPPROVED", "rejected"],
  ["WITH_ISSUES", "rejected"],
  ["ARCHIVED", "archived"],
  ["DELETED", "deleted"],
]);

const normalizeStatus = (effective?: string, configured?: string): AdEntityStatus =>
  statusMap.get(effective ?? configured ?? "") ?? "other";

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

type MetaTargetingPayload = {
  geo_locations: { countries: Array<string> };
  age_min: number;
  age_max: number;
  targeting_automation: { advantage_audience: number };
  genders?: Array<number>;
  flexible_spec?: Array<{ interests: Array<{ id: string }> }>;
  custom_audiences?: Array<{ id: string }>;
  excluded_custom_audiences?: Array<{ id: string }>;
  publisher_platforms?: Array<string>;
  device_platforms?: Array<string>;
};

const toMetaTargeting = (targeting: AdTargetingSpec): MetaTargetingPayload => {
  const result: MetaTargetingPayload = {
    geo_locations: { countries: [...targeting.countries] },
    age_min: targeting.ageMin ?? 18,
    age_max: targeting.ageMax ?? 65,
    targeting_automation: { advantage_audience: 0 },
  };
  if (targeting.genders !== undefined && targeting.genders.length > 0) {
    const mapped = targeting.genders.flatMap((g) => {
      if (g === "male") return [1];
      if (g === "female") return [2];
      return [];
    });
    if (mapped.length > 0) result.genders = mapped;
  }
  if (targeting.interestIds !== undefined && targeting.interestIds.length > 0) {
    result.flexible_spec = [{ interests: targeting.interestIds.map((id) => ({ id })) }];
  }
  if (targeting.customAudienceIds !== undefined && targeting.customAudienceIds.length > 0) {
    result.custom_audiences = targeting.customAudienceIds.map((id) => ({ id }));
  }
  if (
    targeting.excludedCustomAudienceIds !== undefined &&
    targeting.excludedCustomAudienceIds.length > 0
  ) {
    result.excluded_custom_audiences = targeting.excludedCustomAudienceIds.map((id) => ({ id }));
  }
  if (targeting.publisherPlatforms !== undefined && targeting.publisherPlatforms.length > 0) {
    const metaPlatforms = targeting.publisherPlatforms.filter(
      (p) => p === "facebook" || p === "instagram" || p === "audience_network" || p === "messenger",
    );
    if (metaPlatforms.length > 0) result.publisher_platforms = metaPlatforms;
  }
  if (targeting.devicePlatforms !== undefined && targeting.devicePlatforms.length > 0) {
    result.device_platforms = [...targeting.devicePlatforms];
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

type MetaCallToAction = {
  type: NonNullable<AdCreativeSpec["callToAction"]>;
  value?: { lead_gen_form_id: string } | { link: string };
};

type MetaCreativeLinkData = {
  message?: string;
  name?: string;
  description?: string;
  link?: string;
  image_hash?: string;
  picture?: string;
  call_to_action?: MetaCallToAction;
};

type MetaVideoData = {
  video_id: string;
  message?: string;
  title?: string;
  image_hash?: string;
};

type MetaObjectStorySpec = {
  page_id?: string;
  instagram_user_id?: string;
  video_data?: MetaVideoData;
  link_data?: MetaCreativeLinkData;
};

type MetaInlineCreativeSpec = {
  object_story_id?: string;
  name?: string;
  object_story_spec?: MetaObjectStorySpec;
};

const buildInlineCreativeSpec = (creative: AdCreativeSpec): MetaInlineCreativeSpec => {
  if (creative.postId !== undefined) {
    return { object_story_id: creative.postId };
  }
  const storySpec: MetaObjectStorySpec = {};
  if (creative.pageId !== undefined) storySpec.page_id = creative.pageId;
  if (creative.instagramAccountId !== undefined) {
    storySpec.instagram_user_id = creative.instagramAccountId;
  }
  if (creative.videoId !== undefined) {
    const videoData: MetaVideoData = { video_id: creative.videoId };
    if (creative.primaryText !== undefined) videoData.message = creative.primaryText;
    if (creative.headline !== undefined) videoData.title = creative.headline;
    if (creative.imageHash !== undefined) videoData.image_hash = creative.imageHash;
    storySpec.video_data = videoData;
  } else {
    const linkData: MetaCreativeLinkData = {};
    if (creative.primaryText !== undefined) linkData.message = creative.primaryText;
    if (creative.headline !== undefined) linkData.name = creative.headline;
    if (creative.description !== undefined) linkData.description = creative.description;
    if (creative.destinationUrl !== undefined) linkData.link = creative.destinationUrl;
    if (creative.imageHash !== undefined) linkData.image_hash = creative.imageHash;
    if (creative.imageUrl !== undefined) linkData.picture = creative.imageUrl;
    if (creative.callToAction !== undefined) {
      const cta: MetaCallToAction = { type: creative.callToAction };
      if (creative.leadFormId !== undefined) {
        cta.value = { lead_gen_form_id: creative.leadFormId };
      } else if (creative.phoneNumber !== undefined) {
        cta.value = { link: `tel:${creative.phoneNumber}` };
      } else if (creative.destinationUrl !== undefined) {
        cta.value = { link: creative.destinationUrl };
      }
      linkData.call_to_action = cta;
    }
    storySpec.link_data = linkData;
  }
  const spec: MetaInlineCreativeSpec = {};
  if (creative.name !== undefined) spec.name = creative.name;
  spec.object_story_spec = storySpec;
  return spec;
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
          Effect.mapBoth({ onFailure: writeFailure, onSuccess: ({ id }) => ({ id: idOf(id) }) }),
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
        Effect.mapBoth({
          onFailure: readFailure,
          onSuccess: (page) => ({
            items: page.data.map(toManagedCampaign),
            nextCursor: nextCursor(page.paging),
          }),
        }),
      ),

    getCampaign: (reach) =>
      on(reach.token, getCampaign({ campaign_id: reach.campaignId, fields: campaignFields })).pipe(
        Effect.flatMap(decoded(CampaignDetail)),
        Effect.mapBoth({ onFailure: readFailure, onSuccess: toManagedCampaign }),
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
          Effect.mapBoth({ onFailure: readFailure, onSuccess: toManagedCampaign }),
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
          Effect.mapBoth({ onFailure: readFailure, onSuccess: toManagedCampaign }),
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
        Effect.mapBoth({
          onFailure: readFailure,
          onSuccess: (page) => ({
            items: page.data
              .map(toManagedAdSet)
              .filter(
                (row) => reach.campaignId === undefined || row.campaignId === reach.campaignId,
              ),
            nextCursor: nextCursor(page.paging),
          }),
        }),
      ),

    getAdSet: (reach) =>
      on(reach.token, getAdSet({ ad_set_id: reach.adSetId, fields: adSetFields })).pipe(
        Effect.flatMap(decoded(AdSetDetail)),
        Effect.mapBoth({ onFailure: readFailure, onSuccess: toManagedAdSet }),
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
          Effect.mapBoth({ onFailure: readFailure, onSuccess: toManagedAdSet }),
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
          Effect.mapBoth({ onFailure: readFailure, onSuccess: toManagedAdSet }),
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
        Effect.mapBoth({
          onFailure: readFailure,
          onSuccess: (page) => ({
            items: page.data
              .map(toManagedAd)
              .filter(
                (row) =>
                  (reach.campaignId === undefined || row.campaignId === reach.campaignId) &&
                  (reach.adSetId === undefined || row.adSetId === reach.adSetId),
              ),
            nextCursor: nextCursor(page.paging),
          }),
        }),
      ),

    getAd: (reach) =>
      on(reach.token, getAd({ ad_id: reach.adId, fields: adFields })).pipe(
        Effect.flatMap(decoded(AdDetail)),
        Effect.mapBoth({ onFailure: readFailure, onSuccess: toManagedAd }),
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
          Effect.mapBoth({ onFailure: readFailure, onSuccess: toManagedAd }),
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
          Effect.mapBoth({ onFailure: readFailure, onSuccess: toManagedAd }),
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
        Effect.mapBoth({
          onFailure: readFailure,
          onSuccess: (ad): ManagedAdReview => {
            const eff = ad.effective_status ?? ad.status ?? null;
            const issues = (ad.issues_info ?? []).map((issue) => {
              let level: "warning" | "info" | "error" = "error";
              if (issue.level === "WARNING") level = "warning";
              else if (issue.level === "INFO") level = "info";
              return {
                code:
                  issue.error_code === undefined ? "meta_issue" : `meta.${idOf(issue.error_code)}`,
                level,
                field: issue.error_type ?? null,
              };
            });
            let reviewStatus: ManagedAdReview["reviewStatus"] = "unknown";
            if (eff === "DISAPPROVED") {
              reviewStatus = "rejected";
            } else if (eff === "WITH_ISSUES" || issues.length > 0) {
              reviewStatus = "withIssues";
            } else if (eff === "PENDING_REVIEW" || eff === "PREAPPROVED" || eff === "IN_PROCESS") {
              reviewStatus = "inReview";
            } else if (eff === "PAUSED" || eff === "CAMPAIGN_PAUSED" || eff === "ADSET_PAUSED") {
              reviewStatus = "paused";
            } else if (eff === "ACTIVE") {
              reviewStatus = "approved";
            }
            return {
              adId: idOf(ad.id),
              reviewStatus,
              effectiveStatus: eff,
              issues,
            };
          },
        }),
      ),

    listCreatives: (reach) =>
      on(
        reach.token,
        listAdAccountAdcreatives({
          ad_account_id: actOf(reach),
          fields: creativeFields,
          limit: reach.limit ?? 50,
          ...(reach.cursor === undefined ? {} : { after: reach.cursor }),
        }),
      ).pipe(
        Effect.flatMap(decoded(CreativePage)),
        Effect.mapBoth({
          onFailure: readFailure,
          onSuccess: (page) => ({
            items: page.data.map(toManagedCreative),
            nextCursor: nextCursor(page.paging),
          }),
        }),
      ),

    getCreative: (reach) =>
      on(
        reach.token,
        getAdCreative({ ad_creative_id: reach.creativeId, fields: creativeFields }),
      ).pipe(
        Effect.flatMap(decoded(CreativeDetail)),
        Effect.mapBoth({ onFailure: readFailure, onSuccess: toManagedCreative }),
      ),

    createCreative: (reach) =>
      Effect.gen(function* () {
        const created = yield* on(
          reach.token,
          createAdAccountAdcreatives({
            ad_account_id: actOf(reach),
            name: reach.name,
            ...buildInlineCreativeSpec(reach.creative),
          }),
        ).pipe(Effect.flatMap(decoded(Made)), Effect.mapError(writeFailure));

        return {
          id: idOf(created.id),
          name: reach.name,
          title: reach.creative.headline ?? null,
          body: reach.creative.primaryText ?? null,
          callToAction: reach.creative.callToAction ?? null,
          destinationUrl: reach.creative.destinationUrl ?? null,
          imageHash: reach.creative.imageHash ?? null,
          imageUrl: reach.creative.imageUrl ?? null,
          videoId: reach.creative.videoId ?? null,
          thumbnailUrl: reach.creative.imageUrl ?? null,
          status: "ACTIVE",
        };
      }),

    updateCreative: (reach) =>
      Effect.gen(function* () {
        yield* on(
          reach.token,
          updateAdCreative({
            ad_creative_id: reach.creativeId,
            ...(reach.name === undefined ? {} : { name: reach.name }),
            ...(reach.status === undefined ? {} : { status: reach.status.toUpperCase() }),
          }),
        ).pipe(Effect.mapError(writeFailure));
        return yield* on(
          reach.token,
          getAdCreative({ ad_creative_id: reach.creativeId, fields: creativeFields }),
        ).pipe(
          Effect.flatMap(decoded(CreativeDetail)),
          Effect.mapBoth({ onFailure: readFailure, onSuccess: toManagedCreative }),
        );
      }),

    deleteCreative: (reach) =>
      on(reach.token, deleteAdCreative({ ad_creative_id: reach.creativeId })).pipe(
        Effect.mapError(writeFailure),
        Effect.asVoid,
      ),

    listImages: (reach) =>
      on(
        reach.token,
        listAdAccountAdimages({
          ad_account_id: actOf(reach),
          fields: imageFields,
          limit: reach.limit ?? 50,
          ...(reach.cursor === undefined ? {} : { after: reach.cursor }),
        }),
      ).pipe(
        Effect.flatMap(decoded(ImagePage)),
        Effect.mapBoth({
          onFailure: readFailure,
          onSuccess: (page) => ({
            items: page.data.map(toManagedImage),
            nextCursor: nextCursor(page.paging),
          }),
        }),
      ),

    uploadImage: (reach) =>
      on(
        reach.token,
        createAdAccountAdimages({
          ad_account_id: actOf(reach),
          ...(reach.bytesBase64 === undefined ? {} : { bytes: reach.bytesBase64 }),
        }),
      ).pipe(
        Effect.flatMap(decoded(ImageUploadAnswer)),
        Effect.mapError(writeFailure),
        Effect.flatMap((answer) => {
          const first = answer.images === undefined ? undefined : Object.values(answer.images)[0];
          if (first === undefined) {
            return Effect.fail(NetworkRefused.make({ kind: "other", code: "unreadableImage" }));
          }
          return Effect.succeed(toManagedImage(first));
        }),
      ),

    listVideos: (reach) =>
      on(
        reach.token,
        listAdAccountAdvideos({
          ad_account_id: actOf(reach),
          fields: videoFields,
          limit: reach.limit ?? 50,
          ...(reach.cursor === undefined ? {} : { after: reach.cursor }),
        }),
      ).pipe(
        Effect.flatMap(decoded(VideoPage)),
        Effect.mapBoth({
          onFailure: readFailure,
          onSuccess: (page) => ({
            items: page.data.map(toManagedVideo),
            nextCursor: nextCursor(page.paging),
          }),
        }),
      ),

    uploadVideo: (reach) =>
      Effect.gen(function* () {
        const created = yield* on(
          reach.token,
          createAdAccountAdvideos({
            ad_account_id: actOf(reach),
            file_url: reach.fileUrl,
            ...(reach.title === undefined ? {} : { title: reach.title }),
            ...(reach.description === undefined ? {} : { description: reach.description }),
          }),
        ).pipe(Effect.flatMap(decoded(Made)), Effect.mapError(writeFailure));
        const now = yield* DateTime.now;

        return {
          id: idOf(created.id),
          title: reach.title ?? null,
          description: reach.description ?? null,
          lengthSeconds: null,
          thumbnailUrl: null,
          status: "processing",
          createdAt: now,
        };
      }),

    deleteVideo: (reach) =>
      on(reach.token, deleteAdVideo({ ad_video_id: reach.videoId })).pipe(
        Effect.mapError(writeFailure),
        Effect.asVoid,
      ),

    generatePreview: (reach) =>
      on(
        reach.token,
        listAdAccountGeneratepreviews({
          ad_account_id: actOf(reach),
          ad_format: reach.format,
          creative:
            reach.creative.creativeId !== undefined
              ? { id: reach.creative.creativeId }
              : buildInlineCreativeSpec(reach.creative),
        }),
      ).pipe(
        Effect.flatMap(decoded(PreviewPage)),
        Effect.mapBoth({
          onFailure: readFailure,
          onSuccess: (page): AdPreview => ({
            format: reach.format,
            iframeHtml: page.data[0]?.body ?? null,
            previewUrl: null,
          }),
        }),
      ),

    getAdPreview: (reach) =>
      on(
        reach.token,
        listAdPreviews({
          ad_id: reach.adId,
          ad_format: reach.format,
        }),
      ).pipe(
        Effect.flatMap(decoded(PreviewPage)),
        Effect.mapBoth({
          onFailure: readFailure,
          onSuccess: (page): AdPreview => ({
            format: reach.format,
            iframeHtml: page.data[0]?.body ?? null,
            previewUrl: null,
          }),
        }),
      ),

    queryInsights: (reach) => {
      const fields = [
        "account_id",
        "account_name",
        "campaign_id",
        "campaign_name",
        "adset_id",
        "adset_name",
        "ad_id",
        "ad_name",
        "spend",
        "impressions",
        "reach",
        "clicks",
        "actions",
      ];
      const metaLevel = reach.level === "adSet" ? "adset" : reach.level;
      const commonParams = {
        time_range: { since: reach.since, until: reach.until },
        time_increment: reach.timeIncrement ?? "1",
        ...(reach.breakdowns.length > 0 ? { breakdowns: [...reach.breakdowns] } : {}),
        fields,
        limit: reach.limit ?? 200,
      };
      const fetchInsights = () => {
        if (reach.level === "ad" && reach.objectId !== undefined) {
          return on(reach.token, listAdInsights({ ad_id: reach.objectId, ...commonParams }));
        }
        if (reach.level === "campaign" && reach.objectId !== undefined) {
          return on(
            reach.token,
            listCampaignInsights({ campaign_id: reach.objectId, ...commonParams }),
          );
        }
        return on(
          reach.token,
          listAdAccountInsights({
            ad_account_id: actOf(reach),
            level: metaLevel,
            ...commonParams,
          }),
        );
      };
      return fetchInsights().pipe(
        Effect.flatMap(decoded(LiveInsightPage)),
        Effect.mapBoth({
          onFailure: readFailure,
          onSuccess: (page) =>
            page.data.map((row) => toInsightRow(row, reach.currency, reach.level)),
        }),
      );
    },

    createReport: (reach) => {
      const metaLevel = reach.level === "adSet" ? "adset" : reach.level;
      return on(
        reach.token,
        createAdAccountInsights({
          ad_account_id: actOf(reach),
          level: metaLevel,
          time_range: { since: reach.since, until: reach.until },
          time_increment: reach.timeIncrement ?? "1",
          ...(reach.breakdowns.length > 0 ? { breakdowns: [...reach.breakdowns] } : {}),
          fields: [
            "campaign_id",
            "campaign_name",
            "ad_id",
            "ad_name",
            "spend",
            "impressions",
            "reach",
            "clicks",
            "actions",
          ],
        }),
      ).pipe(
        Effect.flatMap(decoded(ReportRunDetail)),
        Effect.mapError(writeFailure),
        Effect.flatMap((run) => {
          const reportId = run.report_run_id ?? run.id;
          if (reportId === undefined) {
            return Effect.fail(NetworkRefused.make({ kind: "other", code: "unreadableReport" }));
          }
          return Effect.succeed<ManagedReport>({
            reportId: idOf(reportId),
            status: "pending",
            percentComplete: run.async_percent_completion ?? 0,
            rows: [],
          });
        }),
      );
    },

    getReport: (reach) =>
      Effect.gen(function* () {
        const run = yield* on(
          reach.token,
          getAdReportRun({
            ad_report_run_id: reach.reportId,
            fields: ["id", "async_status", "async_percent_completion"],
          }),
        ).pipe(Effect.flatMap(decoded(ReportRunDetail)));
        const asyncStatus = run.async_status ?? "";
        let status: ManagedReport["status"] = "pending";
        if (asyncStatus === "Job Completed") {
          status = "completed";
        } else if (asyncStatus === "Job Failed" || asyncStatus === "Job Skipped") {
          status = "failed";
        } else if (asyncStatus === "Job Started" || asyncStatus === "Job Running") {
          status = "running";
        }
        const rows =
          status === "completed"
            ? yield* on(
                reach.token,
                listAdReportRunInsights({ ad_report_run_id: reach.reportId, limit: 500 }),
              ).pipe(
                Effect.flatMap(decoded(LiveInsightPage)),
                Effect.map((page) =>
                  page.data.map((row) => toInsightRow(row, reach.currency, "campaign")),
                ),
              )
            : [];

        return {
          reportId: reach.reportId,
          status,
          percentComplete: run.async_percent_completion ?? (status === "completed" ? 100 : 0),
          rows,
        };
      }).pipe(Effect.mapError(readFailure)),

    ...makeMetaAdsTargeting(on, readFailure, writeFailure),
    ...makeMetaAdsLeadsAndPixels(on, readFailure, writeFailure),
  };

  return management;
};
