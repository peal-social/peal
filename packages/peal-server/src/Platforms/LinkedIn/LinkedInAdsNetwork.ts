import {
  batchCreateConversionEvents,
  batchCreateDmpSegmentCompanies,
  batchCreateDmpSegmentUsers,
  createAccessToken,
  createAdAccountAdCampaign,
  createAdAccountAdCampaignGroup,
  createAdAccountCreative,
  createConversion,
  createDmpSegment,
  createLeadForm,
  deleteAdAccountAdCampaign,
  deleteAdAccountAdCampaignGroup,
  deleteAdAccountCreative,
  deleteDmpSegment,
  findAdAccountAdCampaignGroupsBySearch,
  findAdAccountAdCampaignsBySearch,
  findAdAccountAdCreativesBySearch,
  findAdAccountsBySearch,
  findAdAnalyticsByAnalytics,
  findAdBudgetPricingByCriteriaV2,
  findAdTargetingEntitiesByTypeahead,
  findAudienceCountsV2ByTargetingCriteriaV2,
  findConversionsByAccount,
  findDmpSegmentsByAccount,
  findLeadFormResponsesByOwner,
  findLeadFormsByOwner,
  getAdAccount,
  getAdAccountAdCampaign,
  getAdAccountAdCampaignGroup,
  getAdAccountCreative,
  getDmpSegment,
  getIdentityMe,
  getLeadForm,
  updateAdAccountAdCampaign,
  updateAdAccountAdCampaignGroup,
  updateAdAccountCreative,
  updateDmpSegment,
} from "@distilled.cloud/linkedin/linkedin";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type {
  AdEntityStatus,
  AdObjective,
  AdTargetingSpec,
  AdWritableStatus,
} from "peal-contract/AdsSchemas";
import type { AdInsightRow } from "peal-contract/AdsSchemasB2";
import type { AdTargetingOption, AdTargetingOptionType } from "peal-contract/AdsSchemasC1";
import type { AccountStatus } from "peal-domain-ads/AdAccount/AccountStatus";
import { Currency } from "peal-domain-ads/Money";
import { NetworkAccountId } from "peal-domain-ads/Network";
import {
  NetworkRefused,
  NetworkUnavailable,
  OutcomeUnknown,
  TokenRejected,
} from "peal-domain-ads/Placement/NetworkErrors";
import type { Campaign, InsightDay, Snapshot } from "peal-domain-ads/Reads/Insights";
import { TimeZone } from "peal-domain-ads/TimeZone";
import type {
  ManagedAd,
  ManagedAdSet,
  ManagedAudience,
  ManagedCampaign,
  ManagedLead,
  ManagedLeadForm,
  ManagedTrackingTag,
  ManagementReads,
  ManagementWrites,
  NetworkManagementAdapter,
} from "../../Ads/ManagementTypes.ts";
import type { ListedAccount, NetworkAdapter, NetworkSignIn } from "../../Ads/NetworkAdapter.ts";
import { SignInFailed } from "../../Ads/SignInFailed.ts";
import { type OAuthClient, oauthClientOf } from "../OAuthCode.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { type Failed, onLinkedIn, tokenOf } from "./LinkedInApi.ts";
import {
  defaultLinkedInVersion,
  type LinkedInSettings,
  linkedinSettings,
} from "./LinkedInSettings.ts";

export interface LinkedInAdsSettings {
  readonly client: OAuthClient;
  readonly linkedIn: LinkedInSettings;
}

const linkedinAdsScopes = ["openid", "rw_ads", "r_ads_reporting", "r_organization_admin"];

const accountIdOf = (networkAccountId: NetworkAccountId): string =>
  networkAccountId.slice(networkAccountId.indexOf(":") + 1);

const accountUrnOf = (networkAccountId: NetworkAccountId): string =>
  `urn:li:sponsoredAccount:${accountIdOf(networkAccountId)}`;

const urnIdOf = (urn: string | number | undefined): string => {
  if (urn === undefined) return "";
  const s = String(urn);
  const idx = s.lastIndexOf(":");
  return idx === -1 ? s : s.slice(idx + 1);
};

const createdIdOf = (res: unknown): string => {
  if (typeof res !== "object" || res === null) return "";
  const rec = res as Record<string, unknown>;
  const raw = rec["xRestliId"] ?? rec["id"];
  if (typeof raw === "string") return urnIdOf(raw);
  if (typeof raw === "number") return String(raw);
  return "";
};

const readFailure = (failed: Failed): ManagementReads => {
  if (failed._tag === "NoAnswer") {
    return NetworkUnavailable.make({
      code: failed.noAnswer.reason ?? "noAnswer",
      retryAfterMillis: null,
    });
  }
  if (failed._tag === "Unreadable") {
    return NetworkUnavailable.make({ code: "unreadableAnswer", retryAfterMillis: null });
  }
  if (failed.status === 401 && failed.own) return TokenRejected.make();
  if (failed.status === 429 || failed.status >= 500) {
    return NetworkUnavailable.make({
      code: failed.error.code ?? `http${failed.status}`,
      retryAfterMillis: failed.retryAfterMillis,
    });
  }
  if (failed.status === 404) {
    return NetworkRefused.make({ kind: "other", code: "objectNotFound" });
  }
  return NetworkRefused.make({
    kind: failed.status === 403 ? "permission" : "other",
    code: failed.error.code ?? `http${failed.status}`,
  });
};

const writeFailure = (failed: Failed): ManagementWrites => {
  if (failed._tag === "NoAnswer" && failed.noAnswer.sent) {
    return OutcomeUnknown.make();
  }
  return readFailure(failed);
};

const accountStatusOf = (status: string | undefined): AccountStatus => {
  switch ((status ?? "").toUpperCase()) {
    case "ACTIVE":
      return "active";
    case "CANCELED":
    case "DRAFT":
    case "PENDING_DELETION":
      return "closed";
    case "CREATIVE_DISABLED":
    case "BILLING_HOLD":
      return "disabled";
    default:
      return "unknown";
  }
};

const entityStatusOf = (status: string | undefined): AdEntityStatus => {
  switch ((status ?? "").toUpperCase()) {
    case "ACTIVE":
      return "active";
    case "PAUSED":
    case "DRAFT":
      return "paused";
    case "ARCHIVED":
    case "CANCELED":
      return "archived";
    case "COMPLETED":
      return "completed";
    case "PENDING_REVIEW":
      return "inReview";
    case "REJECTED":
      return "rejected";
    default:
      return "other";
  }
};

const toLinkedInStatus = (status: AdWritableStatus): string => {
  switch (status) {
    case "active":
      return "ACTIVE";
    case "archived":
      return "ARCHIVED";
    default:
      return "PAUSED";
  }
};

const toLinkedInObjective = (objective: AdObjective | undefined): string => {
  switch (objective) {
    case "awareness":
      return "BRAND_AWARENESS";
    case "engagement":
      return "ENGAGEMENT";
    case "leads":
      return "LEAD_GENERATION";
    case "videoViews":
      return "VIDEO_VIEWS";
    case "sales":
      return "WEBSITE_CONVERSIONS";
    default:
      return "WEBSITE_VISITS";
  }
};

const toLinkedInFacet = (type: AdTargetingOptionType | undefined): string => {
  switch (type) {
    case "jobTitle":
      return "urn:li:adTargetingFacet:titles";
    case "industry":
      return "urn:li:adTargetingFacet:industries";
    case "employer":
      return "urn:li:adTargetingFacet:employers";
    case "location":
      return "urn:li:adTargetingFacet:locations";
    default:
      return "urn:li:adTargetingFacet:skills";
  }
};

const toLinkedInMoney = (minorUnits: number, currency: string) => ({
  amount: (minorUnits / 100).toFixed(2),
  currencyCode: currency,
});

const minorUnitsOfDecimal = (raw: string | number | undefined): number => {
  if (raw === undefined) return 0;
  const num = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(num) ? Math.ceil(num * 100) : 0;
};

const parseDateParts = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return { year: y ?? 2026, month: m ?? 1, day: d ?? 1 };
};

const toTargetingCriteria = (targeting: AdTargetingSpec) => {
  const andClauses: Array<{ readonly or: Record<string, Array<string>> }> = [
    {
      or: {
        "urn:li:adTargetingFacet:locations": targeting.countries.map(
          (code) => `urn:li:geo:${code}`,
        ),
      },
    },
  ];
  if (targeting.jobTitles !== undefined && targeting.jobTitles.length > 0) {
    andClauses.push({ or: { "urn:li:adTargetingFacet:titles": [...targeting.jobTitles] } });
  }
  if (targeting.industries !== undefined && targeting.industries.length > 0) {
    andClauses.push({ or: { "urn:li:adTargetingFacet:industries": [...targeting.industries] } });
  }
  if (targeting.companySizes !== undefined && targeting.companySizes.length > 0) {
    andClauses.push({
      or: { "urn:li:adTargetingFacet:staffCountRanges": [...targeting.companySizes] },
    });
  }
  if (targeting.seniorities !== undefined && targeting.seniorities.length > 0) {
    andClauses.push({ or: { "urn:li:adTargetingFacet:seniorities": [...targeting.seniorities] } });
  }
  return { include: { and: andClauses } };
};

const pivotForBreakdowns = (breakdowns: ReadonlyArray<string>): string => {
  if (breakdowns.includes("country") || breakdowns.includes("region")) return "MEMBER_COUNTRY_V2";
  return "CAMPAIGN";
};

/**
 * Loads LinkedIn Ads settings from `LINKEDIN_ADS_CLIENT_ID`/`LINKEDIN_ADS_CLIENT_SECRET`,
 * falling back to `LINKEDIN_PAGES_CLIENT_ID` or `LINKEDIN_CLIENT_ID` when unset.
 */
export const linkedinAdsSettings = Effect.gen(function* () {
  const dedicated = yield* oauthClientOf("LINKEDIN_ADS");
  const base = yield* linkedinSettings;
  const client = dedicated ?? base?.pages ?? base?.profiles ?? null;
  if (client === null) return null;
  const linkedIn: LinkedInSettings = base ?? {
    profiles: null,
    pages: client,
    api: new URL("https://api.linkedin.com"),
    authorization: new URL("https://www.linkedin.com/oauth/v2/authorization"),
    token: new URL("https://www.linkedin.com/oauth/v2/accessToken"),
    version: yield* Config.String("LINKEDIN_API_VERSION").pipe(
      Config.withDefault(defaultLinkedInVersion),
    ),
    inbox: false,
    dailyCommentCalls: { app: 200, perMember: 40 },
    processingPoll: 5_000 as never,
    processingPolls: 120,
  };
  return { client, linkedIn } satisfies LinkedInAdsSettings;
});

/**
 * LinkedIn Marketing API `NetworkAdapter`: OAuth sign-in, standalone & Sponsored Content
 * campaigns/ad groups/creatives, B2B firmographic targeting & breakdowns, lead forms,
 * contact/company DMP audiences (SHA-256 hashed), and Conversions API.
 */
export const linkedinAdsNetwork = (settings: LinkedInAdsSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const call = (token: Redacted.Redacted<string> | null) =>
      onLinkedIn(http, settings.linkedIn, token === null ? null : Redacted.value(token));

    const signIn: NetworkSignIn = {
      authorizationUrl: ({ state, redirectUri }) => {
        const url = new URL(settings.linkedIn.authorization.href);
        url.search = new URLSearchParams({
          response_type: "code",
          client_id: settings.client.clientId,
          redirect_uri: redirectUri,
          state,
          scope: linkedinAdsScopes.join(" "),
        }).toString();
        return url.href;
      },
      exchange: ({ code, redirectUri }) =>
        Effect.gen(function* () {
          const tokenRes = yield* createAccessToken({
            grant_type: "authorization_code",
            code,
            redirect_uri: redirectUri,
            client_id: settings.client.clientId,
            client_secret: Redacted.value(settings.client.clientSecret),
          }).pipe(
            call(null),
            Effect.mapError((f) =>
              f._tag === "NoAnswer"
                ? NetworkUnavailable.make({
                    code: f.noAnswer.reason ?? "noAnswer",
                    retryAfterMillis: null,
                  })
                : SignInFailed.make({ reason: "codeRejected" }),
            ),
          );
          const parsed = tokenOf(tokenRes);
          if (Option.isNone(parsed)) {
            return yield* SignInFailed.make({ reason: "codeRejected" });
          }
          const access = Redacted.make(parsed.value.access_token);
          const me = yield* getIdentityMe({}).pipe(
            call(access),
            Effect.mapError(() => SignInFailed.make({ reason: "codeRejected" })),
          );
          return { person: String(me.id ?? "linkedin-member"), token: access };
        }),
      accounts: (token) =>
        findAdAccountsBySearch({}).pipe(
          call(token),
          Effect.mapError(readFailure),
          Effect.map((res) => {
            const accounts: Array<ListedAccount> = [];
            for (const el of res.elements ?? []) {
              const id = el.id === undefined ? "" : String(el.id);
              const currency = Schema.decodeUnknownOption(Currency)(el.currency);
              if (id === "" || Option.isNone(currency)) continue;
              accounts.push({
                networkAccountId: NetworkAccountId.make(`linkedin:${id}`),
                name: el.name ?? `LinkedIn Account ${id}`,
                currency: currency.value,
                timeZone: TimeZone.make("UTC"),
                status: accountStatusOf(el.status),
              });
            }
            return { accounts, complete: true };
          }),
        ),
    };

    const management: NetworkManagementAdapter = {
      listCampaigns: (reach) =>
        findAdAccountAdCampaignGroupsBySearch({
          adAccountId: accountIdOf(reach.networkAccountId),
        }).pipe(
          call(reach.token),
          Effect.mapError(readFailure),
          Effect.map((res) => ({
            items: (res.elements ?? []).map((el): ManagedCampaign => ({
              id: String(el.id ?? ""),
              name: el.name ?? String(el.id ?? ""),
              status: entityStatusOf(el.status),
              objective: null,
              buyingType: "AUCTION",
              dailyBudget: null,
              lifetimeBudget: null,
              spendCap: null,
              createdAt: null,
              updatedAt: null,
            })),
            nextCursor: null,
          })),
        ),

      getCampaign: (reach) =>
        getAdAccountAdCampaignGroup({
          adAccountId: accountIdOf(reach.networkAccountId),
          adCampaignGroupId: reach.campaignId,
        }).pipe(
          call(reach.token),
          Effect.mapError(readFailure),
          Effect.map((el): ManagedCampaign => ({
            id: String(el.id ?? reach.campaignId),
            name: el.name ?? reach.campaignId,
            status: entityStatusOf(el.status),
            objective: null,
            buyingType: "AUCTION",
            dailyBudget: null,
            lifetimeBudget: null,
            spendCap: null,
            createdAt: null,
            updatedAt: null,
          })),
        ),

      createCampaign: (reach) =>
        createAdAccountAdCampaignGroup({
          adAccountId: accountIdOf(reach.networkAccountId),
          account: accountUrnOf(reach.networkAccountId),
          name: reach.name,
          status: "PAUSED",
          ...(reach.budget === undefined
            ? {}
            : { totalBudget: toLinkedInMoney(reach.budget.amount, "USD") }),
        }).pipe(
          call(reach.token),
          Effect.mapError(writeFailure),
          Effect.flatMap((res) =>
            DateTime.now.pipe(
              Effect.map((now): ManagedCampaign => ({
                id: createdIdOf(res),
                name: reach.name,
                status: "paused",
                objective: toLinkedInObjective(reach.objective),
                buyingType: "AUCTION",
                dailyBudget: reach.budget?.type === "daily" ? reach.budget.amount : null,
                lifetimeBudget: reach.budget?.type === "lifetime" ? reach.budget.amount : null,
                spendCap: reach.spendCap ?? null,
                createdAt: now,
                updatedAt: now,
              })),
            ),
          ),
        ),

      updateCampaign: (reach) =>
        updateAdAccountAdCampaignGroup({
          adAccountId: accountIdOf(reach.networkAccountId),
          adCampaignGroupId: reach.campaignId,
          patch: {
            _set:
              reach.budget === undefined
                ? {}
                : { totalBudget: toLinkedInMoney(reach.budget.amount, "USD") },
          },
        }).pipe(
          call(reach.token),
          Effect.mapError(writeFailure),
          Effect.flatMap(() => DateTime.now),
          Effect.map((now): ManagedCampaign => ({
            id: reach.campaignId,
            name: reach.name ?? reach.campaignId,
            status: "paused",
            objective: null,
            buyingType: "AUCTION",
            dailyBudget: reach.budget?.type === "daily" ? reach.budget.amount : null,
            lifetimeBudget: reach.budget?.type === "lifetime" ? reach.budget.amount : null,
            spendCap: reach.spendCap ?? null,
            createdAt: null,
            updatedAt: now,
          })),
        ),

      deleteCampaign: (reach) =>
        deleteAdAccountAdCampaignGroup({
          adAccountId: accountIdOf(reach.networkAccountId),
          adCampaignGroupId: reach.campaignId,
        }).pipe(call(reach.token), Effect.asVoid, Effect.mapError(writeFailure)),

      setCampaignStatus: (reach) =>
        updateAdAccountAdCampaignGroup({
          adAccountId: accountIdOf(reach.networkAccountId),
          adCampaignGroupId: reach.campaignId,
          patch: { _set: { status: toLinkedInStatus(reach.status) } },
        }).pipe(
          call(reach.token),
          Effect.mapError(writeFailure),
          Effect.flatMap(() => DateTime.now),
          Effect.map((now): ManagedCampaign => ({
            id: reach.campaignId,
            name: reach.campaignId,
            status: reach.status,
            objective: null,
            buyingType: "AUCTION",
            dailyBudget: null,
            lifetimeBudget: null,
            spendCap: null,
            createdAt: null,
            updatedAt: now,
          })),
        ),

      listAdSets: (reach) =>
        findAdAccountAdCampaignsBySearch({ adAccountId: accountIdOf(reach.networkAccountId) }).pipe(
          call(reach.token),
          Effect.mapError(readFailure),
          Effect.map((res) => ({
            items: (res.elements ?? [])
              .filter(
                (el) =>
                  reach.campaignId === undefined || urnIdOf(el.campaignGroup) === reach.campaignId,
              )
              .map((el): ManagedAdSet => ({
                id: String(el.id ?? ""),
                campaignId: urnIdOf(el.campaignGroup),
                name: el.name ?? String(el.id ?? ""),
                status: entityStatusOf(el.status),
                optimizationGoal: el.optimizationTargetType ?? null,
                billingEvent: el.costType ?? null,
                bidStrategy: el.costType ?? null,
                bidAmount:
                  el.unitCost?.amount === undefined
                    ? null
                    : minorUnitsOfDecimal(el.unitCost.amount),
                dailyBudget:
                  el.dailyBudget?.amount === undefined
                    ? null
                    : minorUnitsOfDecimal(el.dailyBudget.amount),
                lifetimeBudget: null,
                startsAt: null,
                endsAt: null,
                targeting: null,
              })),
            nextCursor: null,
          })),
        ),

      getAdSet: (reach) =>
        getAdAccountAdCampaign({
          adAccountId: accountIdOf(reach.networkAccountId),
          adCampaignId: reach.adSetId,
        }).pipe(
          call(reach.token),
          Effect.mapError(readFailure),
          Effect.map((el): ManagedAdSet => ({
            id: String(el.id ?? reach.adSetId),
            campaignId: urnIdOf(el.campaignGroup),
            name: el.name ?? reach.adSetId,
            status: entityStatusOf(el.status),
            optimizationGoal: el.optimizationTargetType ?? null,
            billingEvent: el.costType ?? null,
            bidStrategy: el.costType ?? null,
            bidAmount:
              el.unitCost?.amount === undefined ? null : minorUnitsOfDecimal(el.unitCost.amount),
            dailyBudget:
              el.dailyBudget?.amount === undefined
                ? null
                : minorUnitsOfDecimal(el.dailyBudget.amount),
            lifetimeBudget: null,
            startsAt: null,
            endsAt: null,
            targeting: null,
          })),
        ),

      createAdSet: (reach) =>
        createAdAccountAdCampaign({
          adAccountId: accountIdOf(reach.networkAccountId),
          account: accountUrnOf(reach.networkAccountId),
          campaignGroup: `urn:li:sponsoredCampaignGroup:${reach.campaignId}`,
          name: reach.name,
          status: "PAUSED",
          type: "SPONSORED_UPDATES",
          objectiveType: toLinkedInObjective(reach.objective),
          costType: "CPM",
          ...(reach.budget.type === "daily"
            ? { dailyBudget: toLinkedInMoney(reach.budget.amount, "USD") }
            : { totalBudget: toLinkedInMoney(reach.budget.amount, "USD") }),
          runSchedule: {
            start: DateTime.toEpochMillis(reach.startsAt),
            end: DateTime.toEpochMillis(reach.endsAt),
          },
          targetingCriteria: toTargetingCriteria(reach.targeting),
        }).pipe(
          call(reach.token),
          Effect.mapError(writeFailure),
          Effect.map((res): ManagedAdSet => ({
            id: createdIdOf(res),
            campaignId: reach.campaignId,
            name: reach.name,
            status: "paused",
            optimizationGoal: reach.optimizationGoal ?? null,
            billingEvent: "CPM",
            bidStrategy: reach.bidStrategy ?? null,
            bidAmount: reach.bidAmount ?? null,
            dailyBudget: reach.budget.type === "daily" ? reach.budget.amount : null,
            lifetimeBudget: reach.budget.type === "lifetime" ? reach.budget.amount : null,
            startsAt: reach.startsAt,
            endsAt: reach.endsAt,
            targeting: reach.targeting,
          })),
        ),

      updateAdSet: (reach) =>
        updateAdAccountAdCampaign({
          adAccountId: accountIdOf(reach.networkAccountId),
          adCampaignId: reach.adSetId,
          patch: {
            _set: {
              ...(reach.budget?.type === "daily"
                ? { dailyBudget: toLinkedInMoney(reach.budget.amount, "USD") }
                : {}),
              ...(reach.budget?.type === "lifetime"
                ? { totalBudget: toLinkedInMoney(reach.budget.amount, "USD") }
                : {}),
            },
          },
        }).pipe(
          call(reach.token),
          Effect.mapError(writeFailure),
          Effect.map((): ManagedAdSet => ({
            id: reach.adSetId,
            campaignId: "",
            name: reach.name ?? reach.adSetId,
            status: "paused",
            optimizationGoal: null,
            billingEvent: null,
            bidStrategy: null,
            bidAmount: reach.bidAmount ?? null,
            dailyBudget: reach.budget?.type === "daily" ? reach.budget.amount : null,
            lifetimeBudget: reach.budget?.type === "lifetime" ? reach.budget.amount : null,
            startsAt: null,
            endsAt: reach.endsAt ?? null,
            targeting: reach.targeting ?? null,
          })),
        ),

      deleteAdSet: (reach) =>
        deleteAdAccountAdCampaign({
          adAccountId: accountIdOf(reach.networkAccountId),
          adCampaignId: reach.adSetId,
        }).pipe(call(reach.token), Effect.asVoid, Effect.mapError(writeFailure)),

      setAdSetStatus: (reach) =>
        updateAdAccountAdCampaign({
          adAccountId: accountIdOf(reach.networkAccountId),
          adCampaignId: reach.adSetId,
          patch: { _set: { status: toLinkedInStatus(reach.status) } },
        }).pipe(
          call(reach.token),
          Effect.mapError(writeFailure),
          Effect.map((): ManagedAdSet => ({
            id: reach.adSetId,
            campaignId: "",
            name: reach.adSetId,
            status: reach.status,
            optimizationGoal: null,
            billingEvent: null,
            bidStrategy: null,
            bidAmount: null,
            dailyBudget: null,
            lifetimeBudget: null,
            startsAt: null,
            endsAt: null,
            targeting: null,
          })),
        ),

      listAds: (reach) =>
        findAdAccountAdCreativesBySearch({ adAccountId: accountIdOf(reach.networkAccountId) }).pipe(
          call(reach.token),
          Effect.mapError(readFailure),
          Effect.map((res) => {
            const rawElements = res["elements"];
            const elements = Array.isArray(rawElements)
              ? (rawElements as ReadonlyArray<{
                  readonly id?: string | undefined;
                  readonly campaign?: string | undefined;
                  readonly name?: string | undefined;
                  readonly intendedStatus?: string | undefined;
                }>)
              : [];
            return {
              items: elements
                .filter(
                  (el) => reach.adSetId === undefined || urnIdOf(el.campaign) === reach.adSetId,
                )
                .map((el): ManagedAd => ({
                  id: urnIdOf(el.id),
                  campaignId: null,
                  adSetId: urnIdOf(el.campaign),
                  creativeId: urnIdOf(el.id),
                  name: el.name ?? urnIdOf(el.id),
                  status: entityStatusOf(el.intendedStatus),
                  effectiveStatus: el.intendedStatus ?? null,
                  createdAt: null,
                })),
              nextCursor: null,
            };
          }),
        ),

      getAd: (reach) =>
        getAdAccountCreative({
          adAccountId: accountIdOf(reach.networkAccountId),
          creativeId: `urn:li:sponsoredCreative:${reach.adId}`,
        }).pipe(
          call(reach.token),
          Effect.mapError(readFailure),
          Effect.map((el): ManagedAd => ({
            id: urnIdOf(el.id) || reach.adId,
            campaignId: null,
            adSetId: urnIdOf(el.campaign),
            creativeId: urnIdOf(el.id) || reach.adId,
            name: el.name ?? reach.adId,
            status: entityStatusOf(el.intendedStatus),
            effectiveStatus: el.intendedStatus ?? null,
            createdAt: null,
          })),
        ),

      createAd: (reach) =>
        createAdAccountCreative({
          adAccountId: accountIdOf(reach.networkAccountId),
          campaign: `urn:li:sponsoredCampaign:${reach.adSetId}`,
          intendedStatus: "PAUSED",
          ...(reach.creative.creativeId === undefined
            ? {}
            : { content: { reference: reach.creative.creativeId } }),
        }).pipe(
          call(reach.token),
          Effect.mapError(writeFailure),
          Effect.flatMap((res) =>
            DateTime.now.pipe(
              Effect.map((now): ManagedAd => ({
                id: createdIdOf(res),
                campaignId: null,
                adSetId: reach.adSetId,
                creativeId: createdIdOf(res),
                name: reach.name,
                status: "paused",
                effectiveStatus: "PAUSED",
                createdAt: now,
              })),
            ),
          ),
        ),

      deleteAd: (reach) =>
        deleteAdAccountCreative({
          adAccountId: accountIdOf(reach.networkAccountId),
          creativeId: `urn:li:sponsoredCreative:${reach.adId}`,
        }).pipe(call(reach.token), Effect.asVoid, Effect.mapError(writeFailure)),

      setAdStatus: (reach) =>
        updateAdAccountCreative({
          adAccountId: accountIdOf(reach.networkAccountId),
          creativeId: `urn:li:sponsoredCreative:${reach.adId}`,
          patch: { _set: { intendedStatus: toLinkedInStatus(reach.status) } },
        }).pipe(
          call(reach.token),
          Effect.mapError(writeFailure),
          Effect.map((): ManagedAd => ({
            id: reach.adId,
            campaignId: null,
            adSetId: "",
            creativeId: reach.adId,
            name: reach.adId,
            status: reach.status,
            effectiveStatus: toLinkedInStatus(reach.status),
            createdAt: null,
          })),
        ),

      queryInsights: (reach) => {
        const start = parseDateParts(reach.since);
        return findAdAnalyticsByAnalytics({
          accounts: [accountUrnOf(reach.networkAccountId)],
          pivot: pivotForBreakdowns(reach.breakdowns),
          timeGranularity: reach.timeIncrement === "monthly" ? "MONTHLY" : "DAILY",
          dateRange_start_year: start.year,
          dateRange_start_month: start.month,
          dateRange_start_day: start.day,
          fields: "impressions,clicks,costInLocalCurrency,externalWebsiteConversions,pivotValues",
        }).pipe(
          call(reach.token),
          Effect.mapError(readFailure),
          Effect.map((res) =>
            (res.elements ?? []).map((el): AdInsightRow => {
              const spend = minorUnitsOfDecimal(el.costInLocalCurrency);
              const impressions = el.impressions ?? 0;
              const clicks = el.clicks ?? 0;
              const results = el.externalWebsiteConversions ?? null;
              return {
                objectId: el.pivotValues?.[0] === undefined ? null : urnIdOf(el.pivotValues[0]),
                objectName: null,
                day: null,
                spend,
                impressions,
                reach: null,
                clicks,
                results,
                ctr: impressions > 0 ? Number(((clicks / impressions) * 100).toFixed(4)) : null,
                cpc: clicks > 0 ? Math.round(spend / clicks) : null,
                cpm: impressions > 0 ? Math.round((spend * 1000) / impressions) : null,
                breakdowns:
                  el.pivotValues?.[0] === undefined ? {} : { pivot: String(el.pivotValues[0]) },
              };
            }),
          ),
        );
      },

      searchTargeting: (reach) =>
        findAdTargetingEntitiesByTypeahead({
          facet: toLinkedInFacet(reach.type),
          query: reach.q,
        }).pipe(
          call(reach.token),
          Effect.mapError(readFailure),
          Effect.map((res) =>
            (res.elements ?? []).slice(0, reach.limit ?? 25).map((el): AdTargetingOption => ({
              id: el.urn ?? el.name ?? reach.q,
              name: el.name ?? el.urn ?? reach.q,
              type: reach.type ?? "other",
              path: [toLinkedInFacet(reach.type)],
              description: null,
              audienceSizeLowerBound: null,
              audienceSizeUpperBound: null,
            })),
          ),
        ),

      estimateReach: (reach) =>
        findAudienceCountsV2ByTargetingCriteriaV2({
          targetingCriteria: toTargetingCriteria(reach.targeting),
        }).pipe(
          call(reach.token),
          Effect.mapError(readFailure),
          Effect.map((res) => {
            const first = res.elements?.[0];
            return {
              estimateReady: first !== undefined,
              usersLowerBound: first?.total ?? null,
              usersUpperBound: first?.active ?? first?.total ?? null,
            };
          }),
        ),

      estimateBidPricing: (reach) =>
        findAdBudgetPricingByCriteriaV2({
          account: accountUrnOf(reach.networkAccountId),
          bidType: "CPM",
          campaignType: "SPONSORED_UPDATES",
          objectiveType: "WEBSITE_VISITS",
          targetingCriteria: toTargetingCriteria(reach.targeting),
        }).pipe(
          call(reach.token),
          Effect.mapError(readFailure),
          Effect.map((res) => {
            const first = res.elements?.[0];
            return {
              estimateReady: first !== undefined,
              suggestedBidMin:
                first?.bidLimits?.min?.amount === undefined
                  ? null
                  : minorUnitsOfDecimal(first.bidLimits.min.amount),
              suggestedBidMedian:
                first?.suggestedBid?.default?.amount === undefined
                  ? null
                  : minorUnitsOfDecimal(first.suggestedBid.default.amount),
              suggestedBidMax:
                first?.bidLimits?.max?.amount === undefined
                  ? null
                  : minorUnitsOfDecimal(first.bidLimits.max.amount),
              estimatedDailyReachLowerBound: null,
              estimatedDailyReachUpperBound: null,
            };
          }),
        ),

      listAudiences: (reach) =>
        findDmpSegmentsByAccount({ account: accountUrnOf(reach.networkAccountId) }).pipe(
          call(reach.token),
          Effect.mapError(readFailure),
          Effect.map((res) => ({
            items: (res.elements ?? []).map((el): ManagedAudience => ({
              id: String(el.id ?? ""),
              name: el.name ?? String(el.id ?? ""),
              description: null,
              subtype: el.type === "COMPANY" ? "companyList" : "custom",
              approximateCountLowerBound: null,
              approximateCountUpperBound: null,
              customerFileSource: "USER_PROVIDED_ONLY",
              status: el.destinations?.[0]?.status ?? null,
              createdAt: null,
              updatedAt: null,
            })),
            nextCursor: null,
          })),
        ),

      getAudience: (reach) =>
        getDmpSegment({ dmpSegmentId: reach.audienceId }).pipe(
          call(reach.token),
          Effect.mapError(readFailure),
          Effect.map((el): ManagedAudience => ({
            id: String(el.id ?? reach.audienceId),
            name: el.name ?? reach.audienceId,
            description: null,
            subtype: el.type === "COMPANY" ? "companyList" : "custom",
            approximateCountLowerBound: null,
            approximateCountUpperBound: null,
            customerFileSource: "USER_PROVIDED_ONLY",
            status: el.destinations?.[0]?.status ?? null,
            createdAt: null,
            updatedAt: null,
          })),
        ),

      createAudience: (reach) =>
        createDmpSegment({
          account: accountUrnOf(reach.networkAccountId),
          name: reach.name,
          sourcePlatform: "LIST_UPLOAD",
          type: reach.subtype === "companyList" ? "COMPANY" : "USER",
        }).pipe(
          call(reach.token),
          Effect.mapError(writeFailure),
          Effect.flatMap((res) =>
            DateTime.now.pipe(
              Effect.map((now): ManagedAudience => ({
                id: res.xRestliId ?? "",
                name: reach.name,
                description: reach.description ?? null,
                subtype: reach.subtype,
                approximateCountLowerBound: 0,
                approximateCountUpperBound: 0,
                customerFileSource: reach.customerFileSource ?? "USER_PROVIDED_ONLY",
                status: "BUILDING",
                createdAt: now,
                updatedAt: now,
              })),
            ),
          ),
        ),

      updateAudience: (reach) =>
        updateDmpSegment({
          dmpSegmentId: reach.audienceId,
          ...(reach.name === undefined ? {} : { name: reach.name }),
        }).pipe(
          call(reach.token),
          Effect.mapError(writeFailure),
          Effect.flatMap(() => DateTime.now),
          Effect.map((now): ManagedAudience => ({
            id: reach.audienceId,
            name: reach.name ?? reach.audienceId,
            description: reach.description ?? null,
            subtype: "custom",
            approximateCountLowerBound: null,
            approximateCountUpperBound: null,
            customerFileSource: null,
            status: null,
            createdAt: null,
            updatedAt: now,
          })),
        ),

      deleteAudience: (reach) =>
        deleteDmpSegment({ dmpSegmentId: reach.audienceId }).pipe(
          call(reach.token),
          Effect.asVoid,
          Effect.mapError(writeFailure),
        ),

      addAudienceUsers: (reach) =>
        batchCreateDmpSegmentUsers({
          dmpSegmentId: reach.audienceId,
          elements: reach.users.map((u) => ({
            action: "ADD",
            userIds: u.emailHash === null ? [] : [{ idType: "SHA256_EMAIL", idValue: u.emailHash }],
          })),
        }).pipe(
          call(reach.token),
          Effect.mapError(writeFailure),
          Effect.as({ receivedCount: reach.users.length, sessionId: null }),
        ),

      removeAudienceUsers: (reach) =>
        batchCreateDmpSegmentUsers({
          dmpSegmentId: reach.audienceId,
          elements: reach.users.map((u) => ({
            action: "REMOVE",
            userIds: u.emailHash === null ? [] : [{ idType: "SHA256_EMAIL", idValue: u.emailHash }],
          })),
        }).pipe(
          call(reach.token),
          Effect.mapError(writeFailure),
          Effect.as({ receivedCount: reach.users.length, sessionId: null }),
        ),

      addAudienceCompanies: (reach) =>
        batchCreateDmpSegmentCompanies({
          dmpSegmentId: reach.audienceId,
          elements: reach.companies.map((c) => ({
            action: "ADD",
            ...(c.companyName === undefined ? {} : { companyName: c.companyName }),
            ...(c.companyDomain === undefined ? {} : { companyPageUrl: c.companyDomain }),
            ...(c.country === undefined ? {} : { country: c.country }),
            ...(c.stockSymbol === undefined ? {} : { stockSymbol: c.stockSymbol }),
          })),
        }).pipe(
          call(reach.token),
          Effect.mapError(writeFailure),
          Effect.as({ receivedCount: reach.companies.length }),
        ),

      listLeadForms: (reach) =>
        findLeadFormsByOwner({
          owner: { organization: reach.pageId ?? accountUrnOf(reach.networkAccountId) },
          count: reach.limit ?? 50,
        }).pipe(
          call(reach.token),
          Effect.mapError(readFailure),
          Effect.map((res) => ({
            items: (res.elements ?? []).map((el): ManagedLeadForm => ({
              id: String(el.id ?? ""),
              pageId: reach.pageId ?? null,
              name: el.name ?? String(el.id ?? ""),
              status: el.state ?? null,
              locale: null,
              privacyPolicyUrl: null,
              leadsCount: null,
              questions: [],
              createdAt: null,
            })),
            nextCursor: null,
          })),
        ),

      getLeadForm: (reach) =>
        getLeadForm({ leadFormId: reach.formId }).pipe(
          call(reach.token),
          Effect.mapError(readFailure),
          Effect.map((el): ManagedLeadForm => ({
            id: String(el.id ?? reach.formId),
            pageId: null,
            name: el.name ?? reach.formId,
            status: el.state ?? null,
            locale: null,
            privacyPolicyUrl: null,
            leadsCount: null,
            questions: [],
            createdAt: null,
          })),
        ),

      createLeadForm: (reach) =>
        createLeadForm({
          name: reach.name,
          owner: { sponsoredAccount: accountUrnOf(reach.networkAccountId) },
        }).pipe(
          call(reach.token),
          Effect.mapError(writeFailure),
          Effect.flatMap((res) =>
            DateTime.now.pipe(
              Effect.map((now): ManagedLeadForm => ({
                id: res.xRestliId ?? "",
                pageId: reach.pageId,
                name: reach.name,
                status: "ACTIVE",
                locale: reach.locale ?? null,
                privacyPolicyUrl: reach.privacyPolicyUrl,
                leadsCount: 0,
                questions: [...reach.questions],
                createdAt: now,
              })),
            ),
          ),
        ),

      listLeads: (reach) =>
        findLeadFormResponsesByOwner({
          owner: { sponsoredAccount: accountUrnOf(reach.networkAccountId) },
          ...(reach.formId === undefined ? {} : { versionedLeadGenFormUrn: reach.formId }),
        }).pipe(
          call(reach.token),
          Effect.mapError(readFailure),
          Effect.map((res) => ({
            items: (res.elements ?? []).map((el): ManagedLead => ({
              id: String(el.id ?? ""),
              formId: reach.formId ?? String(el.versionedLeadGenFormUrn ?? ""),
              adId: null,
              campaignId: null,
              isTest: el.testLead === true,
              fields: [],
              createdAt: null,
            })),
            nextCursor: null,
          })),
        ),

      listTrackingTags: (reach) =>
        findConversionsByAccount({ account: accountUrnOf(reach.networkAccountId) }).pipe(
          call(reach.token),
          Effect.mapError(readFailure),
          Effect.map((res) =>
            (res.elements ?? []).map((el): ManagedTrackingTag => ({
              id: String(el.id ?? ""),
              name: el.name ?? String(el.id ?? ""),
              platform: "linkedin",
              status: el.enabled === false ? "disabled" : "active",
              snippet: null,
              automaticMatchingEnabled: null,
              lastFiredAt: null,
              createdAt: null,
            })),
          ),
        ),

      createTrackingTag: (reach) =>
        createConversion({
          account: accountUrnOf(reach.networkAccountId),
          name: reach.name,
          type: "PURCHASE",
          attributionType: "LAST_TOUCH_BY_CAMPAIGN",
        }).pipe(
          call(reach.token),
          Effect.mapError(writeFailure),
          Effect.flatMap((res) =>
            DateTime.now.pipe(
              Effect.map((now): ManagedTrackingTag => ({
                id: String(res.id ?? ""),
                name: reach.name,
                platform: "linkedin",
                status: "active",
                snippet: null,
                automaticMatchingEnabled: true,
                lastFiredAt: null,
                createdAt: now,
              })),
            ),
          ),
        ),

      sendConversionEvents: (reach) =>
        batchCreateConversionEvents({
          elements: reach.events.map((e) => ({
            conversion: `urn:lla:llaPartnerConversion:${reach.tagId}`,
            conversionHappenedAt: DateTime.toEpochMillis(e.eventTime),
            eventId: e.eventId,
            ...(e.value !== null && e.currency !== null
              ? { conversionValue: { amount: String(e.value), currencyCode: e.currency } }
              : {}),
            user: {
              userIds: [
                ...(e.userData.emailHash === null
                  ? []
                  : [{ idType: "SHA256_EMAIL", idValue: e.userData.emailHash }]),
                ...(e.userData.clickId === null
                  ? []
                  : [
                      {
                        idType: "LINKEDIN_FIRST_PARTY_ADS_TRACKING_UUID",
                        idValue: e.userData.clickId,
                      },
                    ]),
              ],
            },
          })),
        }).pipe(
          call(reach.token),
          Effect.mapError(writeFailure),
          Effect.as({ receivedCount: reach.events.length }),
        ),
    };

    const adapter: NetworkAdapter = {
      network: "linkedin",
      signIn,
      describe: (reach) =>
        getAdAccount({ adAccountId: accountIdOf(reach.networkAccountId) }).pipe(
          call(reach.token),
          Effect.mapError(readFailure),
          Effect.flatMap((el) => {
            const currency = Schema.decodeUnknownOption(Currency)(el.currency);
            if (Option.isNone(currency)) {
              return Effect.fail(NetworkRefused.make({ kind: "other", code: "unreadable" }));
            }
            return Effect.succeed({
              currency: currency.value,
              status: accountStatusOf(el.status),
              spendCap: null,
              amountSpent: null,
            });
          }),
        ),
      create: (reach) =>
        Effect.gen(function* () {
          const boostLabel = `Peal Boost ${reach.boostId}`;
          if (reach.object === "campaign") {
            const c = yield* management.createCampaign!({
              networkAccountId: reach.networkAccountId,
              token: reach.token,
              name: boostLabel,
              objective: "engagement",
            });
            return { objectId: c.id };
          }
          if (reach.object === "adSet") {
            const now = yield* DateTime.now;
            const s = yield* management.createAdSet!({
              networkAccountId: reach.networkAccountId,
              token: reach.token,
              campaignId: reach.parentId ?? "",
              name: boostLabel,
              budget: { type: "daily", amount: 1_000 },
              startsAt: now,
              endsAt: DateTime.add(now, { days: 7 }),
              targeting: { countries: ["US"] },
              beneficiary: null,
              payer: null,
            });
            return { objectId: s.id };
          }
          const a = yield* management.createAd!({
            networkAccountId: reach.networkAccountId,
            token: reach.token,
            adSetId: reach.parentId ?? "",
            name: boostLabel,
            creative: {},
          });
          return { objectId: a.id };
        }),
      // No remote lookup by boost name yet: report Unknown so retries never double-create paid objects.
      find: () => Effect.succeed({ _tag: "Unknown" } as const),
      setRunning: (reach) =>
        management.setCampaignStatus!({
          networkAccountId: reach.networkAccountId,
          token: reach.token,
          campaignId: reach.objectId,
          status: reach.running ? "active" : "paused",
        }).pipe(Effect.asVoid),
      isRunning: (reach) =>
        management.getCampaign!({
          networkAccountId: reach.networkAccountId,
          token: reach.token,
          campaignId: reach.objectId,
        }).pipe(
          Effect.map((c) =>
            c === null
              ? ({ _tag: "Unknown" } as const)
              : ({ _tag: "Found", running: c.status === "active" } as const),
          ),
          Effect.orElseSucceed(() => ({ _tag: "Unknown" }) as const),
        ),
      read: (reach) =>
        Effect.gen(function* () {
          const list = yield* management.listCampaigns!(reach);
          const until = DateTime.formatIsoDateUtc(yield* DateTime.now);
          const rows = yield* management.queryInsights!({
            ...reach,
            level: "campaign",
            since: reach.since,
            until,
            breakdowns: [],
            currency: "USD",
          });
          const campaigns: ReadonlyArray<Campaign> = list.items.map((c) => ({
            campaignId: c.id,
            name: c.name,
            status: c.status === "active" ? "active" : c.status === "paused" ? "paused" : "other",
          }));
          const days: ReadonlyArray<InsightDay> = rows.flatMap((r) =>
            r.objectId === null || r.day === null
              ? []
              : [
                  {
                    objectId: r.objectId,
                    day: r.day,
                    spend: r.spend,
                    impressions: r.impressions,
                    reach: r.reach,
                    clicks: r.clicks,
                    results: r.results,
                  },
                ],
          );
          const snapshot: Snapshot = { campaigns, days, complete: true };
          return snapshot;
        }),
      management,
    };

    return adapter;
  });

/** LinkedIn Ads, where its OAuth client is set, for `RealNetworks`. */
export const linkedinNetworks = Effect.gen(function* () {
  const settings = yield* linkedinAdsSettings;
  const entries: { linkedin?: NetworkAdapter } = {};
  if (settings !== null) entries.linkedin = yield* linkedinAdsNetwork(settings);
  return entries;
}).pipe(Effect.orDie);
