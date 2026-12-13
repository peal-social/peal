import * as TikTokCredentials from "@distilled.cloud/tiktok-business/Credentials";
import { Retry as TikTokRetry } from "@distilled.cloud/tiktok-business/Retry";
import * as TikTokBusiness from "@distilled.cloud/tiktok-business/tiktok-business";
import * as Config from "effect/Config";
import { Digest } from "effect/crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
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
import type { AdTargetingOption } from "peal-contract/AdsSchemasC1";
import type { AccountStatus } from "peal-domain-ads/AdAccount/AccountStatus";
import { Currency } from "peal-domain-ads/Money";
import { NetworkAccountId } from "peal-domain-ads/Network";
import {
  NetworkRefused,
  NetworkUnavailable,
  OutcomeUnknown,
  TokenRejected,
} from "peal-domain-ads/Placement/NetworkErrors";
import {
  asArray,
  asRecord,
  decodeCurrency,
  decodeTimeZone,
  managementBridge,
  minorFromDecimal,
  numOf,
  rawAccountId,
  strOf,
  toSdkReadError,
  toSdkWriteError,
  type WireRecord,
  type WireValue,
} from "../../Ads/AdapterHelpers.ts";
import type { HashedAudienceUser, HashedConversionEvent } from "../../Ads/AudienceHashing.ts";
import type {
  ManagedAd,
  ManagedAdReview,
  ManagedAdSet,
  ManagedAudience,
  ManagedBidPricing,
  ManagedCampaign,
  ManagedCreative,
  ManagedReachEstimate,
  ManagedReport,
  ManagedSavedAudience,
  ManagedTrackingTag,
  ManagedTrackingTagDiagnostic,
  ManagedTrackingTagStat,
  ManagementReads,
  ManagementWrites,
  NetworkManagementAdapter,
} from "../../Ads/ManagementTypes.ts";
import type { ListedAccount, NetworkAdapter, NetworkSignIn } from "../../Ads/NetworkAdapter.ts";
import { SignInFailed } from "../../Ads/SignInFailed.ts";
import { randomUuid } from "../../RandomIds.ts";
import { json } from "../Exchange.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { withSdk } from "../SdkHttp.ts";

/** A JSON answer, read whole. */
const jsonText = Schema.fromJsonString(Schema.Json);

const TIKTOK_AUTH_URL = "https://business-api.tiktok.com/portal/auth";
const TIKTOK_API_BASE = TikTokCredentials.DEFAULT_API_BASE_URL;

export interface TikTokAdsSettings {
  readonly appId: string;
  readonly appSecret: Redacted.Redacted<string>;
}

const configOpt = (name: string) =>
  Effect.map(Config.option(Config.String(name)), (opt) =>
    Option.filter(
      Option.map(opt, (v) => v.trim()),
      (v) => v.length > 0,
    ),
  );

const redactedOpt = (name: string) =>
  Effect.map(Config.option(Config.Redacted(name)), (opt) =>
    Option.filter(opt, (v) => Redacted.value(v).trim().length > 0),
  );

export const tiktokAdsSettings: Effect.Effect<TikTokAdsSettings | null> = Effect.gen(function* () {
  const dedicatedId = yield* configOpt("TIKTOK_ADS_APP_ID");
  const dedicatedSecret = yield* redactedOpt("TIKTOK_ADS_APP_SECRET");
  if (Option.isSome(dedicatedId) && Option.isSome(dedicatedSecret)) {
    return { appId: dedicatedId.value, appSecret: dedicatedSecret.value };
  }
  const fallbackId = yield* configOpt("TIKTOK_CLIENT_KEY");
  const fallbackSecret = yield* redactedOpt("TIKTOK_CLIENT_SECRET");

  if (Option.isSome(fallbackId) && Option.isSome(fallbackSecret)) {
    return { appId: fallbackId.value, appSecret: fallbackSecret.value };
  }
  return null;
}).pipe(Effect.orElseSucceed(() => null));

const decimalFromMinor = (amount: number): number => Math.max(0.01, amount / 100);

const rawAdvertiserId = rawAccountId;

const toTikTokStatus = (status: AdWritableStatus): string =>
  status === "active" ? "ENABLE" : "DISABLE";

const fromTikTokStatus = (status: WireValue): AdEntityStatus => {
  const upper = strOf(status, "DISABLE").toUpperCase();
  if (upper === "ENABLE" || upper === "STATUS_ENABLE" || upper === "ACTIVE") return "active";
  if (upper === "DELETE" || upper === "STATUS_DELETE" || upper === "DELETED") return "deleted";
  return "paused";
};

const tikTokObjectiveByObjective: Readonly<Record<AdObjective, string>> = {
  awareness: "REACH",
  leads: "LEAD_GENERATION",
  sales: "WEB_CONVERSIONS",
  appPromotion: "APP_PROMOTION",
  engagement: "VIDEO_VIEWS",
  traffic: "TRAFFIC",
  videoViews: "TRAFFIC",
  messages: "TRAFFIC",
  calls: "TRAFFIC",
};

const toTikTokObjective = (objective: AdObjective | undefined): string =>
  objective === undefined ? "TRAFFIC" : tikTokObjectiveByObjective[objective];

const tikTokBreakdownByDimension: ReadonlyMap<string, string> = new Map([
  ["age", "age"],
  ["gender", "gender"],
  ["country", "country_code"],
  ["region", "province_id"],
  ["publisher_platform", "placement"],
  ["device_platform", "platform"],
]);

const mapBreakdownDimension = (dim: string): string =>
  tikTokBreakdownByDimension.get(dim.toLowerCase()) ?? dim;

const TikTokErrorCode = Schema.Struct({
  code: Schema.optional(Schema.Union([Schema.Finite, Schema.String])),
});
const decodeTikTokErrorCode = Schema.decodeUnknownOption(TikTokErrorCode);

const onTikTokTag = (tag: string, cause: unknown): ManagementReads | undefined => {
  if (tag === "Forbidden") return TokenRejected.make({});
  if (tag === "NotFound") return NetworkRefused.make({ code: "notfound", kind: "other" });
  if (tag === "TiktokBusinessError") {
    const code = Option.match(decodeTikTokErrorCode(cause), {
      onNone: () => 0,
      onSome: (parsed) => numOf(parsed.code, 0),
    });
    if (code === 40102 || code === 40104 || code === 40105) return TokenRejected.make({});
    if (code === 40016 || code === 40100 || code === 40132 || code === 40133) {
      return NetworkUnavailable.make({ code: `tiktok_${code}`, retryAfterMillis: null });
    }
    if (code === 40001) {
      return NetworkRefused.make({ code: `tiktok_${code}`, kind: "permission" });
    }
    return NetworkRefused.make({ code: `tiktok_${code}`, kind: "other" });
  }
  return undefined;
};

const toReadError = (cause: unknown): ManagementReads => toSdkReadError(cause, onTikTokTag);
const toWriteError = (cause: unknown): ManagementWrites => toSdkWriteError(cause, onTikTokTag);

const tikTokSdk = {
  credentials: TikTokCredentials.Credentials,
  retry: TikTokRetry,
};

const runSdkRead = <A, E>(
  http: PlatformHttp["Service"],
  token: Redacted.Redacted<string>,
  effect: Effect.Effect<A, E, TikTokCredentials.Credentials | TikTokRetry | HttpClient.HttpClient>,
): Effect.Effect<A, ManagementReads> =>
  TikTokCredentials.check({ accessToken: token, apiBaseUrl: TIKTOK_API_BASE }).pipe(
    Effect.flatMap((checked) => effect.pipe(withSdk(tikTokSdk, checked))),
    Effect.provideService(PlatformHttp, http),
    Effect.mapError(toReadError),
  );

const runSdkWrite = <A, E>(
  http: PlatformHttp["Service"],
  token: Redacted.Redacted<string>,
  effect: Effect.Effect<A, E, TikTokCredentials.Credentials | TikTokRetry | HttpClient.HttpClient>,
): Effect.Effect<A, ManagementWrites> =>
  TikTokCredentials.check({ accessToken: token, apiBaseUrl: TIKTOK_API_BASE }).pipe(
    Effect.flatMap((checked) => effect.pipe(withSdk(tikTokSdk, checked))),
    Effect.provideService(PlatformHttp, http),
    Effect.mapError(toWriteError),
  );

const formatDateTime = (dt: DateTime.Utc): string =>
  DateTime.formatIso(dt).replace("T", " ").slice(0, 19);

const md5Hex = (data: Uint8Array): Effect.Effect<string> =>
  Effect.flatMap(Digest.Digest, (d) => d.digestHex(Digest.md5, data)).pipe(
    Effect.provide(Digest.layerWebCrypto),
  );

const nextRequestId = (prefix: string): Effect.Effect<string> =>
  Effect.map(randomUuid, (id) => `${prefix}_${id}`);

const parseUtc = (value: WireValue): DateTime.Utc | null => {
  const s = strOf(value);
  if (!s) return null;
  const normalized = s.includes("T") ? s : `${s.replace(" ", "T")}Z`;
  return Option.getOrNull(DateTime.make(normalized));
};

const tikTokAccountStatusOf = (rawStatus: string): AccountStatus => {
  if (rawStatus === "STATUS_ENABLE" || rawStatus === "ENABLE") return "active";
  if (rawStatus.includes("PENDING")) return "pendingReview";
  return "disabled";
};

const tikTokBudgetModeOf = (
  budget: { readonly type: string } | undefined,
): "BUDGET_MODE_INFINITE" | "BUDGET_MODE_DAY" | "BUDGET_MODE_TOTAL" => {
  if (budget === undefined) return "BUDGET_MODE_INFINITE";
  return budget.type === "daily" ? "BUDGET_MODE_DAY" : "BUDGET_MODE_TOTAL";
};

const tikTokReviewStatusOf = (sec: string): ManagedAdReview["reviewStatus"] => {
  if (sec.includes("REJECT")) return "rejected";
  if (sec.includes("AUDIT") || sec.includes("REVIEW")) return "inReview";
  if (sec.includes("ENABLE") || sec.includes("DELIVERY")) return "approved";
  if (sec.includes("DISABLE")) return "paused";
  return "unknown";
};

const tikTokDataLevelOf = <F extends "AUCTION_ADVERTISER" | "AUCTION_CAMPAIGN">(
  level: string,
  fallback: F,
): "AUCTION_AD" | "AUCTION_ADGROUP" | "AUCTION_CAMPAIGN" | F => {
  if (level === "ad") return "AUCTION_AD";
  if (level === "adSet") return "AUCTION_ADGROUP";
  if (level === "campaign") return "AUCTION_CAMPAIGN";
  return fallback;
};

const tikTokDimensionOf = (
  level: string,
): "ad_id" | "adgroup_id" | "campaign_id" | "advertiser_id" => {
  if (level === "ad") return "ad_id";
  if (level === "adSet") return "adgroup_id";
  if (level === "campaign") return "campaign_id";
  return "advertiser_id";
};

const tikTokFilterFieldOf = (level: string): "ad_ids" | "adgroup_ids" | "campaign_ids" => {
  if (level === "ad") return "ad_ids";
  if (level === "adSet") return "adgroup_ids";
  return "campaign_ids";
};

const tikTokReportStatusOf = (rawStatus: string): ManagedReport["status"] => {
  if (rawStatus === "SUCCESS") return "completed";
  if (rawStatus === "FAILED" || rawStatus === "CANCELED") return "failed";
  if (rawStatus === "PROCESSING") return "running";
  return "pending";
};

const tikTokReportPercentOf = (status: ManagedReport["status"]): number => {
  if (status === "completed") return 100;
  if (status === "running") return 50;
  return 0;
};

const toManagedCampaign = (row: WireRecord, fallbackId = ""): ManagedCampaign => ({
  id: strOf(row["campaign_id"], fallbackId),
  name: strOf(row["campaign_name"], "TikTok Campaign"),
  status: fromTikTokStatus(row["operation_status"] ?? row["secondary_status"]),
  objective: strOf(row["objective_type"]) || null,
  buyingType: "AUCTION",
  dailyBudget:
    strOf(row["budget_mode"]) === "BUDGET_MODE_DAY" && row["budget"] !== undefined
      ? minorFromDecimal(row["budget"])
      : null,
  lifetimeBudget:
    strOf(row["budget_mode"]) !== "BUDGET_MODE_DAY" && row["budget"] !== undefined
      ? minorFromDecimal(row["budget"])
      : null,
  spendCap: null,
  createdAt: parseUtc(row["create_time"]),
  updatedAt: parseUtc(row["modify_time"]),
});

const toManagedAdSet = (row: WireRecord, fallbackId = ""): ManagedAdSet => ({
  id: strOf(row["adgroup_id"], fallbackId),
  campaignId: strOf(row["campaign_id"]),
  name: strOf(row["adgroup_name"], "TikTok Ad Group"),
  status: fromTikTokStatus(row["operation_status"] ?? row["secondary_status"]),
  optimizationGoal: strOf(row["optimization_goal"]) || null,
  billingEvent: strOf(row["billing_event"]) || null,
  bidStrategy: strOf(row["bid_type"]) || null,
  bidAmount: row["bid_price"] !== undefined ? minorFromDecimal(row["bid_price"]) : null,
  dailyBudget:
    strOf(row["budget_mode"]) === "BUDGET_MODE_DAY" && row["budget"] !== undefined
      ? minorFromDecimal(row["budget"])
      : null,
  lifetimeBudget:
    strOf(row["budget_mode"]) !== "BUDGET_MODE_DAY" && row["budget"] !== undefined
      ? minorFromDecimal(row["budget"])
      : null,
  startsAt: parseUtc(row["schedule_start_time"]),
  endsAt: parseUtc(row["schedule_end_time"]),
  targeting: null,
});

const toManagedAd = (row: WireRecord, fallbackId = ""): ManagedAd => ({
  id: strOf(row["smart_plus_ad_id"] ?? row["ad_id"], fallbackId),
  campaignId: strOf(row["campaign_id"]) || null,
  adSetId: strOf(row["adgroup_id"]),
  creativeId: null,
  name: strOf(row["ad_name"], "TikTok Ad"),
  status: fromTikTokStatus(row["operation_status"] ?? row["secondary_status"]),
  effectiveStatus: strOf(row["secondary_status"] ?? row["operation_status"]) || null,
  createdAt: parseUtc(row["create_time"]),
});

type TikTokTargetingSpecPayload = {
  location_ids?: Array<string>;
  interest_keyword_ids?: Array<string>;
  audience_ids?: Array<string>;
};

const toTargetingSpecPayload = (targeting: AdTargetingSpec): TikTokTargetingSpecPayload => {
  const payload: TikTokTargetingSpecPayload = {};
  if (targeting.countries && targeting.countries.length > 0) {
    payload.location_ids = [...targeting.countries];
  }
  if (targeting.interestIds && targeting.interestIds.length > 0) {
    payload.interest_keyword_ids = [...targeting.interestIds];
  }
  if (targeting.customAudienceIds && targeting.customAudienceIds.length > 0) {
    payload.audience_ids = [...targeting.customAudienceIds];
  }
  return payload;
};

const toInsightRow = (row: WireRecord, objectIdFallback: string | null): AdInsightRow => {
  const dims = asRecord(row["dimensions"]);
  const metrics = asRecord(row["metrics"]);
  const spend = minorFromDecimal(metrics["spend"]);
  const impressions = Math.round(numOf(metrics["impressions"]));
  const clicks = Math.round(numOf(metrics["clicks"]));
  const reach = Math.round(numOf(metrics["reach"]));
  const results = Math.round(numOf(metrics["conversion"]));
  const breakdowns: Record<string, string> = {};
  for (const [k, v] of Object.entries(dims)) {
    if (
      k === "stat_time_day" ||
      k === "campaign_id" ||
      k === "adgroup_id" ||
      k === "ad_id" ||
      k === "advertiser_id"
    ) {
      continue;
    }
    const s = strOf(v);
    if (s) breakdowns[k] = s;
  }
  const objectId =
    strOf(dims["ad_id"] ?? dims["adgroup_id"] ?? dims["campaign_id"] ?? dims["advertiser_id"]) ||
    objectIdFallback;
  return {
    objectId,
    objectName: null,
    day: strOf(dims["stat_time_day"]).slice(0, 10) || null,
    spend,
    impressions,
    reach,
    clicks,
    results,
    ctr: impressions > 0 ? clicks / impressions : null,
    cpc: clicks > 0 ? Math.round(spend / clicks) : null,
    cpm: impressions > 0 ? Math.round((spend * 1000) / impressions) : null,
    breakdowns,
  };
};

/** Builds the TikTok Ads `NetworkAdapter` over `@distilled.cloud/tiktok-business` and `PlatformHttp`. */
export const makeTikTokAdsAdapter = (
  settings: TikTokAdsSettings,
  http: PlatformHttp["Service"],
): NetworkAdapter => {
  const callApiJsonRead = (
    method: "GET" | "POST",
    path: string,
    token: Redacted.Redacted<string> | null,
    body?: WireRecord,
  ): Effect.Effect<WireRecord, ManagementReads> =>
    Effect.gen(function* () {
      const encoded = body !== undefined ? json(body) : null;
      const headers: Record<string, string> = encoded !== null ? { ...encoded.headers } : {};
      if (token !== null) headers["Access-Token"] = Redacted.value(token);
      const res = yield* http
        .send({
          url: new URL(`${TIKTOK_API_BASE}${path}`),
          method,
          headers,
          body: encoded !== null ? encoded.body : null,
        })
        .pipe(
          Effect.mapError((noAnswer) =>
            NetworkUnavailable.make({
              code: noAnswer.reason ?? "http_error",
              retryAfterMillis: null,
            }),
          ),
        );
      if (res.status === 401 || res.status === 403) return yield* TokenRejected.make({});
      if (res.status === 429) {
        return yield* NetworkUnavailable.make({ code: "rate_limited", retryAfterMillis: null });
      }
      const decoded = yield* Schema.decodeEffect(jsonText)(new TextDecoder().decode(res.body)).pipe(
        Effect.mapError(() =>
          NetworkUnavailable.make({ code: "bad_json", retryAfterMillis: null }),
        ),
      );
      const parsed = asRecord(decoded);
      const code = numOf(parsed["code"], 0);
      if (code !== 0 && code !== 20001) {
        if (code === 40102 || code === 40104 || code === 40105) {
          return yield* TokenRejected.make({});
        }
        if (code === 40016 || code === 40100) {
          return yield* NetworkUnavailable.make({ code: `tiktok_${code}`, retryAfterMillis: null });
        }
        return yield* NetworkRefused.make({ code: `tiktok_${code}`, kind: "other" });
      }

      return asRecord(parsed["data"]);
    });

  const signIn: NetworkSignIn = {
    authorizationUrl: ({ state, redirectUri }) => {
      const url = new URL(TIKTOK_AUTH_URL);
      url.searchParams.set("app_id", settings.appId);
      url.searchParams.set("state", state);
      url.searchParams.set("redirect_uri", redirectUri);
      return url.toString();
    },

    exchange: ({ code }) =>
      callApiJsonRead("POST", "/oauth2/access_token/", null, {
        app_id: settings.appId,
        secret: Redacted.value(settings.appSecret),
        auth_code: code,
      }).pipe(
        Effect.flatMap((data) => {
          const accessToken = strOf(data["access_token"]);
          if (!accessToken) {
            return Effect.fail(SignInFailed.make({ reason: "codeRejected" }));
          }
          const advertiserIds = Array.isArray(data["advertiser_ids"])
            ? data["advertiser_ids"].map((id) => strOf(id)).filter((id) => id.length > 0)
            : [];
          return Effect.succeed({
            person: advertiserIds[0] ?? "tiktok-advertiser",
            token: Redacted.make(accessToken),
          });
        }),
        Effect.catchTags({
          TokenRejected: () => Effect.fail(SignInFailed.make({ reason: "codeRejected" })),
          NetworkRefused: () => Effect.fail(SignInFailed.make({ reason: "refused" })),
        }),
      ),

    accounts: (token) =>
      Effect.gen(function* () {
        const secret = Redacted.value(settings.appSecret);
        const listData = yield* callApiJsonRead(
          "GET",
          `/oauth2/advertiser/get/?app_id=${encodeURIComponent(settings.appId)}&secret=${encodeURIComponent(secret)}`,
          token,
        );
        const ids = asArray(listData["list"])
          .map((item) => strOf(item["advertiser_id"]))
          .filter((id) => id.length > 0);
        if (ids.length === 0)
          return { accounts: [] as ReadonlyArray<ListedAccount>, complete: true };

        const infoRes = yield* runSdkRead(
          http,
          token,
          TikTokBusiness.advertiserInfo({
            advertiser_ids: ids.slice(0, 100),
            fields: ["advertiser_id", "name", "currency", "timezone", "status"],
          }),
        );
        const byId = new Map(
          asArray(asRecord(infoRes.data)["list"]).map((row) => [strOf(row["advertiser_id"]), row]),
        );

        const accounts: Array<ListedAccount> = ids.map((id) => {
          const info = byId.get(id) ?? {};
          const rawStatus = strOf(info["status"], "STATUS_ENABLE");
          const status = tikTokAccountStatusOf(rawStatus);
          const currency = Option.getOrElse(
            decodeCurrency(strOf(info["currency"], "USD").toUpperCase()),
            () => Currency.make("USD"),
          );
          const tz = Option.getOrNull(decodeTimeZone(strOf(info["timezone"], "UTC")));
          return {
            networkAccountId: NetworkAccountId.make(`tiktok:${id}`),
            name: strOf(info["name"], `TikTok Advertiser ${id}`),
            currency,
            timeZone: tz,
            status,
          };
        });
        return { accounts, complete: ids.length <= 100 };
      }),
  };

  const management: NetworkManagementAdapter = {
    listCampaigns: ({ token, networkAccountId, limit }) =>
      runSdkRead(
        http,
        token,
        TikTokBusiness.getSmartPlusCampaign({
          advertiser_id: rawAdvertiserId(networkAccountId),
          page_size: Math.min(limit ?? 100, 100),
        }),
      ).pipe(
        Effect.map((res) => ({
          items: asArray(asRecord(res.data)["list"]).map((row) => toManagedCampaign(row)),
          nextCursor: null,
        })),
      ),

    getCampaign: ({ token, networkAccountId, campaignId }) =>
      runSdkRead(
        http,
        token,
        TikTokBusiness.getSmartPlusCampaign({
          advertiser_id: rawAdvertiserId(networkAccountId),
          filtering: { campaign_ids: [campaignId] },
        }),
      ).pipe(
        Effect.map((res) => {
          const row = asArray(asRecord(res.data)["list"])[0];
          return row ? toManagedCampaign(row, campaignId) : null;
        }),
      ),

    createCampaign: ({ token, networkAccountId, name, objective, budget }) =>
      Effect.gen(function* () {
        const requestId = yield* nextRequestId("peal_camp");
        const res = yield* runSdkWrite(
          http,
          token,
          TikTokBusiness.createSmartPlusCampaign({
            advertiser_id: rawAdvertiserId(networkAccountId),
            campaign_name: name,
            objective_type: toTikTokObjective(objective),
            operation_status: "DISABLE",
            budget_mode: tikTokBudgetModeOf(budget),
            budget: budget !== undefined ? decimalFromMinor(budget.amount) : undefined,
            request_id: requestId,
          }),
        );

        const data = asRecord(res.data);
        return toManagedCampaign(
          {
            ...data,
            campaign_name: name,
            objective_type: toTikTokObjective(objective),
            operation_status: "DISABLE",
          },
          strOf(data["campaign_id"]),
        );
      }),

    updateCampaign: ({ token, networkAccountId, campaignId, name, budget }) =>
      runSdkWrite(
        http,
        token,
        TikTokBusiness.updateSmartPlusCampaign({
          advertiser_id: rawAdvertiserId(networkAccountId),
          campaign_id: campaignId,
          campaign_name: name,
          budget: budget !== undefined ? decimalFromMinor(budget.amount) : undefined,
        }),
      ).pipe(Effect.map((res) => toManagedCampaign(asRecord(res.data), campaignId))),

    setCampaignStatus: ({ token, networkAccountId, campaignId, status }) =>
      runSdkWrite(
        http,
        token,
        TikTokBusiness.updateSmartPlusCampaignStatus({
          advertiser_id: rawAdvertiserId(networkAccountId),
          campaign_ids: [campaignId],
          operation_status: toTikTokStatus(status),
        }),
      ).pipe(
        Effect.map(() =>
          toManagedCampaign(
            { campaign_id: campaignId, operation_status: toTikTokStatus(status) },
            campaignId,
          ),
        ),
      ),

    deleteCampaign: ({ token, networkAccountId, campaignId }) =>
      runSdkWrite(
        http,
        token,
        TikTokBusiness.updateSmartPlusCampaignStatus({
          advertiser_id: rawAdvertiserId(networkAccountId),
          campaign_ids: [campaignId],
          operation_status: "DELETE",
        }),
      ).pipe(Effect.asVoid),

    listAdSets: ({ token, networkAccountId, campaignId, limit }) =>
      runSdkRead(
        http,
        token,
        TikTokBusiness.getSmartPlusAdgroup({
          advertiser_id: rawAdvertiserId(networkAccountId),
          filtering: campaignId ? { campaign_ids: [campaignId] } : undefined,
          page_size: Math.min(limit ?? 100, 100),
        }),
      ).pipe(
        Effect.map((res) => ({
          items: asArray(asRecord(res.data)["list"]).map((row) => toManagedAdSet(row)),
          nextCursor: null,
        })),
      ),

    getAdSet: ({ token, networkAccountId, adSetId }) =>
      runSdkRead(
        http,
        token,
        TikTokBusiness.getSmartPlusAdgroup({
          advertiser_id: rawAdvertiserId(networkAccountId),
          filtering: { adgroup_ids: [adSetId] },
        }),
      ).pipe(
        Effect.map((res) => {
          const row = asArray(asRecord(res.data)["list"])[0];
          return row ? toManagedAdSet(row, adSetId) : null;
        }),
      ),

    createAdSet: ({
      token,
      networkAccountId,
      campaignId,
      name,
      budget,
      bidAmount,
      startsAt,
      endsAt,
      targeting,
    }) =>
      Effect.gen(function* () {
        const requestId = yield* nextRequestId("peal_adg");
        const res = yield* runSdkWrite(
          http,
          token,
          TikTokBusiness.createSmartPlusAdgroup({
            advertiser_id: rawAdvertiserId(networkAccountId),
            campaign_id: campaignId,
            adgroup_name: name,
            promotion_type: "WEBSITE",
            optimization_goal: "CLICK",
            billing_event: "CPC",
            operation_status: "DISABLE",
            budget_mode: budget.type === "daily" ? "BUDGET_MODE_DAY" : "BUDGET_MODE_TOTAL",
            budget: decimalFromMinor(budget.amount),
            bid_price: bidAmount !== undefined ? decimalFromMinor(bidAmount) : undefined,
            schedule_type: "SCHEDULE_START_END",
            schedule_start_time: formatDateTime(startsAt),
            schedule_end_time: formatDateTime(endsAt),
            targeting_spec: toTargetingSpecPayload(targeting),
            request_id: requestId,
          }),
        );

        const data = asRecord(res.data);
        return toManagedAdSet(
          {
            ...data,
            campaign_id: campaignId,
            adgroup_name: name,
            operation_status: "DISABLE",
          },
          strOf(data["adgroup_id"]),
        );
      }),

    updateAdSet: ({ token, networkAccountId, adSetId, name, budget, bidAmount, endsAt }) =>
      runSdkWrite(
        http,
        token,
        TikTokBusiness.updateSmartPlusAdgroup({
          advertiser_id: rawAdvertiserId(networkAccountId),
          adgroup_id: adSetId,
          adgroup_name: name,
          budget: budget !== undefined ? decimalFromMinor(budget.amount) : undefined,
          bid_price: bidAmount !== undefined ? decimalFromMinor(bidAmount) : undefined,
          schedule_end_time: endsAt !== undefined ? formatDateTime(endsAt) : undefined,
        }),
      ).pipe(Effect.map((res) => toManagedAdSet(asRecord(res.data), adSetId))),

    setAdSetStatus: ({ token, networkAccountId, adSetId, status }) =>
      runSdkWrite(
        http,
        token,
        TikTokBusiness.updateSmartPlusAdgroupStatus({
          advertiser_id: rawAdvertiserId(networkAccountId),
          adgroup_ids: [adSetId],
          operation_status: toTikTokStatus(status),
        }),
      ).pipe(
        Effect.map(() =>
          toManagedAdSet(
            { adgroup_id: adSetId, operation_status: toTikTokStatus(status) },
            adSetId,
          ),
        ),
      ),

    deleteAdSet: ({ token, networkAccountId, adSetId }) =>
      runSdkWrite(
        http,
        token,
        TikTokBusiness.updateSmartPlusAdgroupStatus({
          advertiser_id: rawAdvertiserId(networkAccountId),
          adgroup_ids: [adSetId],
          operation_status: "DELETE",
        }),
      ).pipe(Effect.asVoid),

    listAds: ({ token, networkAccountId, campaignId, adSetId, limit }) =>
      runSdkRead(
        http,
        token,
        TikTokBusiness.getSmartPlusAd({
          advertiser_id: rawAdvertiserId(networkAccountId),
          filtering:
            campaignId || adSetId
              ? {
                  campaign_ids: campaignId ? [campaignId] : undefined,
                  adgroup_ids: adSetId ? [adSetId] : undefined,
                }
              : undefined,
          page_size: Math.min(limit ?? 100, 100),
        }),
      ).pipe(
        Effect.map((res) => ({
          items: asArray(asRecord(res.data)["list"]).map((row) => toManagedAd(row)),
          nextCursor: null,
        })),
      ),

    getAd: ({ token, networkAccountId, adId }) =>
      runSdkRead(
        http,
        token,
        TikTokBusiness.getSmartPlusAd({
          advertiser_id: rawAdvertiserId(networkAccountId),
          filtering: { smart_plus_ad_ids: [adId] },
        }),
      ).pipe(
        Effect.map((res) => {
          const row = asArray(asRecord(res.data)["list"])[0];
          return row ? toManagedAd(row, adId) : null;
        }),
      ),

    createAd: ({ token, networkAccountId, adSetId, name, creative }) =>
      runSdkWrite(
        http,
        token,
        TikTokBusiness.createSmartPlusAd({
          advertiser_id: rawAdvertiserId(networkAccountId),
          adgroup_id: adSetId,
          ad_name: name,
          operation_status: "DISABLE",
          ad_text_list: creative.primaryText ? [{ ad_text: creative.primaryText }] : undefined,
          landing_page_url_list: creative.destinationUrl
            ? [{ landing_page_url: creative.destinationUrl }]
            : undefined,
          call_to_action_list: creative.callToAction
            ? [{ call_to_action: creative.callToAction }]
            : undefined,
          creative_list: creative.videoId
            ? [
                {
                  creative_info: {
                    ad_format: "SINGLE_VIDEO",
                    video_info: { video_id: creative.videoId },
                  },
                },
              ]
            : undefined,
        }),
      ).pipe(
        Effect.map((res) => {
          const data = asRecord(res.data);
          return toManagedAd(
            { ...data, adgroup_id: adSetId, ad_name: name, operation_status: "DISABLE" },
            strOf(data["smart_plus_ad_id"] ?? data["ad_id"]),
          );
        }),
      ),

    setAdStatus: ({ token, networkAccountId, adId, status }) =>
      runSdkWrite(
        http,
        token,
        TikTokBusiness.updateSmartPlusAdStatus({
          advertiser_id: rawAdvertiserId(networkAccountId),
          smart_plus_ad_ids: [adId],
          operation_status: toTikTokStatus(status),
        }),
      ).pipe(
        Effect.map(() =>
          toManagedAd({ smart_plus_ad_id: adId, operation_status: toTikTokStatus(status) }, adId),
        ),
      ),

    deleteAd: ({ token, networkAccountId, adId }) =>
      runSdkWrite(
        http,
        token,
        TikTokBusiness.updateSmartPlusAdStatus({
          advertiser_id: rawAdvertiserId(networkAccountId),
          smart_plus_ad_ids: [adId],
          operation_status: "DELETE",
        }),
      ).pipe(Effect.asVoid),

    getAdReview: ({ token, networkAccountId, adId }) =>
      runSdkRead(
        http,
        token,
        TikTokBusiness.getSmartPlusAd({
          advertiser_id: rawAdvertiserId(networkAccountId),
          filtering: { smart_plus_ad_ids: [adId] },
        }),
      ).pipe(
        Effect.map((res): ManagedAdReview | null => {
          const row = asArray(asRecord(res.data)["list"])[0];
          if (!row) return null;
          const sec = strOf(row["secondary_status"]).toUpperCase();
          const reviewStatus = tikTokReviewStatusOf(sec);
          return {
            adId,
            reviewStatus,
            effectiveStatus: sec || null,
            issues: [],
          };
        }),
      ),

    listCreatives: ({ token, networkAccountId, limit }) =>
      runSdkRead(
        http,
        token,
        TikTokBusiness.getSmartPlusAd({
          advertiser_id: rawAdvertiserId(networkAccountId),
          page_size: Math.min(limit ?? 100, 100),
        }),
      ).pipe(
        Effect.map((res) => ({
          items: asArray(asRecord(res.data)["list"]).map((row): ManagedCreative => ({
            id: strOf(row["smart_plus_ad_id"] ?? row["ad_id"]),
            name: strOf(row["ad_name"], "TikTok Creative"),
            title: null,
            body: null,
            callToAction: null,
            destinationUrl: null,
            imageHash: null,
            imageUrl: null,
            videoId: null,
            thumbnailUrl: null,
            status: fromTikTokStatus(row["operation_status"]),
          })),
          nextCursor: null,
        })),
      ),

    queryInsights: ({ token, networkAccountId, level, objectId, since, until, breakdowns }) =>
      runSdkRead(
        http,
        token,
        TikTokBusiness.getReportIntegrated({
          advertiser_id: rawAdvertiserId(networkAccountId),
          report_type: breakdowns.length > 0 ? "AUDIENCE" : "BASIC",
          data_level: tikTokDataLevelOf(level, "AUCTION_ADVERTISER"),
          dimensions: [
            tikTokDimensionOf(level),
            "stat_time_day",
            ...breakdowns.map(mapBreakdownDimension),
          ],
          metrics: ["spend", "impressions", "clicks", "reach", "conversion"],
          start_date: since,
          end_date: until,
          filtering: objectId
            ? [
                {
                  field_name: tikTokFilterFieldOf(level),
                  filter_type: "IN",
                  filter_value: JSON.stringify([objectId]),
                },
              ]
            : undefined,
          page_size: 1000,
        }),
      ).pipe(
        Effect.map((res) =>
          asArray(asRecord(res.data)["list"]).map((row) => toInsightRow(row, objectId ?? null)),
        ),
      ),

    createReport: ({ token, networkAccountId, level, since, until, breakdowns }) =>
      runSdkWrite(
        http,
        token,
        TikTokBusiness.createReportTask({
          advertiser_id: rawAdvertiserId(networkAccountId),
          report_type: breakdowns.length > 0 ? "AUDIENCE" : "BASIC",
          data_level: tikTokDataLevelOf(level, "AUCTION_CAMPAIGN"),
          dimensions: ["stat_time_day", ...breakdowns.map(mapBreakdownDimension)],
          metrics: ["spend", "impressions", "clicks", "reach", "conversion"],
          start_date: since,
          end_date: until,
        }),
      ).pipe(
        Effect.map((res): ManagedReport => ({
          reportId: strOf(asRecord(res.data)["task_id"]),
          status: "pending",
          percentComplete: 0,
          rows: [],
        })),
      ),

    getReport: ({ token, networkAccountId, reportId }) =>
      runSdkRead(
        http,
        token,
        TikTokBusiness.reportTaskCheck({
          advertiser_id: rawAdvertiserId(networkAccountId),
          task_id: reportId,
        }),
      ).pipe(
        Effect.map((res): ManagedReport => {
          const rawStatus = strOf(asRecord(res.data)["status"], "QUEUING").toUpperCase();
          const status = tikTokReportStatusOf(rawStatus);
          return {
            reportId,
            status,
            percentComplete: tikTokReportPercentOf(status),
            rows: [],
          };
        }),
      ),

    searchTargeting: ({ token, networkAccountId, q }) =>
      runSdkRead(
        http,
        token,
        TikTokBusiness.getToolInterestKeyword({
          advertiser_id: rawAdvertiserId(networkAccountId),
          keyword_query: [{ keyword_id: q }],
        }),
      ).pipe(
        Effect.map((res) =>
          asArray(asRecord(res.data)["list"]).map((row): AdTargetingOption => ({
            id: strOf(row["id"] ?? row["interest_keyword_id"]),
            name: strOf(row["name"] ?? row["keyword"]),
            type: "interest",
            audienceSizeLowerBound: numOf(row["audience_size"]) || null,
            audienceSizeUpperBound: null,
            path: [],
            description: null,
          })),
        ),
      ),

    browseTargeting: ({ token, networkAccountId }) =>
      runSdkRead(
        http,
        token,
        TikTokBusiness.searchToolTargeting({
          advertiser_id: rawAdvertiserId(networkAccountId),
          keywords: ["United States"],
          objective_type: "TRAFFIC",
          placements: ["PLACEMENT_TIKTOK"],
          search_type: "FUZZY_SEARCH",
        }),
      ).pipe(
        Effect.map((res) =>
          asArray(asRecord(res.data)["list"]).map((row): AdTargetingOption => ({
            id: strOf(row["id"] ?? row["tag_id"]),
            name: strOf(row["name"]),
            type: "interest",
            audienceSizeLowerBound: null,
            audienceSizeUpperBound: null,
            path: [],
            description: null,
          })),
        ),
      ),

    estimateReach: ({ token, networkAccountId, targeting }) =>
      callApiJsonRead("POST", "/adgroup/audience_size/estimate/", token, {
        advertiser_id: rawAdvertiserId(networkAccountId),
        objective_type: "TRAFFIC",
        ...toTargetingSpecPayload(targeting),
      }).pipe(
        Effect.map((data): ManagedReachEstimate => ({
          estimateReady: true,
          usersLowerBound: numOf(asRecord(data["user_count"])["lower_end"]),
          usersUpperBound: numOf(asRecord(data["user_count"])["upper_end"]),
        })),
      ),

    estimateBidPricing: () =>
      Effect.succeed<ManagedBidPricing>({
        estimateReady: false,
        suggestedBidMin: null,
        suggestedBidMedian: null,
        suggestedBidMax: null,
        estimatedDailyReachLowerBound: null,
        estimatedDailyReachUpperBound: null,
      }),

    listAudiences: ({ token, networkAccountId, limit }) =>
      runSdkRead(
        http,
        token,
        TikTokBusiness.listDmpCustomAudience({
          advertiser_id: rawAdvertiserId(networkAccountId),
          page_size: Math.min(limit ?? 100, 100),
        }),
      ).pipe(
        Effect.map((res) => ({
          items: asArray(asRecord(res.data)["list"]).map((row): ManagedAudience => ({
            id: strOf(row["custom_audience_id"]),
            name: strOf(row["name"], "TikTok Custom Audience"),
            description: null,
            subtype: "custom",
            approximateCountLowerBound: numOf(row["cover_num"]) || null,
            approximateCountUpperBound: null,
            customerFileSource: null,
            status: row["is_valid"] === true ? "ready" : "populating",
            createdAt: parseUtc(row["create_time"]),
            updatedAt: null,
          })),
          nextCursor: null,
        })),
      ),

    getAudience: ({ token, networkAccountId, audienceId }) =>
      runSdkRead(
        http,
        token,
        TikTokBusiness.getDmpCustomAudience({
          advertiser_id: rawAdvertiserId(networkAccountId),
          custom_audience_ids: [audienceId],
        }),
      ).pipe(
        Effect.map((res) => {
          const row = asArray(asRecord(res.data)["list"])[0];
          if (!row) return null;
          return {
            id: strOf(row["custom_audience_id"], audienceId),
            name: strOf(row["name"], "TikTok Custom Audience"),
            description: null,
            subtype: "custom",
            approximateCountLowerBound: numOf(row["cover_num"]) || null,
            approximateCountUpperBound: null,
            customerFileSource: null,
            status: row["is_valid"] === true ? "ready" : "populating",
            createdAt: parseUtc(row["create_time"]),
            updatedAt: null,
          } satisfies ManagedAudience;
        }),
      ),

    createAudience: ({ token, networkAccountId, name, description, customerFileSource }) =>
      Effect.gen(function* () {
        const advertiserId = rawAdvertiserId(networkAccountId);
        const seed = new TextEncoder().encode("\n");
        const md5 = yield* md5Hex(seed);
        const uploadRes = yield* runSdkWrite(
          http,
          token,
          TikTokBusiness.uploadDmpCustomAudienceFile({
            advertiser_id: advertiserId,
            calculate_type: "EMAIL_SHA256",
            file: seed,
            file_signature: md5,
          }),
        );
        const filePath = strOf(asRecord(uploadRes.data)["file_path"]);
        const created = yield* runSdkWrite(
          http,
          token,
          TikTokBusiness.createDmpCustomAudience({
            advertiser_id: advertiserId,
            custom_audience_name: name,
            calculate_type: "EMAIL_SHA256",
            file_paths: filePath ? [filePath] : [],
          }),
        );

        return {
          id: strOf(asRecord(created.data)["custom_audience_id"]),
          name,
          description: description ?? null,
          subtype: "custom",
          approximateCountLowerBound: null,
          approximateCountUpperBound: null,
          customerFileSource: customerFileSource ?? null,
          status: "populating",
          createdAt: yield* DateTime.now,
          updatedAt: null,
        } satisfies ManagedAudience;
      }),

    updateAudience: ({ token, networkAccountId, audienceId, name, description }) =>
      runSdkWrite(
        http,
        token,
        TikTokBusiness.updateDmpCustomAudience({
          advertiser_id: rawAdvertiserId(networkAccountId),
          custom_audience_id: audienceId,
          custom_audience_name: name,
        }),
      ).pipe(
        Effect.map((): ManagedAudience => ({
          id: audienceId,
          name: name ?? "TikTok Custom Audience",
          description: description ?? null,
          subtype: "custom",
          approximateCountLowerBound: null,
          approximateCountUpperBound: null,
          customerFileSource: null,
          status: "ready",
          createdAt: null,
          updatedAt: null,
        })),
      ),

    deleteAudience: ({ token, networkAccountId, audienceId }) =>
      runSdkWrite(
        http,
        token,
        TikTokBusiness.deleteDmpCustomAudience({
          advertiser_id: rawAdvertiserId(networkAccountId),
          custom_audience_ids: [audienceId],
        }),
      ).pipe(Effect.asVoid),

    addAudienceUsers: ({ token, networkAccountId, audienceId, users }) =>
      Effect.gen(function* () {
        const advertiserId = rawAdvertiserId(networkAccountId);
        const hashes = users
          .map((u: HashedAudienceUser) => u.emailHash ?? u.phoneHash)
          .filter((h): h is string => typeof h === "string" && h.length > 0);
        if (hashes.length === 0) return { receivedCount: 0, sessionId: null };
        const payload = new TextEncoder().encode(`${hashes.join("\n")}\n`);
        const md5 = yield* md5Hex(payload);
        const uploadRes = yield* runSdkWrite(
          http,
          token,
          TikTokBusiness.uploadDmpCustomAudienceFile({
            advertiser_id: advertiserId,
            calculate_type: "EMAIL_SHA256",
            file: payload,
            file_signature: md5,
          }),
        );
        const filePath = strOf(asRecord(uploadRes.data)["file_path"]);
        yield* runSdkWrite(
          http,
          token,
          TikTokBusiness.updateDmpCustomAudience({
            advertiser_id: advertiserId,
            custom_audience_id: audienceId,
            action: "APPEND",
            file_paths: filePath ? [filePath] : [],
          }),
        );

        return { receivedCount: hashes.length, sessionId: filePath || null };
      }),

    removeAudienceUsers: ({ token, networkAccountId, audienceId, users }) =>
      Effect.gen(function* () {
        const advertiserId = rawAdvertiserId(networkAccountId);
        const hashes = users
          .map((u: HashedAudienceUser) => u.emailHash ?? u.phoneHash)
          .filter((h): h is string => typeof h === "string" && h.length > 0);
        if (hashes.length === 0) return { receivedCount: 0, sessionId: null };
        const payload = new TextEncoder().encode(`${hashes.join("\n")}\n`);
        const md5 = yield* md5Hex(payload);
        const uploadRes = yield* runSdkWrite(
          http,
          token,
          TikTokBusiness.uploadDmpCustomAudienceFile({
            advertiser_id: advertiserId,
            calculate_type: "EMAIL_SHA256",
            file: payload,
            file_signature: md5,
          }),
        );
        const filePath = strOf(asRecord(uploadRes.data)["file_path"]);
        yield* runSdkWrite(
          http,
          token,
          TikTokBusiness.updateDmpCustomAudience({
            advertiser_id: advertiserId,
            custom_audience_id: audienceId,
            action: "REMOVE",
            file_paths: filePath ? [filePath] : [],
          }),
        );

        return { receivedCount: hashes.length, sessionId: filePath || null };
      }),

    listSavedAudiences: ({ token, networkAccountId, limit }) =>
      runSdkRead(
        http,
        token,
        TikTokBusiness.listDmpSavedAudience({
          advertiser_id: rawAdvertiserId(networkAccountId),
          page_size: Math.min(limit ?? 100, 100),
        }),
      ).pipe(
        Effect.map((res) => ({
          items: asArray(asRecord(res.data)["saved_audiences"] ?? asRecord(res.data)["list"]).map(
            (row): ManagedSavedAudience => ({
              id: strOf(row["saved_audience_id"]),
              name: strOf(row["saved_audience_name"], "Saved Audience"),
              description: null,
              approximateCountLowerBound: null,
              approximateCountUpperBound: null,
              targeting: null,
              createdAt: null,
              updatedAt: null,
            }),
          ),
          nextCursor: null,
        })),
      ),

    listTrackingTags: ({ token, networkAccountId }) =>
      runSdkRead(
        http,
        token,
        TikTokBusiness.listPixel({
          advertiser_id: rawAdvertiserId(networkAccountId),
          page_size: 100,
        }),
      ).pipe(
        Effect.map((res) =>
          asArray(asRecord(res.data)["pixels"] ?? asRecord(res.data)["list"]).map(
            (row): ManagedTrackingTag => ({
              id: strOf(row["pixel_id"]),
              name: strOf(row["pixel_name"], "TikTok Pixel"),
              platform: "tiktok",
              status: "active",
              snippet: strOf(row["pixel_code"]) || null,
              automaticMatchingEnabled: null,
              lastFiredAt: null,
              createdAt: null,
            }),
          ),
        ),
      ),

    createTrackingTag: ({ token, networkAccountId, name }) =>
      runSdkWrite(
        http,
        token,
        TikTokBusiness.createPixel({
          advertiser_id: rawAdvertiserId(networkAccountId),
          pixel_name: name,
          pixel_category: "ONLINE_STORE",
        }),
      ).pipe(
        Effect.map((res): ManagedTrackingTag => {
          const data = asRecord(res.data);
          return {
            id: strOf(data["pixel_id"]),
            name,
            platform: "tiktok",
            status: "active",
            snippet: strOf(data["pixel_code"]) || null,
            automaticMatchingEnabled: null,
            lastFiredAt: null,
            createdAt: null,
          };
        }),
      ),

    getTrackingTagDiagnostics: ({ token, networkAccountId, tagId }) =>
      runSdkRead(
        http,
        token,
        TikTokBusiness.listPixel({
          advertiser_id: rawAdvertiserId(networkAccountId),
          pixel_id: tagId,
        }),
      ).pipe(
        Effect.map((res): ReadonlyArray<ManagedTrackingTagDiagnostic> => {
          const found = asArray(asRecord(res.data)["pixels"] ?? asRecord(res.data)["list"]);
          return found.length === 0
            ? [
                {
                  key: "pixel_not_found",
                  title: "Pixel not found",
                  result: "error",
                  description: null,
                },
              ]
            : [
                {
                  key: "pixel_active",
                  title: "TikTok Pixel active",
                  result: "ok",
                  description: null,
                },
              ];
        }),
      ),

    getTrackingTagStats: ({ token, networkAccountId, tagId }) =>
      Effect.gen(function* () {
        const now = yield* DateTime.now;
        const res = yield* runSdkRead(
          http,
          token,
          TikTokBusiness.pixelEventStats({
            advertiser_id: rawAdvertiserId(networkAccountId),
            pixel_ids: [tagId],
            date_range: {
              start_date: DateTime.formatIsoDateUtc(DateTime.subtract(now, { days: 7 })),
              end_date: DateTime.formatIsoDateUtc(now),
            },
          }),
        );

        return asArray(asRecord(res.data)["list"]).map((row): ManagedTrackingTagStat => ({
          event: strOf(row["event_type"], "PageView"),
          count: Math.round(numOf(row["total_count"])),
          period: "last_7d",
        }));
      }),

    sendConversionEvents: ({ token, tagId, testEventCode, events }) =>
      callApiJsonRead("POST", "/event/track/", token, {
        event_source: "web",
        event_source_id: tagId,
        ...(testEventCode ? { test_event_code: testEventCode } : {}),
        data: events.map((ev: HashedConversionEvent) => ({
          event: ev.eventName,
          event_time: Math.floor(DateTime.toEpochMillis(ev.eventTime) / 1000),
          event_id: ev.eventId,
          user: {
            ...(ev.userData.emailHash ? { email: ev.userData.emailHash } : {}),
            ...(ev.userData.phoneHash ? { phone: ev.userData.phoneHash } : {}),
            ...(ev.userData.externalIdHash ? { external_id: ev.userData.externalIdHash } : {}),
            ...(ev.userData.clientIpAddress ? { ip: ev.userData.clientIpAddress } : {}),
            ...(ev.userData.clientUserAgent ? { user_agent: ev.userData.clientUserAgent } : {}),
          },
          properties: {
            ...(ev.value !== null ? { value: ev.value } : {}),
            ...(ev.currency ? { currency: ev.currency } : {}),
          },
          ...(ev.eventSourceUrl ? { page: { url: ev.eventSourceUrl } } : {}),
        })),
      }).pipe(
        Effect.mapBoth({
          onFailure: (e): ManagementWrites =>
            e._tag === "NetworkUnavailable" ? OutcomeUnknown.make({}) : e,
          onSuccess: () => ({ receivedCount: events.length }),
        }),
      ),
  };

  const adapter: NetworkAdapter = {
    network: "tiktok",
    signIn,
    describe: ({ networkAccountId, token }) =>
      runSdkRead(
        http,
        token,
        TikTokBusiness.advertiserInfo({
          advertiser_ids: [rawAdvertiserId(networkAccountId)],
          fields: ["advertiser_id", "currency", "timezone", "status"],
        }),
      ).pipe(
        Effect.map((res) => {
          const info = asArray(asRecord(res.data)["list"])[0] ?? {};
          const rawStatus = strOf(info["status"], "STATUS_ENABLE");
          const status = tikTokAccountStatusOf(rawStatus);
          return {
            currency: Option.getOrElse(
              decodeCurrency(strOf(info["currency"], "USD").toUpperCase()),
              () => Currency.make("USD"),
            ),
            status,
            spendCap: null,
            amountSpent: null,
          };
        }),
      ),

    create: (reach) =>
      Effect.gen(function* () {
        const boostLabel = `Peal Spark Boost ${reach.boostId}`;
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
            name: `${boostLabel} — Ad Group`,
            budget: { type: "daily", amount: 2_000 },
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
          name: `${boostLabel} — Spark Ad`,
          creative: {},
        });

        return { objectId: a.id };
      }),

    ...managementBridge(management, { insightsLevel: "campaign" }),
  };

  return adapter;
};

/** TikTok Ads, where its Marketing API app credentials are set, for `RealNetworks`. */
export const tiktokNetworks: Effect.Effect<{ tiktok?: NetworkAdapter }, never, PlatformHttp> =
  Effect.gen(function* () {
    const settings = yield* tiktokAdsSettings;
    const entries: Partial<Record<"tiktok", NetworkAdapter>> = {};
    if (settings !== null) {
      const http = yield* PlatformHttp;
      entries.tiktok = makeTikTokAdsAdapter(settings, http);
    }

    return entries;
  });
