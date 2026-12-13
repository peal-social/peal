import {
  addOperationsCustomersOfflineUserDataJobs,
  createCustomersOfflineUserDataJobs,
  generateKeywordIdeasCustomers,
  mutateCustomersAdGroupAds,
  mutateCustomersAdGroupCriteria,
  mutateCustomersAdGroups,
  mutateCustomersCampaignBudgets,
  mutateCustomersCampaignCriteria,
  mutateCustomersCampaigns,
  mutateCustomersConversionActions,
  mutateCustomersUserLists,
  runCustomersOfflineUserDataJobs,
  searchCustomersGoogleAds,
  uploadClickConversionsCustomers,
} from "@distilled.cloud/gcp/googleads_v26";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { AdEntityStatus, AdObjective, AdWritableStatus } from "peal-contract/AdsSchemas";
import type { AdInsightRow } from "peal-contract/AdsSchemasB2";
import type { AdTargetingOption } from "peal-contract/AdsSchemasC1";
import type { NetworkAccountId } from "peal-domain-ads/Network";
import { NetworkRefused } from "peal-domain-ads/Placement/NetworkErrors";
import type {
  ManagedAd,
  ManagedAdReview,
  ManagedAdSet,
  ManagedAudience,
  ManagedCampaign,
  ManagedTrackingTag,
  ManagementReads,
  ManagementWrites,
  NetworkManagementAdapter,
} from "../../Ads/ManagementTypes.ts";
import type { Reach } from "../../Ads/NetworkAdapter.ts";
import { type Failed, google } from "../Google/Gcp.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { minorUnitsOfMicros, refusalOf } from "./GoogleAdsNetwork.ts";

// The ISO 4217 currencies without minor units; every other Google Ads currency has two.
const wholeUnitCurrencies: ReadonlySet<string> = new Set([
  "BIF",
  "CLP",
  "DJF",
  "GNF",
  "ISK",
  "JPY",
  "KMF",
  "KRW",
  "PYG",
  "RWF",
  "UGX",
  "UYI",
  "VND",
  "VUV",
  "XAF",
  "XOF",
  "XPF",
]);

/** Exact integer minor-units to Google Ads micros string (BigInt, never floats). */
export const microsOfMinorUnits = (amount: number, currency: string): string => {
  const per = wholeUnitCurrencies.has(currency) ? 1_000_000n : 10_000n;
  return (BigInt(Math.max(0, Math.round(amount))) * per).toString();
};

const customerIdOf = (networkAccountId: NetworkAccountId) =>
  networkAccountId.slice(networkAccountId.indexOf(":") + 1);

const idFromResource = (resourceName: string | undefined): string => {
  if (resourceName === undefined) return "";
  const parts = resourceName.split("/");
  return parts.at(-1) ?? resourceName;
};

const googleStatusByWritable: Readonly<Record<AdWritableStatus, "ENABLED" | "PAUSED" | "REMOVED">> =
  {
    active: "ENABLED",
    paused: "PAUSED",
    archived: "REMOVED",
  };

const toGoogleStatus = (status: AdWritableStatus): "ENABLED" | "PAUSED" | "REMOVED" =>
  googleStatusByWritable[status];

const entityStatusByGoogle: ReadonlyMap<string, AdEntityStatus> = new Map([
  ["ENABLED", "active"],
  ["PAUSED", "paused"],
  ["REMOVED", "archived"],
]);

const fromGoogleStatus = (status: string | undefined): AdEntityStatus =>
  status === undefined ? "other" : (entityStatusByGoogle.get(status) ?? "other");

const channelTypeByObjective: Readonly<
  Record<AdObjective, "SEARCH" | "DISPLAY" | "PERFORMANCE_MAX" | "DEMAND_GEN">
> = {
  awareness: "DISPLAY",
  sales: "PERFORMANCE_MAX",
  appPromotion: "PERFORMANCE_MAX",
  videoViews: "DEMAND_GEN",
  engagement: "DEMAND_GEN",
  traffic: "SEARCH",
  leads: "SEARCH",
  messages: "SEARCH",
  calls: "SEARCH",
};

const channelTypeFor = (
  objective: AdObjective,
): "SEARCH" | "DISPLAY" | "PERFORMANCE_MAX" | "DEMAND_GEN" => channelTypeByObjective[objective];

const readOnly = NetworkRefused.make({ kind: "other", code: "readOnly" });
const searchLimits = { maxBytes: 16 * 1024 * 1024, timeout: Duration.seconds(60) };

const CampaignSearchRow = Schema.Struct({
  campaign: Schema.Struct({
    id: Schema.optional(Schema.String),
    name: Schema.optional(Schema.String),
    status: Schema.optional(Schema.String),
    advertisingChannelType: Schema.optional(Schema.String),
  }),
  campaignBudget: Schema.optional(
    Schema.Struct({
      amountMicros: Schema.optional(Schema.String),
    }),
  ),
});

const AdGroupSearchRow = Schema.Struct({
  adGroup: Schema.Struct({
    id: Schema.optional(Schema.String),
    name: Schema.optional(Schema.String),
    status: Schema.optional(Schema.String),
    cpcBidMicros: Schema.optional(Schema.String),
  }),
  campaign: Schema.optional(Schema.Struct({ id: Schema.optional(Schema.String) })),
});

const AdGroupAdSearchRow = Schema.Struct({
  adGroupAd: Schema.Struct({
    status: Schema.optional(Schema.String),
    ad: Schema.optional(
      Schema.Struct({
        id: Schema.optional(Schema.String),
        name: Schema.optional(Schema.String),
      }),
    ),
    policySummary: Schema.optional(
      Schema.Struct({
        approvalStatus: Schema.optional(Schema.String),
      }),
    ),
  }),
  adGroup: Schema.optional(Schema.Struct({ id: Schema.optional(Schema.String) })),
  campaign: Schema.optional(Schema.Struct({ id: Schema.optional(Schema.String) })),
});

const UserListSearchRow = Schema.Struct({
  userList: Schema.Struct({
    id: Schema.optional(Schema.String),
    name: Schema.optional(Schema.String),
    description: Schema.optional(Schema.String),
    sizeForDisplay: Schema.optional(Schema.String),
    sizeForSearch: Schema.optional(Schema.String),
  }),
});

const ConversionActionRow = Schema.Struct({
  conversionAction: Schema.Struct({
    id: Schema.optional(Schema.String),
    name: Schema.optional(Schema.String),
    status: Schema.optional(Schema.String),
    tagSnippets: Schema.Struct({
      globalSiteTag: Schema.optional(Schema.String),
    }).pipe(Schema.Array, Schema.optional),
  }),
});

const BreakdownRow = Schema.Struct({
  campaign: Schema.optional(
    Schema.Struct({
      id: Schema.optional(Schema.String),
      name: Schema.optional(Schema.String),
    }),
  ),
  adGroup: Schema.optional(
    Schema.Struct({
      id: Schema.optional(Schema.String),
      name: Schema.optional(Schema.String),
    }),
  ),
  adGroupAd: Schema.optional(
    Schema.Struct({
      ad: Schema.optional(
        Schema.Struct({
          id: Schema.optional(Schema.String),
          name: Schema.optional(Schema.String),
        }),
      ),
    }),
  ),
  segments: Schema.optional(
    Schema.Struct({
      date: Schema.optional(Schema.String),
      device: Schema.optional(Schema.String),
    }),
  ),
  metrics: Schema.optional(
    Schema.Struct({
      costMicros: Schema.optional(Schema.String),
      impressions: Schema.optional(Schema.String),
      clicks: Schema.optional(Schema.String),
      conversions: Schema.optional(Schema.Finite),
    }),
  ),
});

export interface GoogleManagementDeps {
  readonly http: PlatformHttp["Service"];
  readonly headers: Readonly<Record<string, string>>;
  readonly writeEnabled: boolean;
  readonly accessFor: (reach: Reach) => Effect.Effect<string, ManagementReads>;
}

/**
 * Full Google Ads v26 management adapter (Search, Display, Performance Max,
 * Demand Gen, keywords & negative keywords, breakdowns, Customer Match SHA-256
 * audiences, and Data Manager click conversions). Write operations are strictly
 * gated behind `writeEnabled` (`PEAL_ADS_GOOGLE_WRITE=on`).
 */
export const makeGoogleAdsManagement = (deps: GoogleManagementDeps): NetworkManagementAdapter => {
  const { http, headers, writeEnabled, accessFor } = deps;

  const requireWrite = <A, E>(
    effect: Effect.Effect<A, E>,
  ): Effect.Effect<A, E | ManagementWrites> => (writeEnabled ? effect : Effect.fail(readOnly));

  const callGcp = <A>(op: Effect.Effect<A, Failed, PlatformHttp>) =>
    op.pipe(Effect.provideService(PlatformHttp, http), Effect.mapError(refusalOf));

  const gaql = <A>(
    access: string,
    customerId: string,
    query: string,
    schema: Schema.Codec<A, unknown>,
  ): Effect.Effect<ReadonlyArray<A>, ManagementReads> =>
    callGcp(
      searchCustomersGoogleAds({ customerId, query }).pipe(google(access, searchLimits, headers)),
    ).pipe(
      Effect.map((res) =>
        (res.results ?? []).flatMap((row) => {
          const parsed = Schema.decodeOption(schema)(row);
          return Option.isSome(parsed) ? [parsed.value] : [];
        }),
      ),
    );

  return {
    listCampaigns: (reach) =>
      Effect.gen(function* () {
        const access = yield* accessFor(reach);
        const customerId = customerIdOf(reach.networkAccountId);
        const rows = yield* gaql(
          access,
          customerId,
          "SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign_budget.amount_micros FROM campaign",
          CampaignSearchRow,
        );

        const items: ReadonlyArray<ManagedCampaign> = rows
          .filter((r) => r.campaign.id !== undefined)
          .map((r) => ({
            id: r.campaign.id ?? "",
            name: r.campaign.name ?? r.campaign.id ?? "",
            status: fromGoogleStatus(r.campaign.status),
            objective: r.campaign.advertisingChannelType ?? null,
            buyingType: "AUCTION",
            dailyBudget:
              r.campaignBudget?.amountMicros === undefined
                ? null
                : minorUnitsOfMicros(r.campaignBudget.amountMicros, "USD"),
            lifetimeBudget: null,
            spendCap: null,
            createdAt: null,
            updatedAt: null,
          }));
        return { items, nextCursor: null };
      }),

    getCampaign: (reach) =>
      Effect.gen(function* () {
        if (!/^\d{1,20}$/u.test(reach.campaignId)) return null;
        const access = yield* accessFor(reach);
        const customerId = customerIdOf(reach.networkAccountId);
        const rows = yield* gaql(
          access,
          customerId,
          `SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign_budget.amount_micros FROM campaign WHERE campaign.id = ${reach.campaignId}`,
          CampaignSearchRow,
        );

        const row = rows[0];
        if (row === undefined || row.campaign.id === undefined) return null;
        return {
          id: row.campaign.id,
          name: row.campaign.name ?? row.campaign.id,
          status: fromGoogleStatus(row.campaign.status),
          objective: row.campaign.advertisingChannelType ?? null,
          buyingType: "AUCTION",
          dailyBudget:
            row.campaignBudget?.amountMicros === undefined
              ? null
              : minorUnitsOfMicros(row.campaignBudget.amountMicros, "USD"),
          lifetimeBudget: null,
          spendCap: null,
          createdAt: null,
          updatedAt: null,
        };
      }),

    createCampaign: (reach) =>
      requireWrite(
        Effect.gen(function* () {
          const access = yield* accessFor(reach);
          const customerId = customerIdOf(reach.networkAccountId);
          const dailyAmount = reach.budget?.amount ?? 1_000;
          const budgetRes = yield* callGcp(
            mutateCustomersCampaignBudgets({
              customerId,
              operations: [
                {
                  create: {
                    name: `${reach.name} Budget`,
                    amountMicros: microsOfMinorUnits(dailyAmount, "USD"),
                    deliveryMethod: "STANDARD",
                    explicitlyShared: false,
                  },
                },
              ],
            }).pipe(google(access, {}, headers)),
          );
          const budgetResource = budgetRes.results?.[0]?.resourceName;
          const channelType = channelTypeFor(reach.objective);
          // ALWAYS created PAUSED per money invariant; activation is a separate call.
          const campRes = yield* callGcp(
            mutateCustomersCampaigns({
              customerId,
              operations: [
                {
                  create: {
                    name: reach.name,
                    advertisingChannelType: channelType,
                    status: "PAUSED",
                    ...(budgetResource === undefined ? {} : { campaignBudget: budgetResource }),
                    manualCpc: {},
                  },
                },
              ],
            }).pipe(google(access, {}, headers)),
          );

          const campaignId = idFromResource(campRes.results?.[0]?.resourceName);
          return {
            id: campaignId,
            name: reach.name,
            status: "paused" as const,
            objective: channelType,
            buyingType: "AUCTION",
            dailyBudget: dailyAmount,
            lifetimeBudget: null,
            spendCap: reach.spendCap ?? null,
            createdAt: yield* DateTime.now,
            updatedAt: yield* DateTime.now,
          };
        }),
      ),

    updateCampaign: (reach) =>
      requireWrite(
        Effect.gen(function* () {
          const access = yield* accessFor(reach);
          const customerId = customerIdOf(reach.networkAccountId);
          const resourceName = `customers/${customerId}/campaigns/${reach.campaignId}`;
          interface CampaignUpdate {
            resourceName: string;
            name?: string;
          }
          const mask: Array<string> = [];
          const update: CampaignUpdate = { resourceName };
          if (reach.name !== undefined) {
            update.name = reach.name;
            mask.push("name");
          }
          if (mask.length > 0) {
            yield* callGcp(
              mutateCustomersCampaigns({
                customerId,
                operations: [{ update, updateMask: mask.join(",") }],
              }).pipe(google(access, {}, headers)),
            );
          }

          return {
            id: reach.campaignId,
            name: reach.name ?? reach.campaignId,
            status: "paused" as const,
            objective: null,
            buyingType: "AUCTION",
            dailyBudget: reach.budget?.type === "daily" ? reach.budget.amount : null,
            lifetimeBudget: reach.budget?.type === "lifetime" ? reach.budget.amount : null,
            spendCap: reach.spendCap ?? null,
            createdAt: null,
            updatedAt: yield* DateTime.now,
          };
        }),
      ),

    deleteCampaign: (reach) =>
      requireWrite(
        Effect.gen(function* () {
          const access = yield* accessFor(reach);
          const customerId = customerIdOf(reach.networkAccountId);
          yield* callGcp(
            mutateCustomersCampaigns({
              customerId,
              operations: [{ remove: `customers/${customerId}/campaigns/${reach.campaignId}` }],
            }).pipe(google(access, {}, headers)),
          );
        }),
      ),

    setCampaignStatus: (reach) =>
      requireWrite(
        Effect.gen(function* () {
          const access = yield* accessFor(reach);
          const customerId = customerIdOf(reach.networkAccountId);
          yield* callGcp(
            mutateCustomersCampaigns({
              customerId,
              operations: [
                {
                  update: {
                    resourceName: `customers/${customerId}/campaigns/${reach.campaignId}`,
                    status: toGoogleStatus(reach.status),
                  },
                  updateMask: "status",
                },
              ],
            }).pipe(google(access, {}, headers)),
          );

          return {
            id: reach.campaignId,
            name: reach.campaignId,
            status: reach.status,
            objective: null,
            buyingType: "AUCTION",
            dailyBudget: null,
            lifetimeBudget: null,
            spendCap: null,
            createdAt: null,
            updatedAt: yield* DateTime.now,
          };
        }),
      ),

    listAdSets: (reach) =>
      Effect.gen(function* () {
        const access = yield* accessFor(reach);
        const customerId = customerIdOf(reach.networkAccountId);
        const where =
          reach.campaignId !== undefined && /^\d{1,20}$/u.test(reach.campaignId)
            ? ` WHERE campaign.id = ${reach.campaignId}`
            : "";
        const rows = yield* gaql(
          access,
          customerId,
          `SELECT ad_group.id, ad_group.name, ad_group.status, ad_group.cpc_bid_micros, campaign.id FROM ad_group${where}`,
          AdGroupSearchRow,
        );

        const items: ReadonlyArray<ManagedAdSet> = rows
          .filter((r) => r.adGroup.id !== undefined)
          .map((r) => ({
            id: r.adGroup.id ?? "",
            campaignId: r.campaign?.id ?? reach.campaignId ?? "",
            name: r.adGroup.name ?? r.adGroup.id ?? "",
            status: fromGoogleStatus(r.adGroup.status),
            optimizationGoal: null,
            billingEvent: "CLICKS",
            bidStrategy: "manualCpc",
            bidAmount:
              r.adGroup.cpcBidMicros === undefined
                ? null
                : minorUnitsOfMicros(r.adGroup.cpcBidMicros, "USD"),
            dailyBudget: null,
            lifetimeBudget: null,
            startsAt: null,
            endsAt: null,
            targeting: null,
          }));
        return { items, nextCursor: null };
      }),

    getAdSet: (reach) =>
      Effect.gen(function* () {
        if (!/^\d{1,20}$/u.test(reach.adSetId)) return null;
        const access = yield* accessFor(reach);
        const customerId = customerIdOf(reach.networkAccountId);
        const rows = yield* gaql(
          access,
          customerId,
          `SELECT ad_group.id, ad_group.name, ad_group.status, ad_group.cpc_bid_micros, campaign.id FROM ad_group WHERE ad_group.id = ${reach.adSetId}`,
          AdGroupSearchRow,
        );

        const row = rows[0];
        if (row === undefined || row.adGroup.id === undefined) return null;
        return {
          id: row.adGroup.id,
          campaignId: row.campaign?.id ?? "",
          name: row.adGroup.name ?? row.adGroup.id,
          status: fromGoogleStatus(row.adGroup.status),
          optimizationGoal: null,
          billingEvent: "CLICKS",
          bidStrategy: "manualCpc",
          bidAmount:
            row.adGroup.cpcBidMicros === undefined
              ? null
              : minorUnitsOfMicros(row.adGroup.cpcBidMicros, "USD"),
          dailyBudget: null,
          lifetimeBudget: null,
          startsAt: null,
          endsAt: null,
          targeting: null,
        };
      }),

    createAdSet: (reach) =>
      requireWrite(
        Effect.gen(function* () {
          const access = yield* accessFor(reach);
          const customerId = customerIdOf(reach.networkAccountId);
          const campaignResource = `customers/${customerId}/campaigns/${reach.campaignId}`;
          const res = yield* callGcp(
            mutateCustomersAdGroups({
              customerId,
              operations: [
                {
                  create: {
                    campaign: campaignResource,
                    name: reach.name,
                    status: "PAUSED",
                    ...(reach.bidAmount === undefined
                      ? {}
                      : { cpcBidMicros: microsOfMinorUnits(reach.bidAmount, "USD") }),
                  },
                },
              ],
            }).pipe(google(access, {}, headers)),
          );
          const adGroupResource = res.results?.[0]?.resourceName;
          const adGroupId = idFromResource(adGroupResource);

          // Attach positive search keywords when specified.
          const keywords = reach.targeting.keywords ?? [];
          if (adGroupResource !== undefined && keywords.length > 0) {
            yield* callGcp(
              mutateCustomersAdGroupCriteria({
                customerId,
                operations: keywords.map((text) => ({
                  create: {
                    adGroup: adGroupResource,
                    status: "ENABLED",
                    keyword: { text, matchType: "PHRASE" },
                  },
                })),
              }).pipe(google(access, {}, headers)),
            );
          }

          // Attach campaign-level negative keywords when specified.
          const negatives = reach.targeting.negativeKeywords ?? [];
          if (negatives.length > 0) {
            yield* callGcp(
              mutateCustomersCampaignCriteria({
                customerId,
                operations: negatives.map((text) => ({
                  create: {
                    campaign: campaignResource,
                    negative: true,
                    keyword: { text, matchType: "EXACT" },
                  },
                })),
              }).pipe(google(access, {}, headers)),
            );
          }

          return {
            id: adGroupId,
            campaignId: reach.campaignId,
            name: reach.name,
            status: "paused" as const,
            optimizationGoal: reach.optimizationGoal ?? null,
            billingEvent: "CLICKS",
            bidStrategy: reach.bidStrategy ?? "manualCpc",
            bidAmount: reach.bidAmount ?? null,
            dailyBudget: reach.budget.type === "daily" ? reach.budget.amount : null,
            lifetimeBudget: reach.budget.type === "lifetime" ? reach.budget.amount : null,
            startsAt: reach.startsAt,
            endsAt: reach.endsAt,
            targeting: reach.targeting,
          };
        }),
      ),

    updateAdSet: (reach) =>
      requireWrite(
        Effect.gen(function* () {
          const access = yield* accessFor(reach);
          const customerId = customerIdOf(reach.networkAccountId);
          interface AdGroupUpdate {
            resourceName: string;
            name?: string;
            cpcBidMicros?: string;
          }
          const mask: Array<string> = [];
          const update: AdGroupUpdate = {
            resourceName: `customers/${customerId}/adGroups/${reach.adSetId}`,
          };
          if (reach.name !== undefined) {
            update.name = reach.name;
            mask.push("name");
          }
          if (reach.bidAmount !== undefined) {
            update.cpcBidMicros = microsOfMinorUnits(reach.bidAmount, "USD");
            mask.push("cpc_bid_micros");
          }
          if (mask.length > 0) {
            yield* callGcp(
              mutateCustomersAdGroups({
                customerId,
                operations: [{ update, updateMask: mask.join(",") }],
              }).pipe(google(access, {}, headers)),
            );
          }

          return {
            id: reach.adSetId,
            campaignId: "",
            name: reach.name ?? reach.adSetId,
            status: "paused" as const,
            optimizationGoal: null,
            billingEvent: "CLICKS",
            bidStrategy: null,
            bidAmount: reach.bidAmount ?? null,
            dailyBudget: null,
            lifetimeBudget: null,
            startsAt: null,
            endsAt: reach.endsAt ?? null,
            targeting: reach.targeting ?? null,
          };
        }),
      ),

    deleteAdSet: (reach) =>
      requireWrite(
        Effect.gen(function* () {
          const access = yield* accessFor(reach);
          const customerId = customerIdOf(reach.networkAccountId);
          yield* callGcp(
            mutateCustomersAdGroups({
              customerId,
              operations: [{ remove: `customers/${customerId}/adGroups/${reach.adSetId}` }],
            }).pipe(google(access, {}, headers)),
          );
        }),
      ),

    setAdSetStatus: (reach) =>
      requireWrite(
        Effect.gen(function* () {
          const access = yield* accessFor(reach);
          const customerId = customerIdOf(reach.networkAccountId);
          yield* callGcp(
            mutateCustomersAdGroups({
              customerId,
              operations: [
                {
                  update: {
                    resourceName: `customers/${customerId}/adGroups/${reach.adSetId}`,
                    status: toGoogleStatus(reach.status),
                  },
                  updateMask: "status",
                },
              ],
            }).pipe(google(access, {}, headers)),
          );

          return {
            id: reach.adSetId,
            campaignId: "",
            name: reach.adSetId,
            status: reach.status,
            optimizationGoal: null,
            billingEvent: "CLICKS",
            bidStrategy: null,
            bidAmount: null,
            dailyBudget: null,
            lifetimeBudget: null,
            startsAt: null,
            endsAt: null,
            targeting: null,
          };
        }),
      ),

    listAds: (reach) =>
      Effect.gen(function* () {
        const access = yield* accessFor(reach);
        const customerId = customerIdOf(reach.networkAccountId);
        let where = "";
        if (reach.adSetId !== undefined && /^\d{1,20}$/u.test(reach.adSetId)) {
          where = ` WHERE ad_group.id = ${reach.adSetId}`;
        } else if (reach.campaignId !== undefined && /^\d{1,20}$/u.test(reach.campaignId)) {
          where = ` WHERE campaign.id = ${reach.campaignId}`;
        }
        const rows = yield* gaql(
          access,
          customerId,
          `SELECT ad_group_ad.ad.id, ad_group_ad.ad.name, ad_group_ad.status, ad_group.id, campaign.id FROM ad_group_ad${where}`,
          AdGroupAdSearchRow,
        );

        const items: ReadonlyArray<ManagedAd> = rows
          .filter((r) => r.adGroupAd.ad?.id !== undefined)
          .map((r) => ({
            id: `${r.adGroup?.id ?? "0"}~${r.adGroupAd.ad?.id ?? ""}`,
            campaignId: r.campaign?.id ?? null,
            adSetId: r.adGroup?.id ?? "",
            creativeId: null,
            name: r.adGroupAd.ad?.name ?? r.adGroupAd.ad?.id ?? "",
            status: fromGoogleStatus(r.adGroupAd.status),
            effectiveStatus: r.adGroupAd.status ?? null,
            createdAt: null,
          }));
        return { items, nextCursor: null };
      }),

    createAd: (reach) =>
      requireWrite(
        Effect.gen(function* () {
          const access = yield* accessFor(reach);
          const customerId = customerIdOf(reach.networkAccountId);
          const headline = reach.creative.headline ?? reach.name;
          const desc = reach.creative.description ?? reach.creative.primaryText ?? reach.name;
          const res = yield* callGcp(
            mutateCustomersAdGroupAds({
              customerId,
              operations: [
                {
                  create: {
                    adGroup: `customers/${customerId}/adGroups/${reach.adSetId}`,
                    status: "PAUSED",
                    ad: {
                      name: reach.name,
                      finalUrls: [reach.creative.destinationUrl ?? "https://example.invalid"],
                      responsiveSearchAd: {
                        headlines: [
                          { text: headline.slice(0, 30) },
                          { text: `${headline} Now`.slice(0, 30) },
                          { text: `${reach.name}`.slice(0, 30) },
                        ],
                        descriptions: [
                          { text: desc.slice(0, 90) },
                          { text: `${desc} — Learn more.`.slice(0, 90) },
                        ],
                      },
                    },
                  },
                },
              ],
            }).pipe(google(access, {}, headers)),
          );

          const id = idFromResource(res.results?.[0]?.resourceName);
          return {
            id,
            campaignId: null,
            adSetId: reach.adSetId,
            creativeId: null,
            name: reach.name,
            status: "paused" as const,
            effectiveStatus: "PAUSED",
            createdAt: yield* DateTime.now,
          };
        }),
      ),

    deleteAd: (reach) =>
      requireWrite(
        Effect.gen(function* () {
          const access = yield* accessFor(reach);
          const customerId = customerIdOf(reach.networkAccountId);
          yield* callGcp(
            mutateCustomersAdGroupAds({
              customerId,
              operations: [{ remove: `customers/${customerId}/adGroupAds/${reach.adId}` }],
            }).pipe(google(access, {}, headers)),
          );
        }),
      ),

    setAdStatus: (reach) =>
      requireWrite(
        Effect.gen(function* () {
          const access = yield* accessFor(reach);
          const customerId = customerIdOf(reach.networkAccountId);
          yield* callGcp(
            mutateCustomersAdGroupAds({
              customerId,
              operations: [
                {
                  update: {
                    resourceName: `customers/${customerId}/adGroupAds/${reach.adId}`,
                    status: toGoogleStatus(reach.status),
                  },
                  updateMask: "status",
                },
              ],
            }).pipe(google(access, {}, headers)),
          );

          return {
            id: reach.adId,
            campaignId: null,
            adSetId: reach.adId.split("~")[0] ?? "",
            creativeId: null,
            name: reach.adId,
            status: reach.status,
            effectiveStatus: toGoogleStatus(reach.status),
            createdAt: null,
          };
        }),
      ),

    getAdReview: (reach) =>
      Effect.gen(function* () {
        const adPart = reach.adId.split("~").at(-1) ?? reach.adId;
        if (!/^\d{1,20}$/u.test(adPart)) return null;
        const access = yield* accessFor(reach);
        const customerId = customerIdOf(reach.networkAccountId);
        const rows = yield* gaql(
          access,
          customerId,
          `SELECT ad_group_ad.ad.id, ad_group_ad.status, ad_group_ad.policy_summary.approval_status FROM ad_group_ad WHERE ad_group_ad.ad.id = ${adPart}`,
          AdGroupAdSearchRow,
        );

        const row = rows[0];
        if (row === undefined) return null;
        const approval = row.adGroupAd.policySummary?.approvalStatus ?? "";
        let reviewStatus: ManagedAdReview["reviewStatus"] = "inReview";
        if (approval === "APPROVED" || approval === "APPROVED_LIMITED") {
          reviewStatus = "approved";
        } else if (approval === "DISAPPROVED") {
          reviewStatus = "rejected";
        } else if (approval === "AREA_OF_INTEREST_ONLY") {
          reviewStatus = "withIssues";
        }
        return {
          adId: reach.adId,
          reviewStatus,
          effectiveStatus: approval || row.adGroupAd.status || null,
          issues: [],
        };
      }),

    queryInsights: (reach) =>
      Effect.gen(function* () {
        const access = yield* accessFor(reach);
        const customerId = customerIdOf(reach.networkAccountId);
        const deviceSeg = reach.breakdowns.includes("device_platform") ? ", segments.device" : "";
        const metricCols = `segments.date${deviceSeg}, metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions`;
        let fromResource = "campaign";
        let idCols = "campaign.id, campaign.name";
        if (reach.level === "ad") {
          fromResource = "ad_group_ad";
          idCols = "ad_group_ad.ad.id, ad_group_ad.ad.name";
        } else if (reach.level === "adSet") {
          fromResource = "ad_group";
          idCols = "ad_group.id, ad_group.name";
        }
        const selectCols = `${idCols}, ${metricCols}`;
        const rows = yield* gaql(
          access,
          customerId,
          `SELECT ${selectCols} FROM ${fromResource} WHERE segments.date BETWEEN '${reach.since}' AND '${reach.until}'`,
          BreakdownRow,
        );

        return rows.map((r): AdInsightRow => {
          const spend = minorUnitsOfMicros(r.metrics?.costMicros, reach.currency) ?? 0;
          const impressions = Number(r.metrics?.impressions ?? "0");
          const clicks = Number(r.metrics?.clicks ?? "0");
          const results =
            r.metrics?.conversions === undefined ? null : Math.round(r.metrics.conversions);
          return {
            objectId: r.adGroupAd?.ad?.id ?? r.adGroup?.id ?? r.campaign?.id ?? null,
            objectName: r.adGroupAd?.ad?.name ?? r.adGroup?.name ?? r.campaign?.name ?? null,
            day: r.segments?.date ?? null,
            spend,
            impressions,
            reach: null,
            clicks,
            results,
            ctr: impressions > 0 ? Number(((clicks / impressions) * 100).toFixed(4)) : null,
            cpc: clicks > 0 ? Math.round(spend / clicks) : null,
            cpm: impressions > 0 ? Math.round((spend * 1000) / impressions) : null,
            breakdowns:
              r.segments?.device === undefined ? {} : { device_platform: r.segments.device },
          };
        });
      }),

    searchTargeting: (reach) =>
      Effect.gen(function* () {
        const access = yield* accessFor(reach);
        const customerId = customerIdOf(reach.networkAccountId);
        const res = yield* callGcp(
          generateKeywordIdeasCustomers({
            customerId,
            keywordSeed: { keywords: [reach.q] },
            pageSize: reach.limit ?? 25,
          }).pipe(google(access, {}, headers)),
        );

        return (res.results ?? []).map((idea): AdTargetingOption => ({
          id: idea.text ?? reach.q,
          name: idea.text ?? reach.q,
          type: "keyword",
          path: ["Keywords"],
          description: null,
          audienceSizeLowerBound:
            idea.keywordIdeaMetrics?.avgMonthlySearches === undefined
              ? null
              : Number(idea.keywordIdeaMetrics.avgMonthlySearches),
          audienceSizeUpperBound:
            idea.keywordIdeaMetrics?.avgMonthlySearches === undefined
              ? null
              : Number(idea.keywordIdeaMetrics.avgMonthlySearches),
        }));
      }),

    listAudiences: (reach) =>
      Effect.gen(function* () {
        const access = yield* accessFor(reach);
        const customerId = customerIdOf(reach.networkAccountId);
        const rows = yield* gaql(
          access,
          customerId,
          "SELECT user_list.id, user_list.name, user_list.description, user_list.size_for_display, user_list.size_for_search FROM user_list",
          UserListSearchRow,
        );

        const items: ReadonlyArray<ManagedAudience> = rows
          .filter((r) => r.userList.id !== undefined)
          .map((r) => ({
            id: r.userList.id ?? "",
            name: r.userList.name ?? r.userList.id ?? "",
            description: r.userList.description ?? null,
            subtype: "custom" as const,
            approximateCountLowerBound:
              r.userList.sizeForSearch === undefined ? null : Number(r.userList.sizeForSearch),
            approximateCountUpperBound:
              r.userList.sizeForDisplay === undefined ? null : Number(r.userList.sizeForDisplay),
            customerFileSource: "USER_PROVIDED_ONLY",
            status: "ready",
            createdAt: null,
            updatedAt: null,
          }));
        return { items, nextCursor: null };
      }),

    createAudience: (reach) =>
      requireWrite(
        Effect.gen(function* () {
          const access = yield* accessFor(reach);
          const customerId = customerIdOf(reach.networkAccountId);
          const res = yield* callGcp(
            mutateCustomersUserLists({
              customerId,
              operations: [
                {
                  create: {
                    name: reach.name,
                    ...(reach.description === undefined ? {} : { description: reach.description }),
                    membershipLifeSpan: String(reach.retentionDays ?? 180),
                    crmBasedUserList: {
                      uploadKeyType: "CONTACT_INFO",
                      dataSourceType: "FIRST_PARTY",
                    },
                  },
                },
              ],
            }).pipe(google(access, {}, headers)),
          );

          const id = idFromResource(res.results?.[0]?.resourceName);
          return {
            id,
            name: reach.name,
            description: reach.description ?? null,
            subtype: reach.subtype,
            approximateCountLowerBound: 0,
            approximateCountUpperBound: 0,
            customerFileSource: reach.customerFileSource ?? "USER_PROVIDED_ONLY",
            status: "ready",
            createdAt: yield* DateTime.now,
            updatedAt: yield* DateTime.now,
          };
        }),
      ),

    addAudienceUsers: (reach) =>
      requireWrite(
        Effect.gen(function* () {
          const access = yield* accessFor(reach);
          const customerId = customerIdOf(reach.networkAccountId);
          const job = yield* callGcp(
            createCustomersOfflineUserDataJobs({
              customerId,
              job: {
                type: "CUSTOMER_MATCH_USER_LIST",
                customerMatchUserListMetadata: {
                  userList: `customers/${customerId}/userLists/${reach.audienceId}`,
                },
              },
            }).pipe(google(access, {}, headers)),
          );
          const jobResource = job.resourceName ?? "";
          if (jobResource !== "") {
            yield* callGcp(
              addOperationsCustomersOfflineUserDataJobs({
                resourceName: jobResource,
                enablePartialFailure: true,
                operations: reach.users.map((u) => ({
                  create: {
                    userIdentifiers: [
                      ...(u.emailHash === null ? [] : [{ hashedEmail: u.emailHash }]),
                      ...(u.phoneHash === null ? [] : [{ hashedPhoneNumber: u.phoneHash }]),
                    ],
                  },
                })),
              }).pipe(google(access, {}, headers)),
            );
            yield* callGcp(
              runCustomersOfflineUserDataJobs({ resourceName: jobResource }).pipe(
                google(access, {}, headers),
              ),
            );
          }

          return { receivedCount: reach.users.length, sessionId: jobResource || null };
        }),
      ),

    removeAudienceUsers: (reach) =>
      requireWrite(
        Effect.gen(function* () {
          const access = yield* accessFor(reach);
          const customerId = customerIdOf(reach.networkAccountId);
          const job = yield* callGcp(
            createCustomersOfflineUserDataJobs({
              customerId,
              job: {
                type: "CUSTOMER_MATCH_USER_LIST",
                customerMatchUserListMetadata: {
                  userList: `customers/${customerId}/userLists/${reach.audienceId}`,
                },
              },
            }).pipe(google(access, {}, headers)),
          );
          const jobResource = job.resourceName ?? "";
          if (jobResource !== "") {
            yield* callGcp(
              addOperationsCustomersOfflineUserDataJobs({
                resourceName: jobResource,
                enablePartialFailure: true,
                operations: reach.users.map((u) => ({
                  remove: {
                    userIdentifiers: [
                      ...(u.emailHash === null ? [] : [{ hashedEmail: u.emailHash }]),
                      ...(u.phoneHash === null ? [] : [{ hashedPhoneNumber: u.phoneHash }]),
                    ],
                  },
                })),
              }).pipe(google(access, {}, headers)),
            );
            yield* callGcp(
              runCustomersOfflineUserDataJobs({ resourceName: jobResource }).pipe(
                google(access, {}, headers),
              ),
            );
          }

          return { receivedCount: reach.users.length, sessionId: jobResource || null };
        }),
      ),

    listTrackingTags: (reach) =>
      Effect.gen(function* () {
        const access = yield* accessFor(reach);
        const customerId = customerIdOf(reach.networkAccountId);
        const rows = yield* gaql(
          access,
          customerId,
          "SELECT conversion_action.id, conversion_action.name, conversion_action.status, conversion_action.tag_snippets FROM conversion_action",
          ConversionActionRow,
        );

        return rows
          .filter((r) => r.conversionAction.id !== undefined)
          .map((r): ManagedTrackingTag => ({
            id: r.conversionAction.id ?? "",
            name: r.conversionAction.name ?? r.conversionAction.id ?? "",
            platform: "google",
            status: r.conversionAction.status ?? null,
            snippet: r.conversionAction.tagSnippets?.[0]?.globalSiteTag ?? null,
            automaticMatchingEnabled: null,
            lastFiredAt: null,
            createdAt: null,
          }));
      }),

    createTrackingTag: (reach) =>
      requireWrite(
        Effect.gen(function* () {
          const access = yield* accessFor(reach);
          const customerId = customerIdOf(reach.networkAccountId);
          const res = yield* callGcp(
            mutateCustomersConversionActions({
              customerId,
              operations: [
                {
                  create: {
                    name: reach.name,
                    type: "UPLOAD_CLICKS",
                    category: "PURCHASE",
                    status: "ENABLED",
                  },
                },
              ],
            }).pipe(google(access, {}, headers)),
          );

          return {
            id: idFromResource(res.results?.[0]?.resourceName),
            name: reach.name,
            platform: "google",
            status: "ENABLED",
            snippet: null,
            automaticMatchingEnabled: true,
            lastFiredAt: null,
            createdAt: yield* DateTime.now,
          };
        }),
      ),

    sendConversionEvents: (reach) =>
      requireWrite(
        Effect.gen(function* () {
          const access = yield* accessFor(reach);
          const customerId = customerIdOf(reach.networkAccountId);
          const actionResource = `customers/${customerId}/conversionActions/${reach.tagId}`;
          yield* callGcp(
            uploadClickConversionsCustomers({
              customerId,
              partialFailure: true,
              validateOnly: reach.testEventCode !== undefined && reach.testEventCode.trim() !== "",
              conversions: reach.events.map((e) => ({
                conversionAction: actionResource,
                conversionDateTime: DateTime.formatIso(e.eventTime)
                  .replace("T", " ")
                  .replace("Z", "+00:00"),
                ...(e.value === null ? {} : { conversionValue: e.value }),
                ...(e.currency === null ? {} : { currencyCode: e.currency }),
                ...(e.orderId === null ? {} : { orderId: e.orderId }),
                ...(e.userData.clickId === null ? {} : { gclid: e.userData.clickId }),
                userIdentifiers: [
                  ...(e.userData.emailHash === null ? [] : [{ hashedEmail: e.userData.emailHash }]),
                  ...(e.userData.phoneHash === null
                    ? []
                    : [{ hashedPhoneNumber: e.userData.phoneHash }]),
                ],
              })),
            }).pipe(google(access, {}, headers)),
          );

          return { receivedCount: reach.events.length };
        }),
      ),
  };
};
