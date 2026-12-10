import { Credentials as PinterestCredentials } from "@distilled.cloud/pinterest/Credentials";
import * as Pinterest from "@distilled.cloud/pinterest/pinterest";
import { Retry as PinterestRetry } from "@distilled.cloud/pinterest/Retry";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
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
import {
  NetworkRefused,
  NetworkUnavailable,
  OutcomeUnknown,
  TokenRejected,
} from "peal-domain-ads/Placement/NetworkErrors";
import type { Campaign, InsightDay, Snapshot } from "peal-domain-ads/Reads/Insights";
import { TimeZone } from "peal-domain-ads/TimeZone";
import { modesConfig } from "../../Ads/AdsSettings.ts";
import type { HashedAudienceUser, HashedConversionEvent } from "../../Ads/AudienceHashing.ts";
import type {
  ManagedAd,
  ManagedAdReview,
  ManagedAdSet,
  ManagedAudience,
  ManagedBidPricing,
  ManagedCampaign,
  ManagedLead,
  ManagedLeadForm,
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
import { json } from "../Exchange.ts";
import { type OAuthClient, oauthClientOf } from "../OAuthCode.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { type Failed, onPinterest } from "./PinterestApi.ts";
import type { PinterestSettings } from "./PinterestSettings.ts";

export interface PinterestAdsSettings {
  readonly client: OAuthClient;
  readonly pinterest: PinterestSettings;
}

const pinterestAdsReadScopes = ["ads:read", "boards:read", "pins:read", "user_accounts:read"];

const pinterestAdsSpendScopes = [
  "ads:read",
  "ads:write",
  "boards:read",
  "pins:read",
  "user_accounts:read",
];

export const pinterestAdsSettings: Effect.Effect<PinterestAdsSettings | null> = Effect.gen(
  function* () {
    const dedicated = yield* oauthClientOf("PINTEREST_ADS", "APP_ID", "APP_SECRET");
    const fallback = dedicated ?? (yield* oauthClientOf("PINTEREST", "APP_ID", "APP_SECRET"));
    if (fallback === null) return null;
    const sandbox = yield* Config.Boolean("PINTEREST_SANDBOX").pipe(Config.withDefault(false));
    const pinterest: PinterestSettings = {
      client: fallback,
      api: new URL(sandbox ? "https://api-sandbox.pinterest.com" : "https://api.pinterest.com"),
      authorization: new URL("https://www.pinterest.com/oauth/"),
      processingPoll: Duration.seconds(5),
      processingPolls: 120,
    };
    return { client: fallback, pinterest };
  },
).pipe(Effect.orElseSucceed(() => null));

const decodeCurrency = Schema.decodeUnknownOption(Currency);
const decodeTimeZone = Schema.decodeUnknownOption(TimeZone);

const rawAccountId = (networkAccountId: NetworkAccountId): string => {
  const idx = networkAccountId.indexOf(":");
  return idx === -1 ? networkAccountId : networkAccountId.slice(idx + 1);
};

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const asArray = (value: unknown): ReadonlyArray<Record<string, unknown>> =>
  Array.isArray(value) ? value.map(asRecord) : [];

const strOf = (value: unknown, fallback = ""): string =>
  typeof value === "string" ? value : typeof value === "number" ? String(value) : fallback;

const numOf = (value: unknown, fallback = 0): number => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
};

// Pinterest uses micro-currency (1 USD = 1_000_000 micros; 1 minor cent = 10_000 micros).
const microsFromMinor = (minor: number): number => Math.round(minor * 10_000);
const minorFromMicros = (micros: unknown): number => Math.round(numOf(micros, 0) / 10_000);
const minorFromDecimal = (val: unknown): number => Math.round(numOf(val, 0) * 100);

const parseUnixSeconds = (value: unknown): DateTime.Utc | null => {
  const n = numOf(value, 0);
  if (n <= 0) return null;
  return Option.getOrNull(DateTime.make(n > 1e12 ? n : n * 1000));
};

const toPinterestStatus = (status: AdWritableStatus): "ACTIVE" | "PAUSED" =>
  status === "active" ? "ACTIVE" : "PAUSED";

const fromPinterestStatus = (status: unknown): AdEntityStatus => {
  const upper = strOf(status, "PAUSED").toUpperCase();
  if (upper === "ACTIVE" || upper === "RUNNING") return "active";
  if (upper === "ARCHIVED" || upper === "DELETED") return "deleted";
  return "paused";
};

const toPinterestObjective = (objective: AdObjective | undefined): string => {
  switch (objective) {
    case "awareness":
      return "AWARENESS";
    case "sales":
      return "WEB_CONVERSION";
    case "appPromotion":
      return "CONSIDERATION";
    case "leads":
      return "CONSIDERATION";
    default:
      return "CONSIDERATION";
  }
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
  if (failed.status === 401) return TokenRejected.make({});
  if (failed.status === 429 || failed.status >= 500) {
    return NetworkUnavailable.make({
      code: failed.code !== null ? `pinterest${failed.code}` : `http${failed.status}`,
      retryAfterMillis: failed.retryAfterMillis,
    });
  }
  if (failed.status === 404) {
    return NetworkRefused.make({ kind: "other", code: "objectNotFound" });
  }
  return NetworkRefused.make({
    kind: failed.status === 403 ? "permission" : "other",
    code: failed.code !== null ? `pinterest${failed.code}` : `http${failed.status}`,
  });
};

const writeFailure = (failed: Failed): ManagementWrites => {
  if (failed._tag === "NoAnswer" && failed.noAnswer.sent === "lost") {
    return OutcomeUnknown.make({});
  }
  return readFailure(failed);
};

const toManagedCampaign = (row: Record<string, unknown>, fallbackId = ""): ManagedCampaign => ({
  id: strOf(row["id"], fallbackId),
  name: strOf(row["name"], "Pinterest Campaign"),
  status: fromPinterestStatus(row["status"] ?? row["summary_status"]),
  objective: strOf(row["objective_type"]) || null,
  buyingType: "AUCTION",
  dailyBudget:
    row["daily_spend_cap"] !== undefined && row["daily_spend_cap"] !== null
      ? minorFromMicros(row["daily_spend_cap"])
      : null,
  lifetimeBudget:
    row["lifetime_spend_cap"] !== undefined && row["lifetime_spend_cap"] !== null
      ? minorFromMicros(row["lifetime_spend_cap"])
      : null,
  spendCap: null,
  createdAt: parseUnixSeconds(row["created_time"]),
  updatedAt: parseUnixSeconds(row["updated_time"]),
});

const toManagedAdSet = (row: Record<string, unknown>, fallbackId = ""): ManagedAdSet => ({
  id: strOf(row["id"], fallbackId),
  campaignId: strOf(row["campaign_id"]),
  name: strOf(row["name"], "Pinterest Ad Group"),
  status: fromPinterestStatus(row["status"] ?? row["summary_status"]),
  optimizationGoal: strOf(row["optimization_goal_metadata"]) || null,
  billingEvent: strOf(row["billable_event"]) || null,
  bidStrategy: strOf(row["bid_strategy_type"]) || null,
  bidAmount:
    row["bid_in_micro_currency"] !== undefined && row["bid_in_micro_currency"] !== null
      ? minorFromMicros(row["bid_in_micro_currency"])
      : null,
  dailyBudget:
    strOf(row["budget_type"]) === "DAILY" && row["budget_in_micro_currency"] !== undefined
      ? minorFromMicros(row["budget_in_micro_currency"])
      : null,
  lifetimeBudget:
    strOf(row["budget_type"]) === "LIFETIME" && row["budget_in_micro_currency"] !== undefined
      ? minorFromMicros(row["budget_in_micro_currency"])
      : null,
  startsAt: parseUnixSeconds(row["start_time"]),
  endsAt: parseUnixSeconds(row["end_time"]),
  targeting: null,
});

const toManagedAd = (row: Record<string, unknown>, fallbackId = ""): ManagedAd => ({
  id: strOf(row["id"], fallbackId),
  campaignId: strOf(row["campaign_id"]) || null,
  adSetId: strOf(row["ad_group_id"]),
  creativeId: strOf(row["pin_id"]) || null,
  name: strOf(row["name"], "Pinterest Ad"),
  status: fromPinterestStatus(row["status"] ?? row["summary_status"]),
  effectiveStatus: strOf(row["summary_status"] ?? row["status"]) || null,
  createdAt: parseUnixSeconds(row["created_time"]),
});

const toInsightRow = (
  row: Record<string, unknown>,
  objectIdFallback: string | null,
): AdInsightRow => {
  const spend = minorFromDecimal(row["SPEND_IN_DOLLAR"]);
  const impressions = Math.round(numOf(row["IMPRESSION_1"]) + numOf(row["IMPRESSION_2"]));
  const clicks = Math.round(numOf(row["CLICKTHROUGH_1"]) + numOf(row["CLICKTHROUGH_2"]));
  const results = Math.round(numOf(row["TOTAL_CONVERSIONS"]));
  return {
    objectId: strOf(row["CAMPAIGN_ID"] ?? row["AD_GROUP_ID"] ?? row["AD_ID"]) || objectIdFallback,
    objectName: null,
    day: strOf(row["DATE"]).slice(0, 10) || null,
    spend,
    impressions,
    reach: null,
    clicks,
    results,
    ctr: impressions > 0 ? clicks / impressions : null,
    cpc: clicks > 0 ? Math.round(spend / clicks) : null,
    cpm: impressions > 0 ? Math.round((spend * 1000) / impressions) : null,
    breakdowns: {},
  };
};

/** Builds the Pinterest Ads `NetworkAdapter` over `@distilled.cloud/pinterest` and `PlatformHttp`. */
export const makePinterestAdsAdapter = (
  settings: PinterestAdsSettings,
  http: PlatformHttp["Service"],
  mode: "read" | "spend" = "spend",
): NetworkAdapter => {
  const scopes = mode === "read" ? pinterestAdsReadScopes : pinterestAdsSpendScopes;
  const callRead = <A, E>(
    token: Redacted.Redacted<string>,
    effect: Effect.Effect<A, E, PinterestCredentials | PinterestRetry | HttpClient.HttpClient>,
  ): Effect.Effect<A, ManagementReads> =>
    effect.pipe(
      onPinterest(settings.pinterest, Redacted.value(token)),
      Effect.provideService(PlatformHttp, http),
      Effect.mapError(readFailure),
    );

  const callWrite = <A, E>(
    token: Redacted.Redacted<string>,
    effect: Effect.Effect<A, E, PinterestCredentials | PinterestRetry | HttpClient.HttpClient>,
  ): Effect.Effect<A, ManagementWrites> =>
    effect.pipe(
      onPinterest(settings.pinterest, Redacted.value(token)),
      Effect.provideService(PlatformHttp, http),
      Effect.mapError(writeFailure),
    );

  const signIn: NetworkSignIn = {
    authorizationUrl: ({ state, redirectUri }) => {
      const url = new URL(settings.pinterest.authorization.toString());
      url.searchParams.set("client_id", settings.client.clientId);
      url.searchParams.set("redirect_uri", redirectUri);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("scope", scopes.join(","));
      url.searchParams.set("state", state);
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
            url: new URL("/v5/oauth/token", settings.pinterest.api),
            method: "POST",
            headers: {
              authorization: `Basic ${creds}`,
              "content-type": "application/x-www-form-urlencoded",
              accept: "application/json",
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
          yield* Effect.try({
            try: () => JSON.parse(new TextDecoder().decode(res.body)) as unknown,
            catch: () => SignInFailed.make({ reason: "codeRejected" }),
          }),
        );
        const accessToken = strOf(parsed["access_token"]);
        if (!accessToken) return yield* SignInFailed.make({ reason: "codeRejected" });
        const token = Redacted.make(accessToken);
        const user = yield* callRead(token, Pinterest.getUserAccount({})).pipe(
          Effect.catchTags({
            TokenRejected: () => Effect.succeed(null),
            NetworkRefused: () => Effect.succeed(null),
            NetworkUnavailable: () => Effect.succeed(null),
          }),
        );
        const person = strOf(asRecord(user)["id"] ?? asRecord(user)["username"], "pinterest-user");
        return { person, token };
      }),

    accounts: (token) =>
      callRead(token, Pinterest.listAdAccounts({ page_size: 100 })).pipe(
        Effect.map((res) => {
          const items = asArray(asRecord(res)["items"]);
          const accounts: Array<ListedAccount> = items.map((acc) => {
            const id = strOf(acc["id"]);
            const currency = Option.getOrElse(
              decodeCurrency(strOf(acc["currency"], "USD").toUpperCase()),
              () => Currency.make("USD"),
            );
            const tz = Option.getOrNull(decodeTimeZone("UTC"));
            return {
              networkAccountId: NetworkAccountId.make(`pinterest:${id}`),
              name: strOf(acc["name"], `Pinterest Ad Account ${id}`),
              currency,
              timeZone: tz,
              status: "active" as AccountStatus,
            };
          });
          return { accounts, complete: !asRecord(res)["bookmark"] };
        }),
      ),
  };

  const management: NetworkManagementAdapter = {
    listCampaigns: ({ token, networkAccountId, limit, cursor }) =>
      callRead(
        token,
        Pinterest.listCampaigns({
          ad_account_id: rawAccountId(networkAccountId),
          page_size: Math.min(limit ?? 100, 250),
          bookmark: cursor,
        }),
      ).pipe(
        Effect.map((res) => {
          const rec = asRecord(res);
          return {
            items: asArray(rec["items"]).map((row) => toManagedCampaign(row)),
            nextCursor: strOf(rec["bookmark"]) || null,
          };
        }),
      ),

    getCampaign: ({ token, networkAccountId, campaignId }) =>
      callRead(
        token,
        Pinterest.getCampaign({
          ad_account_id: rawAccountId(networkAccountId),
          campaign_id: campaignId,
        }),
      ).pipe(
        Effect.map((res) => toManagedCampaign(asRecord(res), campaignId)),
        Effect.catchTag("NetworkRefused", (e) =>
          e.code === "objectNotFound" ? Effect.succeed(null) : Effect.fail(e),
        ),
      ),

    createCampaign: ({ token, networkAccountId, name, objective, budget }) =>
      callWrite(
        token,
        Pinterest.createCampaign({
          ad_account_id: rawAccountId(networkAccountId),
          body: [
            {
              name,
              objective_type: toPinterestObjective(objective),
              status: "PAUSED",
              daily_spend_cap:
                budget?.type === "daily" ? microsFromMinor(budget.amount) : undefined,
              lifetime_spend_cap:
                budget?.type === "lifetime" ? microsFromMinor(budget.amount) : undefined,
            },
          ],
        }),
      ).pipe(
        Effect.map((res) => {
          const first = asRecord(asArray(asRecord(res)["items"])[0]?.["data"]);
          return toManagedCampaign(
            { ...first, name, objective_type: toPinterestObjective(objective), status: "PAUSED" },
            strOf(first["id"]),
          );
        }),
      ),

    updateCampaign: ({ token, networkAccountId, campaignId, name, budget }) =>
      callWrite(
        token,
        Pinterest.updateCampaign({
          ad_account_id: rawAccountId(networkAccountId),
          body: [
            {
              id: campaignId,
              name,
              daily_spend_cap:
                budget?.type === "daily" ? microsFromMinor(budget.amount) : undefined,
              lifetime_spend_cap:
                budget?.type === "lifetime" ? microsFromMinor(budget.amount) : undefined,
            },
          ],
        }),
      ).pipe(
        Effect.map((res) => {
          const first = asRecord(asArray(asRecord(res)["items"])[0]?.["data"]);
          return toManagedCampaign(first, campaignId);
        }),
      ),

    setCampaignStatus: ({ token, networkAccountId, campaignId, status }) =>
      callWrite(
        token,
        Pinterest.updateCampaign({
          ad_account_id: rawAccountId(networkAccountId),
          body: [{ id: campaignId, status: toPinterestStatus(status) }],
        }),
      ).pipe(
        Effect.map(() =>
          toManagedCampaign({ id: campaignId, status: toPinterestStatus(status) }, campaignId),
        ),
      ),

    deleteCampaign: ({ token, networkAccountId, campaignId }) =>
      callWrite(
        token,
        Pinterest.updateCampaign({
          ad_account_id: rawAccountId(networkAccountId),
          body: [{ id: campaignId, status: "ARCHIVED" }],
        }),
      ).pipe(Effect.asVoid),

    listAdSets: ({ token, networkAccountId, campaignId, limit, cursor }) =>
      callRead(
        token,
        Pinterest.listAdGroups({
          ad_account_id: rawAccountId(networkAccountId),
          campaign_ids: campaignId ? [campaignId] : undefined,
          page_size: Math.min(limit ?? 100, 250),
          bookmark: cursor,
        }),
      ).pipe(
        Effect.map((res) => {
          const rec = asRecord(res);
          return {
            items: asArray(rec["items"]).map((row) => toManagedAdSet(row)),
            nextCursor: strOf(rec["bookmark"]) || null,
          };
        }),
      ),

    getAdSet: ({ token, networkAccountId, adSetId }) =>
      callRead(
        token,
        Pinterest.getAdGroup({
          ad_account_id: rawAccountId(networkAccountId),
          ad_group_id: adSetId,
        }),
      ).pipe(
        Effect.map((res) => toManagedAdSet(asRecord(res), adSetId)),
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
      callWrite(
        token,
        Pinterest.createAdGroup({
          ad_account_id: rawAccountId(networkAccountId),
          body: [
            {
              name,
              campaign_id: campaignId,
              billable_event: "CLICKTHROUGH",
              status: "PAUSED",
              budget_type: budget.type === "daily" ? "DAILY" : "LIFETIME",
              budget_in_micro_currency: microsFromMinor(budget.amount),
              bid_in_micro_currency:
                bidAmount !== undefined ? microsFromMinor(bidAmount) : undefined,
              start_time: Math.floor(DateTime.toEpochMillis(startsAt) / 1000),
              end_time: Math.floor(DateTime.toEpochMillis(endsAt) / 1000),
            },
          ],
        }),
      ).pipe(
        Effect.map((res) => {
          const first = asRecord(asArray(asRecord(res)["items"])[0]?.["data"]);
          return toManagedAdSet(
            { ...first, campaign_id: campaignId, name, status: "PAUSED" },
            strOf(first["id"]),
          );
        }),
      ),

    updateAdSet: ({ token, networkAccountId, adSetId, name, budget, bidAmount, endsAt }) =>
      callWrite(
        token,
        Pinterest.updateAdGroup({
          ad_account_id: rawAccountId(networkAccountId),
          body: [
            {
              id: adSetId,
              name,
              budget_in_micro_currency:
                budget !== undefined ? microsFromMinor(budget.amount) : undefined,
              bid_in_micro_currency:
                bidAmount !== undefined ? microsFromMinor(bidAmount) : undefined,
              end_time:
                endsAt !== undefined
                  ? Math.floor(DateTime.toEpochMillis(endsAt) / 1000)
                  : undefined,
            },
          ],
        }),
      ).pipe(
        Effect.map((res) => {
          const first = asRecord(asArray(asRecord(res)["items"])[0]?.["data"]);
          return toManagedAdSet(first, adSetId);
        }),
      ),

    setAdSetStatus: ({ token, networkAccountId, adSetId, status }) =>
      callWrite(
        token,
        Pinterest.updateAdGroup({
          ad_account_id: rawAccountId(networkAccountId),
          body: [{ id: adSetId, status: toPinterestStatus(status) }],
        }),
      ).pipe(
        Effect.map(() =>
          toManagedAdSet({ id: adSetId, status: toPinterestStatus(status) }, adSetId),
        ),
      ),

    deleteAdSet: ({ token, networkAccountId, adSetId }) =>
      callWrite(
        token,
        Pinterest.updateAdGroup({
          ad_account_id: rawAccountId(networkAccountId),
          body: [{ id: adSetId, status: "ARCHIVED" }],
        }),
      ).pipe(Effect.asVoid),

    listAds: ({ token, networkAccountId, campaignId, adSetId, limit, cursor }) =>
      callRead(
        token,
        Pinterest.listAds({
          ad_account_id: rawAccountId(networkAccountId),
          campaign_ids: campaignId ? [campaignId] : undefined,
          ad_group_ids: adSetId ? [adSetId] : undefined,
          page_size: Math.min(limit ?? 100, 250),
          bookmark: cursor,
        }),
      ).pipe(
        Effect.map((res) => {
          const rec = asRecord(res);
          return {
            items: asArray(rec["items"]).map((row) => toManagedAd(row)),
            nextCursor: strOf(rec["bookmark"]) || null,
          };
        }),
      ),

    getAd: ({ token, networkAccountId, adId }) =>
      callRead(
        token,
        Pinterest.getAd({
          ad_account_id: rawAccountId(networkAccountId),
          ad_id: adId,
        }),
      ).pipe(
        Effect.map((res) => toManagedAd(asRecord(res), adId)),
        Effect.catchTag("NetworkRefused", (e) =>
          e.code === "objectNotFound" ? Effect.succeed(null) : Effect.fail(e),
        ),
      ),

    createAd: ({ token, networkAccountId, adSetId, name, creative }) =>
      callWrite(
        token,
        Pinterest.createAds({
          ad_account_id: rawAccountId(networkAccountId),
          body: [
            {
              ad_group_id: adSetId,
              name,
              pin_id: creative.creativeId ?? "",
              creative_type: creative.videoId ? "VIDEO" : "REGULAR",
              status: "PAUSED",
              destination_url: creative.destinationUrl,
            },
          ],
        }),
      ).pipe(
        Effect.map((res) => {
          const first = asRecord(asArray(asRecord(res)["items"])[0]?.["data"]);
          return toManagedAd(
            { ...first, ad_group_id: adSetId, name, status: "PAUSED" },
            strOf(first["id"]),
          );
        }),
      ),

    setAdStatus: ({ token, networkAccountId, adId, status }) =>
      callWrite(
        token,
        Pinterest.updateAds({
          ad_account_id: rawAccountId(networkAccountId),
          body: [{ id: adId, status: toPinterestStatus(status) }],
        }),
      ).pipe(Effect.map(() => toManagedAd({ id: adId, status: toPinterestStatus(status) }, adId))),

    deleteAd: ({ token, networkAccountId, adId }) =>
      callWrite(
        token,
        Pinterest.updateAds({
          ad_account_id: rawAccountId(networkAccountId),
          body: [{ id: adId, status: "ARCHIVED" }],
        }),
      ).pipe(Effect.asVoid),

    getAdReview: ({ token, networkAccountId, adId }) =>
      callRead(
        token,
        Pinterest.getAd({
          ad_account_id: rawAccountId(networkAccountId),
          ad_id: adId,
        }),
      ).pipe(
        Effect.map((res): ManagedAdReview => {
          const rec = asRecord(res);
          const raw = strOf(rec["review_status"]).toUpperCase();
          const reviewStatus: ManagedAdReview["reviewStatus"] =
            raw === "APPROVED"
              ? "approved"
              : raw === "REJECTED"
                ? "rejected"
                : raw === "PENDING"
                  ? "inReview"
                  : "unknown";
          const reasons = Array.isArray(rec["rejected_reasons"])
            ? rec["rejected_reasons"].map((code) => ({
                code: strOf(code, "policy_violation"),
                level: "error" as const,
                field: null,
              }))
            : [];
          return {
            adId,
            reviewStatus,
            effectiveStatus: strOf(rec["summary_status"]) || null,
            issues: reasons,
          };
        }),
        Effect.catchTag("NetworkRefused", (e) =>
          e.code === "objectNotFound" ? Effect.succeed(null) : Effect.fail(e),
        ),
      ),

    queryInsights: ({ token, networkAccountId, level, objectId, since, until }) => {
      const accountId = rawAccountId(networkAccountId);
      const columns = [
        "SPEND_IN_DOLLAR",
        "IMPRESSION_1",
        "IMPRESSION_2",
        "CLICKTHROUGH_1",
        "CLICKTHROUGH_2",
        "TOTAL_CONVERSIONS",
      ];
      if (level === "campaign" && objectId) {
        return callRead(
          token,
          Pinterest.getCampaignsAnalytics({
            ad_account_id: accountId,
            start_date: since,
            end_date: until,
            campaign_ids: [objectId],
            columns,
            granularity: "DAY",
          }),
        ).pipe(Effect.map((res) => asArray(res).map((row) => toInsightRow(row, objectId))));
      }
      return callRead(
        token,
        Pinterest.getAdAccountAnalytics({
          ad_account_id: accountId,
          start_date: since,
          end_date: until,
          columns,
          granularity: "DAY",
        }),
      ).pipe(Effect.map((res) => asArray(res).map((row) => toInsightRow(row, objectId ?? null))));
    },

    createReport: ({ token, networkAccountId, level, since, until }) =>
      callWrite(
        token,
        Pinterest.createAnalyticsReport({
          ad_account_id: rawAccountId(networkAccountId),
          start_date: since,
          end_date: until,
          granularity: "DAY",
          level:
            level === "ad"
              ? "PIN_PROMOTION"
              : level === "adSet"
                ? "AD_GROUP"
                : level === "campaign"
                  ? "CAMPAIGN"
                  : "ADVERTISER",
          columns: ["SPEND_IN_DOLLAR", "IMPRESSION_1", "CLICKTHROUGH_1", "TOTAL_CONVERSIONS"],
        }),
      ).pipe(
        Effect.map((res): ManagedReport => ({
          reportId: strOf(asRecord(res)["token"]),
          status: "pending",
          percentComplete: 0,
          rows: [],
        })),
      ),

    getReport: ({ token, networkAccountId, reportId }) =>
      callRead(
        token,
        Pinterest.getAnalyticsReport({
          ad_account_id: rawAccountId(networkAccountId),
          token: reportId,
        }),
      ).pipe(
        Effect.map((res): ManagedReport => {
          const st = strOf(asRecord(res)["report_status"], "IN_PROGRESS").toUpperCase();
          const status: ManagedReport["status"] =
            st === "FINISHED"
              ? "completed"
              : st === "FAILED" || st === "EXPIRED"
                ? "failed"
                : "running";
          return {
            reportId,
            status,
            percentComplete: status === "completed" ? 100 : 50,
            rows: [],
          };
        }),
      ),

    searchTargeting: ({ token, networkAccountId, q }) =>
      callRead(
        token,
        Pinterest.getTargetingOption({
          targeting_type: "INTEREST",
          ad_account_id: rawAccountId(networkAccountId),
        }),
      ).pipe(
        Effect.map((res) => {
          const needle = q.trim().toLowerCase();
          return asArray(res)
            .filter((row) => !needle || strOf(row["name"]).toLowerCase().includes(needle))
            .slice(0, 50)
            .map((row): AdTargetingOption => ({
              id: strOf(row["id"]),
              name: strOf(row["name"]),
              type: "interest",
              audienceSizeLowerBound: null,
              audienceSizeUpperBound: null,
              path: [],
              description: null,
            }));
        }),
      ),

    browseTargeting: ({ token, networkAccountId }) =>
      callRead(
        token,
        Pinterest.getTargetingOption({
          targeting_type: "INTEREST",
          ad_account_id: rawAccountId(networkAccountId),
        }),
      ).pipe(
        Effect.map((res) =>
          asArray(res)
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
      callRead(
        token,
        Pinterest.getAdGroupsAudienceSizing({
          ad_account_id: rawAccountId(networkAccountId),
          objective_type: "CONSIDERATION",
        }),
      ).pipe(
        Effect.map((res): ManagedReachEstimate => ({
          estimateReady: true,
          usersLowerBound: numOf(asRecord(res)["lower_bound"]) || null,
          usersUpperBound: numOf(asRecord(res)["upper_bound"]) || null,
        })),
      ),

    estimateBidPricing: ({ token, networkAccountId, currency }) =>
      callRead(
        token,
        Pinterest.getAdGroupsBidFloor({
          ad_account_id: rawAccountId(networkAccountId),
          bid_floor_specs: [{ billable_event: "CLICKTHROUGH", currency }],
        }),
      ).pipe(
        Effect.map((res): ManagedBidPricing => {
          const floors = Array.isArray(asRecord(res)["bid_floors"])
            ? (asRecord(res)["bid_floors"] as ReadonlyArray<number>)
            : [];
          const first = floors[0];
          const minor = typeof first === "number" ? minorFromMicros(first) : null;
          return {
            estimateReady: minor !== null,
            suggestedBidMin: minor,
            suggestedBidMedian: minor,
            suggestedBidMax: minor,
            estimatedDailyReachLowerBound: null,
            estimatedDailyReachUpperBound: null,
          };
        }),
      ),

    listAudiences: ({ token, networkAccountId, limit, cursor }) =>
      callRead(
        token,
        Pinterest.listAudiences({
          ad_account_id: rawAccountId(networkAccountId),
          page_size: Math.min(limit ?? 100, 250),
          bookmark: cursor,
        }),
      ).pipe(
        Effect.map((res) => {
          const rec = asRecord(res);
          return {
            items: asArray(rec["items"]).map((row): ManagedAudience => ({
              id: strOf(row["id"]),
              name: strOf(row["name"], "Pinterest Audience"),
              description: strOf(row["description"]) || null,
              subtype: "custom",
              approximateCountLowerBound: numOf(row["size"]) || null,
              approximateCountUpperBound: null,
              customerFileSource: null,
              status: strOf(row["status"]) || null,
              createdAt: parseUnixSeconds(row["created_timestamp"]),
              updatedAt: parseUnixSeconds(row["updated_timestamp"]),
            })),
            nextCursor: strOf(rec["bookmark"]) || null,
          };
        }),
      ),

    getAudience: ({ token, networkAccountId, audienceId }) =>
      callRead(
        token,
        Pinterest.getAudience({
          ad_account_id: rawAccountId(networkAccountId),
          audience_id: audienceId,
        }),
      ).pipe(
        Effect.map((res): ManagedAudience => {
          const row = asRecord(res);
          return {
            id: strOf(row["id"], audienceId),
            name: strOf(row["name"], "Pinterest Audience"),
            description: strOf(row["description"]) || null,
            subtype: "custom",
            approximateCountLowerBound: numOf(row["size"]) || null,
            approximateCountUpperBound: null,
            customerFileSource: null,
            status: strOf(row["status"]) || null,
            createdAt: parseUnixSeconds(row["created_timestamp"]),
            updatedAt: parseUnixSeconds(row["updated_timestamp"]),
          };
        }),
        Effect.catchTag("NetworkRefused", (e) =>
          e.code === "objectNotFound" ? Effect.succeed(null) : Effect.fail(e),
        ),
      ),

    createAudience: ({ token, networkAccountId, name, description, customerFileSource }) =>
      callWrite(
        token,
        Pinterest.createCustomerList({
          ad_account_id: rawAccountId(networkAccountId),
          name,
          list_type: "EMAIL",
          records: "",
        }),
      ).pipe(
        Effect.map((res): ManagedAudience => ({
          id: strOf(asRecord(res)["id"]),
          name,
          description: description ?? null,
          subtype: "custom",
          approximateCountLowerBound: null,
          approximateCountUpperBound: null,
          customerFileSource: customerFileSource ?? null,
          status: strOf(asRecord(res)["status"], "PROCESSING"),
          createdAt: parseUnixSeconds(asRecord(res)["created_time"]),
          updatedAt: null,
        })),
      ),

    updateAudience: ({ token, networkAccountId, audienceId, name, description }) =>
      callWrite(
        token,
        Pinterest.updateAudience({
          ad_account_id: rawAccountId(networkAccountId),
          audience_id: audienceId,
          name,
          description,
          operation_type: "UPDATE",
        }),
      ).pipe(
        Effect.map((res): ManagedAudience => ({
          id: strOf(asRecord(res)["id"], audienceId),
          name: strOf(asRecord(res)["name"], name ?? "Pinterest Audience"),
          description: strOf(asRecord(res)["description"], description ?? "") || null,
          subtype: "custom",
          approximateCountLowerBound: null,
          approximateCountUpperBound: null,
          customerFileSource: null,
          status: strOf(asRecord(res)["status"]) || null,
          createdAt: null,
          updatedAt: null,
        })),
      ),

    addAudienceUsers: ({ token, networkAccountId, audienceId, users }) => {
      const hashes = users
        .map((u: HashedAudienceUser) => u.emailHash ?? u.phoneHash)
        .filter((h): h is string => typeof h === "string" && h.length > 0);
      if (hashes.length === 0) return Effect.succeed({ receivedCount: 0, sessionId: null });
      return callWrite(
        token,
        Pinterest.updateCustomerList({
          ad_account_id: rawAccountId(networkAccountId),
          customer_list_id: audienceId,
          operation_type: "ADD",
          records: hashes.join(","),
        }),
      ).pipe(Effect.map(() => ({ receivedCount: hashes.length, sessionId: null })));
    },

    removeAudienceUsers: ({ token, networkAccountId, audienceId, users }) => {
      const hashes = users
        .map((u: HashedAudienceUser) => u.emailHash ?? u.phoneHash)
        .filter((h): h is string => typeof h === "string" && h.length > 0);
      if (hashes.length === 0) return Effect.succeed({ receivedCount: 0, sessionId: null });
      return callWrite(
        token,
        Pinterest.updateCustomerList({
          ad_account_id: rawAccountId(networkAccountId),
          customer_list_id: audienceId,
          operation_type: "REMOVE",
          records: hashes.join(","),
        }),
      ).pipe(Effect.map(() => ({ receivedCount: hashes.length, sessionId: null })));
    },

    listSavedAudiences: ({ token, networkAccountId, limit, cursor }) =>
      callRead(
        token,
        Pinterest.listTargetingTemplate({
          ad_account_id: rawAccountId(networkAccountId),
          page_size: Math.min(limit ?? 100, 250),
          bookmark: cursor,
        }),
      ).pipe(
        Effect.map((res) => {
          const rec = asRecord(res);
          return {
            items: asArray(rec["items"]).map((row): ManagedSavedAudience => ({
              id: strOf(row["id"]),
              name: strOf(row["name"], "Targeting Template"),
              description: null,
              approximateCountLowerBound: null,
              approximateCountUpperBound: null,
              targeting: null,
              createdAt: parseUnixSeconds(row["created_time"]),
              updatedAt: parseUnixSeconds(row["updated_time"]),
            })),
            nextCursor: strOf(rec["bookmark"]) || null,
          };
        }),
      ),

    listLeadForms: ({ token, networkAccountId, limit, cursor }) =>
      callRead(
        token,
        Pinterest.listLeadForms({
          ad_account_id: rawAccountId(networkAccountId),
          page_size: Math.min(limit ?? 100, 250),
          bookmark: cursor,
        }),
      ).pipe(
        Effect.map((res) => {
          const rec = asRecord(res);
          return {
            items: asArray(rec["items"]).map((row): ManagedLeadForm => ({
              id: strOf(row["id"]),
              pageId: null,
              name: strOf(row["name"], "Pinterest Lead Form"),
              status: strOf(row["status"]) || null,
              locale: null,
              privacyPolicyUrl: strOf(row["privacy_policy_link"]) || null,
              leadsCount: null,
              questions: [],
              createdAt: parseUnixSeconds(row["created_time"]),
            })),
            nextCursor: strOf(rec["bookmark"]) || null,
          };
        }),
      ),

    getLeadForm: ({ token, networkAccountId, formId }) =>
      callRead(
        token,
        Pinterest.getLeadForm({
          ad_account_id: rawAccountId(networkAccountId),
          lead_form_id: formId,
        }),
      ).pipe(
        Effect.map((res): ManagedLeadForm => {
          const row = asRecord(res);
          return {
            id: strOf(row["id"], formId),
            pageId: null,
            name: strOf(row["name"], "Pinterest Lead Form"),
            status: strOf(row["status"]) || null,
            locale: null,
            privacyPolicyUrl: strOf(row["privacy_policy_link"]) || null,
            leadsCount: null,
            questions: [],
            createdAt: parseUnixSeconds(row["created_time"]),
          };
        }),
        Effect.catchTag("NetworkRefused", (e) =>
          e.code === "objectNotFound" ? Effect.succeed(null) : Effect.fail(e),
        ),
      ),

    createLeadForm: ({ token, networkAccountId, name, privacyPolicyUrl }) =>
      callWrite(
        token,
        Pinterest.createLeadForm({
          ad_account_id: rawAccountId(networkAccountId),
          body: [
            {
              name,
              privacy_policy_link: privacyPolicyUrl,
              has_accepted_terms: true,
              completion_message: "Thank you for your interest.",
              questions: [{ question_type: "EMAIL" }, { question_type: "FULL_NAME" }],
            },
          ],
        }),
      ).pipe(
        Effect.map((res): ManagedLeadForm => {
          const first = asRecord(asArray(asRecord(res)["items"])[0]?.["data"]);
          return {
            id: strOf(first["id"]),
            pageId: null,
            name,
            status: "PUBLISHED",
            locale: null,
            privacyPolicyUrl,
            leadsCount: 0,
            questions: [],
            createdAt: parseUnixSeconds(first["created_time"]),
          };
        }),
      ),

    createTestLead: ({ token, networkAccountId, formId, fields }) =>
      callWrite(
        token,
        Pinterest.createLeadFormTest({
          ad_account_id: rawAccountId(networkAccountId),
          lead_form_id: formId,
          answers: (fields ?? []).map((f) => f.values[0] ?? "test"),
        }),
      ).pipe(
        Effect.map((res): ManagedLead => ({
          id: strOf(asRecord(res)["subscription_id"], `test_${formId}`),
          formId,
          adId: null,
          campaignId: null,
          isTest: true,
          fields: fields ?? [],
          createdAt: null,
        })),
      ),

    listTrackingTags: ({ token, networkAccountId }) =>
      callRead(
        token,
        Pinterest.listConversionTags({
          ad_account_id: rawAccountId(networkAccountId),
        }),
      ).pipe(
        Effect.map((res) =>
          asArray(asRecord(res)["items"]).map((row): ManagedTrackingTag => ({
            id: strOf(row["id"]),
            name: strOf(row["name"], "Pinterest Tag"),
            platform: "pinterest",
            status: strOf(row["status"]) || null,
            snippet: strOf(row["code_snippet"]) || null,
            automaticMatchingEnabled:
              typeof asRecord(row["configs"])["aem_enabled"] === "boolean"
                ? (asRecord(row["configs"])["aem_enabled"] as boolean)
                : null,
            lastFiredAt: parseUnixSeconds(row["last_fired_time_ms"]),
            createdAt: null,
          })),
        ),
      ),

    createTrackingTag: ({ token, networkAccountId, name }) =>
      callWrite(
        token,
        Pinterest.createConversionTag({
          ad_account_id: rawAccountId(networkAccountId),
          name,
          aem_enabled: true,
        }),
      ).pipe(
        Effect.map((res): ManagedTrackingTag => {
          const row = asRecord(res);
          return {
            id: strOf(row["id"]),
            name,
            platform: "pinterest",
            status: strOf(row["status"], "ACTIVE"),
            snippet: strOf(row["code_snippet"]) || null,
            automaticMatchingEnabled: true,
            lastFiredAt: null,
            createdAt: null,
          };
        }),
      ),

    getTrackingTagDiagnostics: ({ token, networkAccountId, tagId }) =>
      callRead(
        token,
        Pinterest.listConversionTags({ ad_account_id: rawAccountId(networkAccountId) }),
      ).pipe(
        Effect.map((res): ReadonlyArray<ManagedTrackingTagDiagnostic> => {
          const found = asArray(asRecord(res)["items"]).find((row) => strOf(row["id"]) === tagId);
          return found
            ? [
                {
                  key: "tag_active",
                  title: "Pinterest Tag active",
                  result: "ok",
                  description: null,
                },
              ]
            : [
                {
                  key: "tag_not_found",
                  title: "Tag not found",
                  result: "error",
                  description: null,
                },
              ];
        }),
      ),

    getTrackingTagStats: () => Effect.succeed<ReadonlyArray<ManagedTrackingTagStat>>([]),

    sendConversionEvents: ({ token, networkAccountId, testEventCode, events }) =>
      Effect.gen(function* () {
        const accountId = rawAccountId(networkAccountId);
        const query = testEventCode ? "?test=true" : "";
        const encoded = json({
          data: events.map((ev: HashedConversionEvent) => ({
            event_name: ev.eventName.toLowerCase(),
            action_source: ev.actionSource,
            event_time: Math.floor(DateTime.toEpochMillis(ev.eventTime) / 1000),
            event_id: ev.eventId,
            ...(ev.eventSourceUrl ? { event_source_url: ev.eventSourceUrl } : {}),
            user_data: {
              ...(ev.userData.emailHash ? { em: [ev.userData.emailHash] } : {}),
              ...(ev.userData.phoneHash ? { ph: [ev.userData.phoneHash] } : {}),
              ...(ev.userData.externalIdHash ? { external_id: [ev.userData.externalIdHash] } : {}),
              ...(ev.userData.clientIpAddress
                ? { client_ip_address: ev.userData.clientIpAddress }
                : {}),
              ...(ev.userData.clientUserAgent
                ? { client_user_agent: ev.userData.clientUserAgent }
                : {}),
            },
            custom_data: {
              ...(ev.currency ? { currency: ev.currency } : {}),
              ...(ev.value !== null ? { value: String(ev.value) } : {}),
            },
          })),
        });
        const res = yield* http
          .send({
            url: new URL(
              `/v5/ad_accounts/${encodeURIComponent(accountId)}/events${query}`,
              settings.pinterest.api,
            ),
            method: "POST",
            headers: {
              ...encoded.headers,
              authorization: `Bearer ${Redacted.value(token)}`,
            },
            body: encoded.body,
          })
          .pipe(
            Effect.mapError((noAnswer): ManagementWrites =>
              noAnswer.sent === "lost"
                ? OutcomeUnknown.make({})
                : NetworkUnavailable.make({
                    code: noAnswer.reason ?? "http_error",
                    retryAfterMillis: null,
                  }),
            ),
          );
        if (res.status === 401) return yield* TokenRejected.make({});
        if (res.status === 429 || res.status >= 500) {
          return yield* NetworkUnavailable.make({
            code: `http${res.status}`,
            retryAfterMillis: null,
          });
        }
        if (res.status < 200 || res.status >= 300) {
          return yield* NetworkRefused.make({ code: `http${res.status}`, kind: "other" });
        }
        return { receivedCount: events.length };
      }),
  };

  const adapter: NetworkAdapter = {
    network: "pinterest",
    signIn,
    describe: ({ networkAccountId, token }) =>
      callRead(
        token,
        Pinterest.getAdAccount({ ad_account_id: rawAccountId(networkAccountId) }),
      ).pipe(
        Effect.map((res) => {
          const rec = asRecord(res);
          return {
            currency: Option.getOrElse(
              decodeCurrency(strOf(rec["currency"], "USD").toUpperCase()),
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
        const boostLabel = `Peal Pin Boost ${reach.boostId}`;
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
          name: `${boostLabel} — Promoted Pin`,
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
          level: "account",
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
};

/** Pinterest Ads, where its OAuth app credentials are set, for `RealNetworks`. */
export const pinterestNetworks: Effect.Effect<{ pinterest?: NetworkAdapter }, never, PlatformHttp> =
  Effect.gen(function* () {
    const settings = yield* pinterestAdsSettings;
    const modes = yield* modesConfig.pipe(
      Effect.orElseSucceed(() => ({ pinterest: "read" as const })),
    );
    const entries: { pinterest?: NetworkAdapter } = {};
    if (settings !== null) {
      const http = yield* PlatformHttp;
      entries.pinterest = makePinterestAdsAdapter(
        settings,
        http,
        modes.pinterest === "spend" ? "spend" : "read",
      );
    }
    return entries;
  });
