import * as RedditCredentials from "@distilled.cloud/reddit-ads/Credentials";
import * as RedditAds from "@distilled.cloud/reddit-ads/reddit-ads";
import { Retry as RedditRetry } from "@distilled.cloud/reddit-ads/Retry";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { AdEntityStatus, AdObjective, AdWritableStatus } from "peal-contract/AdsSchemas";
import type { AdInsightRow } from "peal-contract/AdsSchemasB2";
import type { AdTargetingOption } from "peal-contract/AdsSchemasC1";
import type { AccountStatus } from "peal-domain-ads/AdAccount/AccountStatus";
import { Currency } from "peal-domain-ads/Money";
import { NetworkAccountId } from "peal-domain-ads/Network";
import { NetworkUnavailable } from "peal-domain-ads/Placement/NetworkErrors";
import {
  asArray,
  asRecord,
  decodeCurrency,
  decodeTimeZone,
  managementBridge,
  microsFromMinor,
  minorFromMicros,
  numOf,
  parseIso,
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
  ManagedAdSet,
  ManagedAudience,
  ManagedBidPricing,
  ManagedCampaign,
  ManagedReachEstimate,
  ManagedSavedAudience,
  ManagedTrackingTag,
  ManagedTrackingTagDiagnostic,
  ManagementReads,
  ManagementWrites,
  NetworkManagementAdapter,
} from "../../Ads/ManagementTypes.ts";
import type { ListedAccount, NetworkAdapter, NetworkSignIn } from "../../Ads/NetworkAdapter.ts";
import { SignInFailed } from "../../Ads/SignInFailed.ts";
import { type OAuthClient, oauthClientOf } from "../OAuthCode.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { withSdk } from "../SdkHttp.ts";

/** A JSON answer, read whole. */
const jsonText = Schema.fromJsonString(Schema.Json);

const REDDIT_OAUTH_AUTH = "https://www.reddit.com/api/v1/authorize";
const REDDIT_OAUTH_TOKEN = "https://www.reddit.com/api/v1/access_token";
const REDDIT_API_BASE = RedditCredentials.DEFAULT_API_BASE_URL;
const REDDIT_USER_AGENT = "web:peal-ads:v1.0.0 (by /u/peal_social)";

export interface RedditAdsSettings {
  readonly client: OAuthClient;
}

const redditAdsScopes = ["adsread", "adsedit", "adsconversions", "history", "read"];

export const redditAdsSettings: Effect.Effect<RedditAdsSettings | null> = Effect.gen(function* () {
  const client = yield* oauthClientOf("REDDIT_ADS");

  return client === null ? null : { client };
}).pipe(Effect.orElseSucceed(() => null));

const toRedditStatus = (status: AdWritableStatus): "ACTIVE" | "PAUSED" =>
  status === "active" ? "ACTIVE" : "PAUSED";

const fromRedditStatus = (status: WireValue): AdEntityStatus => {
  const upper = strOf(status, "PAUSED").toUpperCase();
  if (upper === "ACTIVE") return "active";
  if (upper === "DELETED" || upper === "ARCHIVED") return "deleted";
  return "paused";
};

const toRedditObjective = (objective: AdObjective | undefined): string => {
  switch (objective) {
    case "awareness":
      return "IMPRESSIONS";
    case "leads":
      return "LEAD_GENERATION";
    case "sales":
      return "CONVERSIONS";
    case "appPromotion":
      return "APP_INSTALLS";
    case "engagement":
      return "VIDEO_VIEWABLE_IMPRESSIONS";
    default:
      return "CLICKS";
  }
};

const mapBreakdown = (dim: string): string => {
  switch (dim.toLowerCase()) {
    case "country":
      return "COUNTRY";
    case "region":
      return "REGION";
    case "publisher_platform":
      return "PLACEMENT";
    case "device_platform":
      return "COMMUNITY";
    default:
      return "DATE";
  }
};

const toReadError = (cause: unknown): ManagementReads => toSdkReadError(cause);
const toWriteError = (cause: unknown): ManagementWrites => toSdkWriteError(cause);

const redditSdk = {
  credentials: RedditCredentials.Credentials,
  retry: RedditRetry,
};

const runSdkRead = <A, E>(
  http: PlatformHttp["Service"],
  token: Redacted.Redacted<string>,
  effect: Effect.Effect<A, E, RedditCredentials.Credentials | RedditRetry | HttpClient.HttpClient>,
): Effect.Effect<A, ManagementReads> =>
  RedditCredentials.check({
    accessToken: token,
    apiBaseUrl: REDDIT_API_BASE,
    userAgent: REDDIT_USER_AGENT,
  }).pipe(
    Effect.flatMap((checked) => effect.pipe(withSdk(redditSdk, checked))),
    Effect.provideService(PlatformHttp, http),
    Effect.mapError(toReadError),
  );

const runSdkWrite = <A, E>(
  http: PlatformHttp["Service"],
  token: Redacted.Redacted<string>,
  effect: Effect.Effect<A, E, RedditCredentials.Credentials | RedditRetry | HttpClient.HttpClient>,
): Effect.Effect<A, ManagementWrites> =>
  RedditCredentials.check({
    accessToken: token,
    apiBaseUrl: REDDIT_API_BASE,
    userAgent: REDDIT_USER_AGENT,
  }).pipe(
    Effect.flatMap((checked) => effect.pipe(withSdk(redditSdk, checked))),
    Effect.provideService(PlatformHttp, http),
    Effect.mapError(toWriteError),
  );

const toManagedCampaign = (row: WireRecord, fallbackId = ""): ManagedCampaign => ({
  id: strOf(row["id"], fallbackId),
  name: strOf(row["name"], "Reddit Campaign"),
  status: fromRedditStatus(row["configured_status"] ?? row["effective_status"]),
  objective: strOf(row["objective"]) || null,
  buyingType: "AUCTION",
  dailyBudget:
    strOf(row["goal_type"]) === "DAILY_SPEND" && row["goal_value"] !== undefined
      ? minorFromMicros(row["goal_value"])
      : null,
  lifetimeBudget:
    strOf(row["goal_type"]) === "LIFETIME_SPEND" && row["goal_value"] !== undefined
      ? minorFromMicros(row["goal_value"])
      : null,
  spendCap:
    row["spend_cap"] !== undefined && row["spend_cap"] !== null
      ? minorFromMicros(row["spend_cap"])
      : null,
  createdAt: parseIso(row["created_at"]),
  updatedAt: parseIso(row["modified_at"]),
});

const toManagedAdSet = (row: WireRecord, fallbackId = ""): ManagedAdSet => ({
  id: strOf(row["id"], fallbackId),
  campaignId: strOf(row["campaign_id"]),
  name: strOf(row["name"], "Reddit Ad Group"),
  status: fromRedditStatus(row["configured_status"] ?? row["effective_status"]),
  optimizationGoal: strOf(row["optimization_goal"]) || null,
  billingEvent: strOf(row["bid_type"]) || null,
  bidStrategy: strOf(row["bid_strategy"]) || null,
  bidAmount:
    row["bid_value"] !== undefined && row["bid_value"] !== null
      ? minorFromMicros(row["bid_value"])
      : null,
  dailyBudget:
    strOf(row["goal_type"]) === "DAILY_SPEND" && row["goal_value"] !== undefined
      ? minorFromMicros(row["goal_value"])
      : null,
  lifetimeBudget:
    strOf(row["goal_type"]) === "LIFETIME_SPEND" && row["goal_value"] !== undefined
      ? minorFromMicros(row["goal_value"])
      : null,
  startsAt: parseIso(row["start_time"]),
  endsAt: parseIso(row["end_time"]),
  targeting: null,
});

const toManagedAd = (row: WireRecord, fallbackId = ""): ManagedAd => ({
  id: strOf(row["id"], fallbackId),
  campaignId: strOf(row["campaign_id"]) || null,
  adSetId: strOf(row["ad_group_id"]),
  creativeId: strOf(row["post_id"]) || null,
  name: strOf(row["name"], "Reddit Ad"),
  status: fromRedditStatus(row["configured_status"] ?? row["effective_status"]),
  effectiveStatus: strOf(row["effective_status"] ?? row["configured_status"]) || null,
  createdAt: parseIso(row["created_at"]),
});

/** Builds the Reddit Ads API v3 `NetworkAdapter` over `@distilled.cloud/reddit-ads` and `PlatformHttp`. */
export const makeRedditAdsAdapter = (
  settings: RedditAdsSettings,
  http: PlatformHttp["Service"],
): NetworkAdapter => {
  const signIn: NetworkSignIn = {
    authorizationUrl: ({ state, redirectUri }) => {
      const url = new URL(REDDIT_OAUTH_AUTH);
      url.searchParams.set("client_id", settings.client.clientId);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("state", state);
      url.searchParams.set("redirect_uri", redirectUri);
      url.searchParams.set("duration", "permanent");
      url.searchParams.set("scope", redditAdsScopes.join(" "));
      return url.toString();
    },

    exchange: ({ code, redirectUri }) =>
      Effect.gen(function* () {
        const creds = Buffer.from(
          `${settings.client.clientId}:${Redacted.value(settings.client.clientSecret)}`,
        ).toString("base64");
        const body = new TextEncoder().encode(
          new URLSearchParams({
            grant_type: "authorization_code",
            code,
            redirect_uri: redirectUri,
          }).toString(),
        );
        const res = yield* http
          .send({
            url: new URL(REDDIT_OAUTH_TOKEN),
            method: "POST",
            headers: {
              authorization: `Basic ${creds}`,
              "content-type": "application/x-www-form-urlencoded",
              accept: "application/json",
              "user-agent": REDDIT_USER_AGENT,
            },
            body,
          })
          .pipe(
            Effect.mapError((noAnswer) =>
              NetworkUnavailable.make({
                code: noAnswer.reason ?? "http_error",
                retryAfterMillis: null,
              }),
            ),
          );
        if (res.status >= 500 || res.status === 429) {
          return yield* NetworkUnavailable.make({
            code: `http${res.status}`,
            retryAfterMillis: null,
          });
        }
        if (res.status < 200 || res.status >= 300) {
          return yield* SignInFailed.make({ reason: "codeRejected" });
        }
        const parsed = asRecord(
          yield* Schema.decodeEffect(jsonText)(new TextDecoder().decode(res.body)).pipe(
            Effect.mapError(() => SignInFailed.make({ reason: "codeRejected" })),
          ),
        );
        const accessToken = strOf(parsed["access_token"]);
        if (!accessToken) return yield* SignInFailed.make({ reason: "codeRejected" });
        const token = Redacted.make(accessToken);
        const me = yield* runSdkRead(http, token, RedditAds.getMe({})).pipe(
          Effect.catchTags({
            TokenRejected: () => Effect.succeed(null),
            NetworkRefused: () => Effect.succeed(null),
            NetworkUnavailable: () => Effect.succeed(null),
          }),
        );

        const meData = asRecord(asRecord(me)["data"]);
        const person = strOf(meData["reddit_user_id"] ?? meData["id"], "reddit-ads-user");
        return { person, token };
      }),

    accounts: (token) =>
      Effect.gen(function* () {
        const bizRes = yield* runSdkRead(
          http,
          token,
          RedditAds.listMyBusinesses({ page_size: 50 }),
        );
        const businesses = asArray(asRecord(bizRes)["data"]);
        const accounts: Array<ListedAccount> = [];
        for (const biz of businesses.slice(0, 10)) {
          const businessId = strOf(biz["id"]);
          if (!businessId) continue;
          const accRes = yield* runSdkRead(
            http,
            token,
            RedditAds.listAdAccountsInBusiness({ business_id: businessId, page_size: 100 }),
          );
          for (const acc of asArray(asRecord(accRes)["data"])) {
            const id = strOf(acc["id"]);
            if (!id) continue;
            const tz = Option.getOrNull(decodeTimeZone(strOf(acc["time_zone_id"], "UTC")));
            accounts.push({
              networkAccountId: NetworkAccountId.make(`reddit:${id}`),
              name: strOf(acc["name"], `Reddit Ad Account ${id}`),
              currency: Option.getOrElse(
                decodeCurrency(strOf(acc["currency"], "USD").toUpperCase()),
                () => Currency.make("USD"),
              ),
              timeZone: tz,
              status: "active" as AccountStatus,
            });
          }
        }

        return { accounts, complete: businesses.length <= 10 };
      }),
  };

  const management: NetworkManagementAdapter = {
    listCampaigns: ({ token, networkAccountId, limit, cursor }) =>
      runSdkRead(
        http,
        token,
        RedditAds.listUserCampaigns({
          ad_account_id: rawAccountId(networkAccountId),
          page_size: Math.min(limit ?? 100, 100),
          page_token: cursor,
        }),
      ).pipe(
        Effect.map((res) => {
          const rec = asRecord(res);
          return {
            items: asArray(rec["data"]).map((row) => toManagedCampaign(row)),
            nextCursor: strOf(asRecord(rec["pagination"])["next_url"]) || null,
          };
        }),
      ),

    getCampaign: ({ token, campaignId }) =>
      runSdkRead(http, token, RedditAds.getCampaign({ campaign_id: campaignId })).pipe(
        Effect.map((res) => toManagedCampaign(asRecord(asRecord(res)["data"]), campaignId)),
        Effect.catchTag("NetworkRefused", (e) =>
          e.code === "objectNotFound" ? Effect.succeed(null) : Effect.fail(e),
        ),
      ),

    createCampaign: ({ token, networkAccountId, name, objective, budget }) =>
      runSdkWrite(
        http,
        token,
        RedditAds.createCampaign({
          ad_account_id: rawAccountId(networkAccountId),
          data: {
            name,
            configured_status: "PAUSED",
            objective: toRedditObjective(objective),
            ...(budget !== undefined
              ? {
                  goal_type: budget.type === "daily" ? "DAILY_SPEND" : "LIFETIME_SPEND",
                  goal_value: microsFromMinor(budget.amount),
                }
              : {}),
          },
        }),
      ).pipe(
        Effect.map((res) => {
          const data = asRecord(asRecord(res)["data"]);
          return toManagedCampaign(
            { ...data, name, configured_status: "PAUSED" },
            strOf(data["id"]),
          );
        }),
      ),

    updateCampaign: ({ token, campaignId, name, budget }) =>
      runSdkWrite(
        http,
        token,
        RedditAds.updateCampaign({
          campaign_id: campaignId,
          data: {
            ...(name !== undefined ? { name } : {}),
            ...(budget !== undefined ? { goal_value: microsFromMinor(budget.amount) } : {}),
          },
        }),
      ).pipe(Effect.map((res) => toManagedCampaign(asRecord(asRecord(res)["data"]), campaignId))),

    setCampaignStatus: ({ token, campaignId, status }) =>
      runSdkWrite(
        http,
        token,
        RedditAds.updateCampaign({
          campaign_id: campaignId,
          data: { configured_status: toRedditStatus(status) },
        }),
      ).pipe(
        Effect.map(() =>
          toManagedCampaign(
            { id: campaignId, configured_status: toRedditStatus(status) },
            campaignId,
          ),
        ),
      ),

    deleteCampaign: ({ token, campaignId }) =>
      runSdkWrite(
        http,
        token,
        RedditAds.updateCampaign({
          campaign_id: campaignId,
          data: { configured_status: "DELETED" },
        }),
      ).pipe(Effect.asVoid),

    listAdSets: ({ token, networkAccountId, campaignId, limit, cursor }) =>
      runSdkRead(
        http,
        token,
        RedditAds.listUserAdGroups({
          ad_account_id: rawAccountId(networkAccountId),
          campaign_id: campaignId,
          page_size: Math.min(limit ?? 100, 100),
          page_token: cursor,
        }),
      ).pipe(
        Effect.map((res) => {
          const rec = asRecord(res);
          return {
            items: asArray(rec["data"]).map((row) => toManagedAdSet(row)),
            nextCursor: strOf(asRecord(rec["pagination"])["next_url"]) || null,
          };
        }),
      ),

    getAdSet: ({ token, adSetId }) =>
      runSdkRead(http, token, RedditAds.getAdGroup({ ad_group_id: adSetId })).pipe(
        Effect.map((res) => toManagedAdSet(asRecord(asRecord(res)["data"]), adSetId)),
        Effect.catchTag("NetworkRefused", (e) =>
          e.code === "objectNotFound" ? Effect.succeed(null) : Effect.fail(e),
        ),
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
    }) =>
      runSdkWrite(
        http,
        token,
        RedditAds.createAdGroup({
          ad_account_id: rawAccountId(networkAccountId),
          data: {
            campaign_id: campaignId,
            name,
            configured_status: "PAUSED",
            bid_strategy: "MAXIMIZE_VOLUME",
            bid_type: "CPC",
            ...(bidAmount !== undefined ? { bid_value: microsFromMinor(bidAmount) } : {}),
            goal_type: budget.type === "daily" ? "DAILY_SPEND" : "LIFETIME_SPEND",
            goal_value: microsFromMinor(budget.amount),
            start_time: DateTime.formatIso(startsAt),
            end_time: DateTime.formatIso(endsAt),
          },
        }),
      ).pipe(
        Effect.map((res) => {
          const data = asRecord(asRecord(res)["data"]);
          return toManagedAdSet(
            { ...data, campaign_id: campaignId, name, configured_status: "PAUSED" },
            strOf(data["id"]),
          );
        }),
      ),

    updateAdSet: ({ token, adSetId, name, budget, bidAmount, endsAt }) =>
      runSdkWrite(
        http,
        token,
        RedditAds.updateAdGroup({
          ad_group_id: adSetId,
          data: {
            ...(name !== undefined ? { name } : {}),
            ...(budget !== undefined ? { goal_value: microsFromMinor(budget.amount) } : {}),
            ...(bidAmount !== undefined ? { bid_value: microsFromMinor(bidAmount) } : {}),
            ...(endsAt !== undefined ? { end_time: DateTime.formatIso(endsAt) } : {}),
          },
        }),
      ).pipe(Effect.map((res) => toManagedAdSet(asRecord(asRecord(res)["data"]), adSetId))),

    setAdSetStatus: ({ token, adSetId, status }) =>
      runSdkWrite(
        http,
        token,
        RedditAds.updateAdGroup({
          ad_group_id: adSetId,
          data: { configured_status: toRedditStatus(status) },
        }),
      ).pipe(
        Effect.map(() =>
          toManagedAdSet({ id: adSetId, configured_status: toRedditStatus(status) }, adSetId),
        ),
      ),

    deleteAdSet: ({ token, adSetId }) =>
      runSdkWrite(
        http,
        token,
        RedditAds.updateAdGroup({
          ad_group_id: adSetId,
          data: { configured_status: "DELETED" },
        }),
      ).pipe(Effect.asVoid),

    listAds: ({ token, networkAccountId, campaignId, adSetId, limit, cursor }) =>
      runSdkRead(
        http,
        token,
        RedditAds.listUserAds({
          ad_account_id: rawAccountId(networkAccountId),
          campaign_id: campaignId ? [campaignId] : undefined,
          ad_group_id: adSetId ? [adSetId] : undefined,
          page_size: Math.min(limit ?? 100, 100),
          page_token: cursor,
        }),
      ).pipe(
        Effect.map((res) => {
          const rec = asRecord(res);
          return {
            items: asArray(rec["data"]).map((row) => toManagedAd(row)),
            nextCursor: strOf(asRecord(rec["pagination"])["next_url"]) || null,
          };
        }),
      ),

    getAd: ({ token, adId }) =>
      runSdkRead(http, token, RedditAds.getAd({ ad_id: adId })).pipe(
        Effect.map((res) => toManagedAd(asRecord(asRecord(res)["data"]), adId)),
        Effect.catchTag("NetworkRefused", (e) =>
          e.code === "objectNotFound" ? Effect.succeed(null) : Effect.fail(e),
        ),
      ),

    createAd: ({ token, networkAccountId, adSetId, name, creative }) =>
      runSdkWrite(
        http,
        token,
        RedditAds.createAd({
          ad_account_id: rawAccountId(networkAccountId),
          data: {
            ad_group_id: adSetId,
            name,
            configured_status: "PAUSED",
            ...(creative.creativeId ? { post_id: creative.creativeId } : {}),
            ...(creative.destinationUrl ? { click_url: creative.destinationUrl } : {}),
          },
        }),
      ).pipe(
        Effect.map((res) => {
          const data = asRecord(asRecord(res)["data"]);
          return toManagedAd(
            { ...data, ad_group_id: adSetId, name, configured_status: "PAUSED" },
            strOf(data["id"]),
          );
        }),
      ),

    setAdStatus: ({ token, adId, status }) =>
      runSdkWrite(
        http,
        token,
        RedditAds.updateAd({
          ad_id: adId,
          data: { configured_status: toRedditStatus(status) },
        }),
      ).pipe(
        Effect.map(() =>
          toManagedAd({ id: adId, configured_status: toRedditStatus(status) }, adId),
        ),
      ),

    deleteAd: ({ token, adId }) =>
      runSdkWrite(
        http,
        token,
        RedditAds.updateAd({
          ad_id: adId,
          data: { configured_status: "DELETED" },
        }),
      ).pipe(Effect.asVoid),

    queryInsights: ({ token, networkAccountId, level, objectId, since, until, breakdowns }) => {
      let levelBreakdown: "AD_ID" | "AD_GROUP_ID" | "CAMPAIGN_ID" = "CAMPAIGN_ID";
      if (level === "ad") levelBreakdown = "AD_ID";
      else if (level === "adSet") levelBreakdown = "AD_GROUP_ID";
      const allBreakdowns = [
        "DATE",
        levelBreakdown,
        ...breakdowns.map(mapBreakdown).filter((b) => b !== "DATE"),
      ];
      return runSdkRead(
        http,
        token,
        RedditAds.getReport({
          ad_account_id: rawAccountId(networkAccountId),
          data: {
            starts_at: `${since}T00:00:00Z`,
            ends_at: `${until}T23:59:59Z`,
            breakdowns: allBreakdowns,
            fields: ["IMPRESSIONS", "CLICKS", "SPEND", "REACH"],
            ...(objectId ? { filter: `${levelBreakdown.toLowerCase()}==${objectId}` } : {}),
          },
        }),
      ).pipe(
        Effect.map((res) =>
          asArray(asRecord(asRecord(res)["data"])["metrics"]).map((row): AdInsightRow => {
            const spend = minorFromMicros(row["spend"]);
            const impressions = Math.round(numOf(row["impressions"]));
            const clicks = Math.round(numOf(row["clicks"]));
            const reach = Math.round(numOf(row["reach"]));
            return {
              objectId:
                strOf(row["ad_id"] ?? row["ad_group_id"] ?? row["campaign_id"]) || objectId || null,
              objectName: null,
              day: strOf(row["date"]).slice(0, 10) || null,
              spend,
              impressions,
              reach,
              clicks,
              results: null,
              ctr: impressions > 0 ? clicks / impressions : null,
              cpc: clicks > 0 ? Math.round(spend / clicks) : null,
              cpm: impressions > 0 ? Math.round((spend * 1000) / impressions) : null,
              breakdowns: {},
            };
          }),
        ),
      );
    },

    searchTargeting: ({ token, q, type }) => {
      if (type === "interest") {
        return runSdkRead(http, token, RedditAds.listInterests({ name: q })).pipe(
          Effect.map((res) =>
            asArray(asRecord(res)["data"]).map((row): AdTargetingOption => ({
              id: strOf(row["id"]),
              name: strOf(row["name"]),
              type: "interest",
              audienceSizeLowerBound: null,
              audienceSizeUpperBound: null,
              path: [],
              description: null,
            })),
          ),
        );
      }
      return runSdkRead(http, token, RedditAds.searchCommunities({ query: q, page_size: 50 })).pipe(
        Effect.map((res) =>
          asArray(asRecord(res)["data"]).map((row): AdTargetingOption => ({
            id: strOf(row["id"]),
            name: strOf(row["name"]),
            type: "interest",
            audienceSizeLowerBound: numOf(row["subscriber_count"]) || null,
            audienceSizeUpperBound: null,
            path: [],
            description: strOf(row["description"]) || null,
          })),
        ),
      );
    },

    browseTargeting: ({ token }) =>
      runSdkRead(http, token, RedditAds.listInterests({})).pipe(
        Effect.map((res) =>
          asArray(asRecord(res)["data"])
            .slice(0, 50)
            .map((row): AdTargetingOption => ({
              id: strOf(row["id"]),
              name: strOf(row["name"]),
              type: "interest",
              audienceSizeLowerBound: null,
              audienceSizeUpperBound: null,
              path: [],
              description: null,
            })),
        ),
      ),

    estimateReach: ({ token, networkAccountId }) =>
      runSdkRead(
        http,
        token,
        RedditAds.audienceAndDeliveryEstimates({
          ad_account_id: rawAccountId(networkAccountId),
          data: {
            objective: "CLICKS",
            goal_value: microsFromMinor(5_000),
            ad_group_configs: [{ bid_strategy: "MAXIMIZE_VOLUME", bid_type: "CPC" }],
          },
        }),
      ).pipe(
        Effect.map((res): ManagedReachEstimate => {
          const data = asRecord(asRecord(res)["data"]);
          const range = asRecord(data["audience_size_range"]);
          return {
            estimateReady: true,
            usersLowerBound: numOf(range["min"]) || null,
            usersUpperBound: numOf(range["max"]) || null,
          };
        }),
      ),

    estimateBidPricing: ({ token, networkAccountId, currency }) =>
      Effect.gen(function* () {
        const now = yield* DateTime.now;
        const res = yield* runSdkRead(
          http,
          token,
          RedditAds.suggestBid({
            data: {
              ad_account_id: rawAccountId(networkAccountId),
              bid_type: "CPC",
              campaign_objective: "CLICKS",
              currency,
              duration: {
                start_time: DateTime.formatIso(now),
                end_time: DateTime.formatIso(DateTime.add(now, { days: 7 })),
              },
            },
          }),
        );

        const data = asRecord(asRecord(res)["data"]);
        const min = data["min_bid"] !== undefined ? minorFromMicros(data["min_bid"]) : null;
        const mid =
          data["recommended_bid"] !== undefined ? minorFromMicros(data["recommended_bid"]) : min;
        const max = data["max_bid"] !== undefined ? minorFromMicros(data["max_bid"]) : mid;
        return {
          estimateReady: mid !== null,
          suggestedBidMin: min,
          suggestedBidMedian: mid,
          suggestedBidMax: max,
          estimatedDailyReachLowerBound: null,
          estimatedDailyReachUpperBound: null,
        } satisfies ManagedBidPricing;
      }),

    listAudiences: ({ token, networkAccountId, limit, cursor }) =>
      runSdkRead(
        http,
        token,
        RedditAds.listUserCustomAudiences({
          ad_account_id: rawAccountId(networkAccountId),
          page_size: Math.min(limit ?? 100, 100),
          page_token: cursor,
        }),
      ).pipe(
        Effect.map((res) => {
          const rec = asRecord(res);
          return {
            items: asArray(rec["data"]).map((row): ManagedAudience => ({
              id: strOf(row["id"]),
              name: strOf(row["name"], "Reddit Custom Audience"),
              description: null,
              subtype: "custom",
              approximateCountLowerBound: numOf(row["size_range_lower"]) || null,
              approximateCountUpperBound: numOf(row["size_range_upper"]) || null,
              customerFileSource: null,
              status: strOf(row["status"]) || null,
              createdAt: parseIso(row["created_at"]),
              updatedAt: parseIso(row["modified_at"]),
            })),
            nextCursor: strOf(asRecord(rec["pagination"])["next_url"]) || null,
          };
        }),
      ),

    getAudience: ({ token, audienceId }) =>
      runSdkRead(http, token, RedditAds.getCustomAudience({ audience_id: audienceId })).pipe(
        Effect.map((res): ManagedAudience => {
          const row = asRecord(asRecord(res)["data"]);
          return {
            id: strOf(row["id"], audienceId),
            name: strOf(row["name"], "Reddit Custom Audience"),
            description: null,
            subtype: "custom",
            approximateCountLowerBound: numOf(row["size_range_lower"]) || null,
            approximateCountUpperBound: numOf(row["size_range_upper"]) || null,
            customerFileSource: null,
            status: strOf(row["status"]) || null,
            createdAt: parseIso(row["created_at"]),
            updatedAt: parseIso(row["modified_at"]),
          };
        }),
        Effect.catchTag("NetworkRefused", (e) =>
          e.code === "objectNotFound" ? Effect.succeed(null) : Effect.fail(e),
        ),
      ),

    createAudience: ({ token, networkAccountId, name, description, customerFileSource }) =>
      runSdkWrite(
        http,
        token,
        RedditAds.createCustomAudience({
          ad_account_id: rawAccountId(networkAccountId),
          data: { name, type: "CUSTOMER_LIST" },
        }),
      ).pipe(
        Effect.map((res): ManagedAudience => {
          const data = asRecord(asRecord(res)["data"]);
          return {
            id: strOf(data["id"]),
            name,
            description: description ?? null,
            subtype: "custom",
            approximateCountLowerBound: null,
            approximateCountUpperBound: null,
            customerFileSource: customerFileSource ?? null,
            status: strOf(data["status"], "PENDING"),
            createdAt: parseIso(data["created_at"]),
            updatedAt: null,
          };
        }),
      ),

    deleteAudience: ({ token, audienceId }) =>
      runSdkWrite(http, token, RedditAds.deleteCustomAudience({ audience_id: audienceId })).pipe(
        Effect.asVoid,
      ),

    addAudienceUsers: ({ token, audienceId, users }) => {
      const rows = users
        .map((u: HashedAudienceUser) => (u.emailHash ? [u.emailHash] : null))
        .filter((r): r is Array<string> => r !== null);
      if (rows.length === 0) return Effect.succeed({ receivedCount: 0, sessionId: null });
      return runSdkWrite(
        http,
        token,
        RedditAds.updateCustomAudienceUsers({
          audience_id: audienceId,
          data: {
            action_type: "ADD",
            column_order: ["EMAIL_SHA256"],
            user_data: rows,
          },
        }),
      ).pipe(Effect.map(() => ({ receivedCount: rows.length, sessionId: null })));
    },

    removeAudienceUsers: ({ token, audienceId, users }) => {
      const rows = users
        .map((u: HashedAudienceUser) => (u.emailHash ? [u.emailHash] : null))
        .filter((r): r is Array<string> => r !== null);
      if (rows.length === 0) return Effect.succeed({ receivedCount: 0, sessionId: null });
      return runSdkWrite(
        http,
        token,
        RedditAds.updateCustomAudienceUsers({
          audience_id: audienceId,
          data: {
            action_type: "REMOVE",
            column_order: ["EMAIL_SHA256"],
            user_data: rows,
          },
        }),
      ).pipe(Effect.map(() => ({ receivedCount: rows.length, sessionId: null })));
    },

    listSavedAudiences: ({ token, networkAccountId, limit, cursor }) =>
      runSdkRead(
        http,
        token,
        RedditAds.listSavedAudiences({
          ad_account_id: rawAccountId(networkAccountId),
          page_size: Math.min(limit ?? 100, 100),
          page_token: cursor,
        }),
      ).pipe(
        Effect.map((res) => {
          const rec = asRecord(res);
          return {
            items: asArray(rec["data"]).map((row): ManagedSavedAudience => ({
              id: strOf(row["id"]),
              name: strOf(row["name"], "Reddit Saved Audience"),
              description: null,
              approximateCountLowerBound: null,
              approximateCountUpperBound: null,
              targeting: null,
              createdAt: parseIso(row["created_at"]),
              updatedAt: parseIso(row["modified_at"]),
            })),
            nextCursor: strOf(asRecord(rec["pagination"])["next_url"]) || null,
          };
        }),
      ),

    listTrackingTags: ({ token, networkAccountId }) =>
      runSdkRead(
        http,
        token,
        RedditAds.listPixelsByAdAccount({
          ad_account_id: rawAccountId(networkAccountId),
          page_size: 100,
        }),
      ).pipe(
        Effect.map((res) =>
          asArray(asRecord(res)["data"]).map((row): ManagedTrackingTag => ({
            id: strOf(row["id"]),
            name: strOf(row["name"], "Reddit Pixel"),
            platform: "reddit",
            status: "active",
            snippet: null,
            automaticMatchingEnabled: null,
            lastFiredAt: null,
            createdAt: parseIso(row["created_at"]),
          })),
        ),
      ),

    getTrackingTagDiagnostics: ({ token, tagId }) =>
      runSdkRead(http, token, RedditAds.getLastFiredAt({ pixel_id: tagId })).pipe(
        Effect.map((res): ReadonlyArray<ManagedTrackingTagDiagnostic> => {
          const last = strOf(asRecord(asRecord(res)["data"])["last_fired_at"]);
          return [
            {
              key: last ? "pixel_firing" : "pixel_idle",
              title: last ? "Reddit Pixel firing" : "No recent Reddit Pixel events",
              result: last ? "ok" : "warning",
              description: null,
            },
          ];
        }),
      ),

    sendConversionEvents: ({ token, tagId, testEventCode, events }) =>
      runSdkWrite(
        http,
        token,
        RedditAds.postConversionEvents({
          pixel_id: tagId,
          data: {
            ...(testEventCode ? { test_id: testEventCode } : {}),
            events: events.map((ev: HashedConversionEvent) => ({
              event_at: DateTime.toEpochMillis(ev.eventTime),
              action_source: "WEBSITE",
              ...(ev.eventSourceUrl ? { event_source_url: ev.eventSourceUrl } : {}),
              ...(ev.userData.clickId ? { click_id: ev.userData.clickId } : {}),
              type: { tracking_type: "Custom", custom_event_name: ev.eventName },
              metadata: {
                conversion_id: ev.eventId,
                ...(ev.currency ? { currency: ev.currency } : {}),
                ...(ev.value !== null ? { value_decimal: ev.value } : {}),
              },
              user: {
                ...(ev.userData.emailHash ? { email: ev.userData.emailHash } : {}),
                ...(ev.userData.phoneHash ? { phone_number: ev.userData.phoneHash } : {}),
                ...(ev.userData.externalIdHash ? { external_id: ev.userData.externalIdHash } : {}),
                ...(ev.userData.clientIpAddress ? { ip_address: ev.userData.clientIpAddress } : {}),
                ...(ev.userData.clientUserAgent ? { user_agent: ev.userData.clientUserAgent } : {}),
              },
            })),
          },
        }),
      ).pipe(Effect.map(() => ({ receivedCount: events.length }))),
  };

  const adapter: NetworkAdapter = {
    network: "reddit",
    signIn,
    describe: ({ networkAccountId, token }) =>
      runSdkRead(
        http,
        token,
        RedditAds.getAdAccount({ ad_account_id: rawAccountId(networkAccountId) }),
      ).pipe(
        Effect.map((res) => {
          const data = asRecord(asRecord(res)["data"]);
          return {
            currency: Option.getOrElse(
              decodeCurrency(strOf(data["currency"], "USD").toUpperCase()),
              () => Currency.make("USD"),
            ),
            status: "active" as AccountStatus,
            spendCap: null,
            amountSpent: null,
          };
        }),
      ),

    create: (reach) =>
      Effect.gen(function* () {
        const boostLabel = `Peal Reddit Boost ${reach.boostId}`;
        if (reach.object === "campaign") {
          const c = yield* management.createCampaign!({
            networkAccountId: reach.networkAccountId,
            token: reach.token,
            name: boostLabel,
            objective: "traffic",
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
          name: `${boostLabel} — Promoted Post`,
          creative: {},
        });

        return { objectId: a.id };
      }),

    ...managementBridge(management, { insightsLevel: "campaign" }),
  };

  return adapter;
};

/** Reddit Ads, where its OAuth 2.0 client credentials are set, for `RealNetworks`. */
export const redditNetworks: Effect.Effect<{ reddit?: NetworkAdapter }, never, PlatformHttp> =
  Effect.gen(function* () {
    const settings = yield* redditAdsSettings;
    const entries: Partial<Record<"reddit", NetworkAdapter>> = {};
    if (settings !== null) {
      const http = yield* PlatformHttp;
      entries.reddit = makeRedditAdsAdapter(settings, http);
    }

    return entries;
  });
