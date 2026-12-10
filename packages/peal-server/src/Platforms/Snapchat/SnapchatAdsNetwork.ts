import * as SnapchatAds from "@distilled.cloud/snapchat/ads";
import * as SnapchatConversions from "@distilled.cloud/snapchat/conversions";
import * as SnapchatCredentials from "@distilled.cloud/snapchat/Credentials";
import { Retry as SnapchatRetry } from "@distilled.cloud/snapchat/Retry";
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
import {
  NetworkRefused,
  NetworkUnavailable,
  OutcomeUnknown,
  TokenRejected,
} from "peal-domain-ads/Placement/NetworkErrors";
import type { Campaign, InsightDay, Snapshot } from "peal-domain-ads/Reads/Insights";
import { TimeZone } from "peal-domain-ads/TimeZone";
import type { HashedAudienceUser, HashedConversionEvent } from "../../Ads/AudienceHashing.ts";
import type {
  ManagedAd,
  ManagedAdSet,
  ManagedAudience,
  ManagedBidPricing,
  ManagedCampaign,
  ManagedCreative,
  ManagedReachEstimate,
  ManagedTrackingTag,
  ManagementReads,
  ManagementWrites,
  NetworkManagementAdapter,
} from "../../Ads/ManagementTypes.ts";
import type { ListedAccount, NetworkAdapter, NetworkSignIn } from "../../Ads/NetworkAdapter.ts";
import { SignInFailed } from "../../Ads/SignInFailed.ts";
import { json } from "../Exchange.ts";
import { type OAuthClient, oauthClientOf } from "../OAuthCode.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { noAnswerOf, withSdk } from "../SdkHttp.ts";

const SNAP_OAUTH_AUTH = "https://accounts.snapchat.com/login/oauth2/authorize";
const SNAP_OAUTH_TOKEN = "https://accounts.snapchat.com/login/oauth2/access_token";
const SNAP_ADS_BASE = "https://adsapi.snapchat.com/v1";

export interface SnapchatAdsSettings {
  readonly client: OAuthClient;
}

const snapAdsScopes = ["snapchat-marketing-api"];

export const snapchatAdsSettings: Effect.Effect<SnapchatAdsSettings | null> = Effect.gen(
  function* () {
    const dedicated = yield* oauthClientOf("SNAPCHAT_ADS");
    const client = dedicated ?? (yield* oauthClientOf("SNAPCHAT"));
    return client === null ? null : { client };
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

// Snapchat Marketing API uses micro-currency (1 USD = 1_000_000; 1 minor cent = 10_000).
const microsFromMinor = (minor: number): number => Math.round(minor * 10_000);
const minorFromMicros = (micros: unknown): number => Math.round(numOf(micros, 0) / 10_000);

const parseIso = (value: unknown): DateTime.Utc | null => {
  const s = strOf(value);
  return s ? Option.getOrNull(DateTime.make(s)) : null;
};

const toSnapStatus = (status: AdWritableStatus): "ACTIVE" | "PAUSED" =>
  status === "active" ? "ACTIVE" : "PAUSED";

const fromSnapStatus = (status: unknown): AdEntityStatus => {
  const upper = strOf(status, "PAUSED").toUpperCase();
  if (upper === "ACTIVE") return "active";
  if (upper === "DELETED") return "deleted";
  return "paused";
};

const toSnapObjective = (objective: AdObjective | undefined): string => {
  switch (objective) {
    case "awareness":
      return "BRAND_AWARENESS";
    case "leads":
      return "LEAD_GENERATION";
    case "sales":
      return "WEB_CONVERSION";
    case "appPromotion":
      return "APP_PROMOTION";
    case "engagement":
      return "ENGAGEMENT";
    default:
      return "WEB_VIEW";
  }
};

const toReadError = (error: unknown): ManagementReads => {
  const noAnswer = noAnswerOf(error);
  if (noAnswer !== undefined) {
    return NetworkUnavailable.make({ code: noAnswer.reason ?? "noAnswer", retryAfterMillis: null });
  }
  if (typeof error === "object" && error !== null && "_tag" in error) {
    const tag = String((error as { readonly _tag: unknown })._tag);
    if (tag === "Unauthorized") return TokenRejected.make({});
    if (tag === "Forbidden") return NetworkRefused.make({ code: "forbidden", kind: "permission" });
    if (tag === "NotFound") return NetworkRefused.make({ code: "objectNotFound", kind: "other" });
    if (tag === "TooManyRequests") {
      return NetworkUnavailable.make({ code: "rate_limited", retryAfterMillis: null });
    }
    if (tag === "BadRequest" || tag === "UnprocessableEntity") {
      return NetworkRefused.make({ code: tag.toLowerCase(), kind: "other" });
    }
    if (tag === "ServiceUnavailable" || tag === "InternalServerError" || tag === "GatewayTimeout") {
      return NetworkUnavailable.make({ code: tag.toLowerCase(), retryAfterMillis: null });
    }
  }
  return NetworkUnavailable.make({ code: "network_error", retryAfterMillis: null });
};

const toWriteError = (error: unknown): ManagementWrites => {
  const noAnswer = noAnswerOf(error);
  if (noAnswer !== undefined && noAnswer.sent === "lost") {
    return OutcomeUnknown.make({});
  }
  return toReadError(error);
};

const snapSdk = {
  credentials: SnapchatCredentials.Credentials,
  retry: SnapchatRetry,
};

const runSdkRead = <A, E>(
  http: PlatformHttp["Service"],
  token: Redacted.Redacted<string>,
  effect: Effect.Effect<
    A,
    E,
    SnapchatCredentials.Credentials | SnapchatRetry | HttpClient.HttpClient
  >,
): Effect.Effect<A, ManagementReads> =>
  effect.pipe(
    withSdk(snapSdk, { accessToken: token }),
    Effect.provideService(PlatformHttp, http),
    Effect.mapError(toReadError),
  );

const runSdkWrite = <A, E>(
  http: PlatformHttp["Service"],
  token: Redacted.Redacted<string>,
  effect: Effect.Effect<
    A,
    E,
    SnapchatCredentials.Credentials | SnapchatRetry | HttpClient.HttpClient
  >,
): Effect.Effect<A, ManagementWrites> =>
  effect.pipe(
    withSdk(snapSdk, { accessToken: token }),
    Effect.provideService(PlatformHttp, http),
    Effect.mapError(toWriteError),
  );

const unwrapSnapItems = (
  res: unknown,
  listKey: string,
  itemKey: string,
): ReadonlyArray<Record<string, unknown>> =>
  asArray(asRecord(res)[listKey]).map((entry) => asRecord(entry[itemKey] ?? entry));

const toManagedCampaign = (row: Record<string, unknown>, fallbackId = ""): ManagedCampaign => ({
  id: strOf(row["id"], fallbackId),
  name: strOf(row["name"], "Snapchat Campaign"),
  status: fromSnapStatus(row["status"]),
  objective: strOf(row["objective"]) || null,
  buyingType: strOf(row["buy_model"]) || "AUCTION",
  dailyBudget:
    row["daily_budget_micro"] !== undefined && row["daily_budget_micro"] !== null
      ? minorFromMicros(row["daily_budget_micro"])
      : null,
  lifetimeBudget:
    row["lifetime_spend_cap_micro"] !== undefined && row["lifetime_spend_cap_micro"] !== null
      ? minorFromMicros(row["lifetime_spend_cap_micro"])
      : null,
  spendCap:
    row["lifetime_spend_cap_micro"] !== undefined && row["lifetime_spend_cap_micro"] !== null
      ? minorFromMicros(row["lifetime_spend_cap_micro"])
      : null,
  createdAt: parseIso(row["created_at"]),
  updatedAt: parseIso(row["updated_at"]),
});

const toManagedAdSet = (row: Record<string, unknown>, fallbackId = ""): ManagedAdSet => ({
  id: strOf(row["id"], fallbackId),
  campaignId: strOf(row["campaign_id"]),
  name: strOf(row["name"], "Snapchat Ad Squad"),
  status: fromSnapStatus(row["status"]),
  optimizationGoal: strOf(row["optimization_goal"]) || null,
  billingEvent: strOf(row["billing_event"]) || null,
  bidStrategy: strOf(row["bid_strategy"]) || null,
  bidAmount:
    row["bid_micro"] !== undefined && row["bid_micro"] !== null
      ? minorFromMicros(row["bid_micro"])
      : null,
  dailyBudget:
    row["daily_budget_micro"] !== undefined && row["daily_budget_micro"] !== null
      ? minorFromMicros(row["daily_budget_micro"])
      : null,
  lifetimeBudget:
    row["lifetime_budget_micro"] !== undefined && row["lifetime_budget_micro"] !== null
      ? minorFromMicros(row["lifetime_budget_micro"])
      : null,
  startsAt: parseIso(row["start_time"]),
  endsAt: parseIso(row["end_time"]),
  targeting: null,
});

const toManagedAd = (row: Record<string, unknown>, fallbackId = ""): ManagedAd => ({
  id: strOf(row["id"], fallbackId),
  campaignId: null,
  adSetId: strOf(row["ad_squad_id"]),
  creativeId: strOf(row["creative_id"]) || null,
  name: strOf(row["name"], "Snapchat Ad"),
  status: fromSnapStatus(row["status"]),
  effectiveStatus: strOf(row["review_status"] ?? row["status"]) || null,
  createdAt: parseIso(row["created_at"]),
});

/** Builds the Snapchat Ads `NetworkAdapter` over `@distilled.cloud/snapchat` and `PlatformHttp`. */
export const makeSnapchatAdsAdapter = (
  settings: SnapchatAdsSettings,
  http: PlatformHttp["Service"],
): NetworkAdapter => {
  const sendSamUsers = (
    method: "POST" | "DELETE",
    segmentId: string,
    token: Redacted.Redacted<string>,
    users: ReadonlyArray<HashedAudienceUser>,
  ): Effect.Effect<
    { readonly receivedCount: number; readonly sessionId: string | null },
    ManagementWrites
  > => {
    const emailRows = users
      .map((u) => (u.emailHash ? [u.emailHash] : null))
      .filter((r): r is Array<string> => r !== null);
    if (emailRows.length === 0) return Effect.succeed({ receivedCount: 0, sessionId: null });
    const encoded = json({
      users: [{ schema: ["EMAIL_SHA256"], data: emailRows }],
    });
    return http
      .send({
        url: new URL(`${SNAP_ADS_BASE}/segments/${encodeURIComponent(segmentId)}/users`),
        method,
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
        Effect.flatMap(
          (
            res,
          ): Effect.Effect<
            { readonly receivedCount: number; readonly sessionId: string | null },
            ManagementWrites
          > => {
            if (res.status === 401) return Effect.fail(TokenRejected.make({}));
            if (res.status === 429 || res.status >= 500) {
              return Effect.fail(
                NetworkUnavailable.make({ code: `http${res.status}`, retryAfterMillis: null }),
              );
            }
            if (res.status < 200 || res.status >= 300) {
              return Effect.fail(
                NetworkRefused.make({
                  kind: res.status === 403 ? "permission" : "other",
                  code: `http${res.status}`,
                }),
              );
            }
            return Effect.succeed({ receivedCount: emailRows.length, sessionId: null });
          },
        ),
      );
  };

  const signIn: NetworkSignIn = {
    authorizationUrl: ({ state, redirectUri }) => {
      const url = new URL(SNAP_OAUTH_AUTH);
      url.searchParams.set("client_id", settings.client.clientId);
      url.searchParams.set("redirect_uri", redirectUri);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("scope", snapAdsScopes.join(" "));
      url.searchParams.set("state", state);
      return url.toString();
    },

    exchange: ({ code, redirectUri }) =>
      Effect.gen(function* () {
        const body = new TextEncoder().encode(
          new URLSearchParams({
            grant_type: "authorization_code",
            code,
            redirect_uri: redirectUri,
            client_id: settings.client.clientId,
            client_secret: Redacted.value(settings.client.clientSecret),
          }).toString(),
        );
        const res = yield* http
          .send({
            url: new URL(SNAP_OAUTH_TOKEN),
            method: "POST",
            headers: {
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
        return { person: "snapchat-ads-user", token: Redacted.make(accessToken) };
      }),

    accounts: (token) =>
      runSdkRead(http, token, SnapchatAds.getOrganizations({ with_ad_accounts: "true" })).pipe(
        Effect.map((res) => {
          const orgs = unwrapSnapItems(res, "organizations", "organization");
          const accounts: Array<ListedAccount> = [];
          for (const org of orgs) {
            const adAccounts = asArray(org["ad_accounts"]).map((e) =>
              asRecord(e["adaccount"] ?? e),
            );
            for (const acc of adAccounts) {
              const id = strOf(acc["id"]);
              if (!id) continue;
              const rawStatus = strOf(acc["status"], "ACTIVE").toUpperCase();
              const status: AccountStatus = rawStatus === "ACTIVE" ? "active" : "disabled";
              const tz = Option.getOrNull(decodeTimeZone(strOf(acc["timezone"], "UTC")));
              accounts.push({
                networkAccountId: NetworkAccountId.make(`snapchat:${id}`),
                name: strOf(acc["name"], `Snapchat Ad Account ${id}`),
                currency: Option.getOrElse(
                  decodeCurrency(strOf(acc["currency"], "USD").toUpperCase()),
                  () => Currency.make("USD"),
                ),
                timeZone: tz,
                status,
              });
            }
          }
          return { accounts, complete: true };
        }),
      ),
  };

  const management: NetworkManagementAdapter = {
    listCampaigns: ({ token, networkAccountId, limit, cursor }) =>
      runSdkRead(
        http,
        token,
        SnapchatAds.fetchCampaignsUnderAdAccount({
          ad_account_id: rawAccountId(networkAccountId),
          limit: limit !== undefined ? String(Math.min(limit, 1000)) : undefined,
          cursor,
        }),
      ).pipe(
        Effect.map((res) => ({
          items: unwrapSnapItems(res, "campaigns", "campaign").map((row) => toManagedCampaign(row)),
          nextCursor: strOf(asRecord(asRecord(res)["paging"])["next_link"]) || null,
        })),
      ),

    getCampaign: ({ token, campaignId }) =>
      runSdkRead(http, token, SnapchatAds.getCampaign({ campaign_id: campaignId })).pipe(
        Effect.map((res) => {
          const first = unwrapSnapItems(res, "campaigns", "campaign")[0];
          return first ? toManagedCampaign(first, campaignId) : null;
        }),
        Effect.catchTag("NetworkRefused", (e) =>
          e.code === "objectNotFound" ? Effect.succeed(null) : Effect.fail(e),
        ),
      ),

    createCampaign: ({ token, networkAccountId, name, objective, budget }) => {
      const accountId = rawAccountId(networkAccountId);
      return runSdkWrite(
        http,
        token,
        SnapchatAds.createCampaign({
          ad_account_id: accountId,
          campaigns: [
            {
              ad_account_id: accountId,
              name,
              status: "PAUSED",
              objective: toSnapObjective(objective),
              ...(budget?.type === "daily"
                ? { daily_budget_micro: microsFromMinor(budget.amount) }
                : {}),
              ...(budget?.type === "lifetime"
                ? { lifetime_spend_cap_micro: microsFromMinor(budget.amount) }
                : {}),
            },
          ],
        }),
      ).pipe(
        Effect.map((res) => {
          const first = unwrapSnapItems(res, "campaigns", "campaign")[0] ?? {};
          return toManagedCampaign({ ...first, name, status: "PAUSED" }, strOf(first["id"]));
        }),
      );
    },

    updateCampaign: ({ token, networkAccountId, campaignId, name, budget }) => {
      const accountId = rawAccountId(networkAccountId);
      return runSdkWrite(
        http,
        token,
        SnapchatAds.updateCampaign({
          ad_account_id: accountId,
          campaigns: [
            {
              id: campaignId,
              ad_account_id: accountId,
              ...(name !== undefined ? { name } : {}),
              ...(budget?.type === "daily"
                ? { daily_budget_micro: microsFromMinor(budget.amount) }
                : {}),
              ...(budget?.type === "lifetime"
                ? { lifetime_spend_cap_micro: microsFromMinor(budget.amount) }
                : {}),
            },
          ],
        }),
      ).pipe(
        Effect.map((res) => {
          const first = unwrapSnapItems(res, "campaigns", "campaign")[0] ?? {};
          return toManagedCampaign(first, campaignId);
        }),
      );
    },

    setCampaignStatus: ({ token, networkAccountId, campaignId, status }) =>
      runSdkWrite(
        http,
        token,
        SnapchatAds.updateCampaign({
          ad_account_id: rawAccountId(networkAccountId),
          campaigns: [{ id: campaignId, status: toSnapStatus(status) }],
        }),
      ).pipe(
        Effect.map(() =>
          toManagedCampaign({ id: campaignId, status: toSnapStatus(status) }, campaignId),
        ),
      ),

    deleteCampaign: ({ token, campaignId }) =>
      runSdkWrite(http, token, SnapchatAds.deleteCampaign({ id: campaignId })).pipe(Effect.asVoid),

    listAdSets: ({ token, networkAccountId, campaignId, limit }) => {
      if (campaignId) {
        return runSdkRead(
          http,
          token,
          SnapchatAds.fetchAdSquadsUnderCampaign({
            campaign_id: campaignId,
            limit: limit !== undefined ? String(Math.min(limit, 1000)) : undefined,
          }),
        ).pipe(
          Effect.map((res) => ({
            items: unwrapSnapItems(res, "adsquads", "adsquad").map((row) => toManagedAdSet(row)),
            nextCursor: null,
          })),
        );
      }
      return runSdkRead(
        http,
        token,
        SnapchatAds.fetchAdSquadsUnderAdAccount({
          ad_account_id: rawAccountId(networkAccountId),
          limit: limit !== undefined ? String(Math.min(limit, 1000)) : undefined,
        }),
      ).pipe(
        Effect.map((res) => ({
          items: unwrapSnapItems(res, "adsquads", "adsquad").map((row) => toManagedAdSet(row)),
          nextCursor: null,
        })),
      );
    },

    getAdSet: ({ token, adSetId }) =>
      runSdkRead(http, token, SnapchatAds.getAdSquad({ ad_squad_id: adSetId })).pipe(
        Effect.map((res) => {
          const first = unwrapSnapItems(res, "adsquads", "adsquad")[0];
          return first ? toManagedAdSet(first, adSetId) : null;
        }),
        Effect.catchTag("NetworkRefused", (e) =>
          e.code === "objectNotFound" ? Effect.succeed(null) : Effect.fail(e),
        ),
      ),

    createAdSet: ({ token, campaignId, name, budget, bidAmount, startsAt, endsAt }) =>
      runSdkWrite(
        http,
        token,
        SnapchatAds.createAdSquad({
          campaign_id: campaignId,
          adsquads: [
            {
              campaign_id: campaignId,
              name,
              type: "SNAP_ADS",
              status: "PAUSED",
              billing_event: "IMPRESSION",
              optimization_goal: "SWIPES",
              ...(budget.type === "daily"
                ? { daily_budget_micro: microsFromMinor(budget.amount) }
                : { lifetime_budget_micro: microsFromMinor(budget.amount) }),
              ...(bidAmount !== undefined ? { bid_micro: microsFromMinor(bidAmount) } : {}),
              start_time: DateTime.formatIso(startsAt),
              end_time: DateTime.formatIso(endsAt),
            },
          ],
        }),
      ).pipe(
        Effect.map((res) => {
          const first = unwrapSnapItems(res, "adsquads", "adsquad")[0] ?? {};
          return toManagedAdSet(
            { ...first, campaign_id: campaignId, name, status: "PAUSED" },
            strOf(first["id"]),
          );
        }),
      ),

    updateAdSet: ({ token, adSetId, name, budget, bidAmount, endsAt }) =>
      Effect.gen(function* () {
        const current = yield* runSdkRead(
          http,
          token,
          SnapchatAds.getAdSquad({ ad_squad_id: adSetId }),
        );
        const existing = unwrapSnapItems(current, "adsquads", "adsquad")[0] ?? {};
        const campaignId = strOf(existing["campaign_id"]);
        const res = yield* runSdkWrite(
          http,
          token,
          SnapchatAds.updateAdSquad({
            campaign_id: campaignId,
            adsquads: [
              {
                id: adSetId,
                ...(name !== undefined ? { name } : {}),
                ...(budget?.type === "daily"
                  ? { daily_budget_micro: microsFromMinor(budget.amount) }
                  : {}),
                ...(budget?.type === "lifetime"
                  ? { lifetime_budget_micro: microsFromMinor(budget.amount) }
                  : {}),
                ...(bidAmount !== undefined ? { bid_micro: microsFromMinor(bidAmount) } : {}),
                ...(endsAt !== undefined ? { end_time: DateTime.formatIso(endsAt) } : {}),
              },
            ],
          }),
        );
        const first = unwrapSnapItems(res, "adsquads", "adsquad")[0] ?? {};
        return toManagedAdSet(first, adSetId);
      }),

    setAdSetStatus: ({ token, adSetId, status }) =>
      Effect.gen(function* () {
        const current = yield* runSdkRead(
          http,
          token,
          SnapchatAds.getAdSquad({ ad_squad_id: adSetId }),
        );
        const existing = unwrapSnapItems(current, "adsquads", "adsquad")[0] ?? {};
        const campaignId = strOf(existing["campaign_id"]);
        yield* runSdkWrite(
          http,
          token,
          SnapchatAds.updateAdSquad({
            campaign_id: campaignId,
            adsquads: [{ id: adSetId, status: toSnapStatus(status) }],
          }),
        );
        return toManagedAdSet(
          { id: adSetId, campaign_id: campaignId, status: toSnapStatus(status) },
          adSetId,
        );
      }),

    deleteAdSet: ({ token, adSetId }) =>
      runSdkWrite(http, token, SnapchatAds.deleteAdSquad({ id: adSetId })).pipe(Effect.asVoid),

    listAds: ({ token, networkAccountId, adSetId, limit, cursor }) => {
      if (adSetId) {
        return runSdkRead(
          http,
          token,
          SnapchatAds.getAdsUnderAdSquad({
            ad_squad_id: adSetId,
            limit: limit !== undefined ? String(Math.min(limit, 1000)) : undefined,
          }),
        ).pipe(
          Effect.map((res) => ({
            items: unwrapSnapItems(res, "ads", "ad").map((row) => toManagedAd(row)),
            nextCursor: null,
          })),
        );
      }
      return runSdkRead(
        http,
        token,
        SnapchatAds.getAdsUnderAdAccount({
          ad_account_id: rawAccountId(networkAccountId),
          limit: limit !== undefined ? String(Math.min(limit, 1000)) : undefined,
          cursor,
        }),
      ).pipe(
        Effect.map((res) => ({
          items: unwrapSnapItems(res, "ads", "ad").map((row) => toManagedAd(row)),
          nextCursor: strOf(asRecord(asRecord(res)["paging"])["next_link"]) || null,
        })),
      );
    },

    getAd: ({ token, adId }) =>
      runSdkRead(http, token, SnapchatAds.getAd({ ad_id: adId })).pipe(
        Effect.map((res) => {
          const first = unwrapSnapItems(res, "ads", "ad")[0];
          return first ? toManagedAd(first, adId) : null;
        }),
        Effect.catchTag("NetworkRefused", (e) =>
          e.code === "objectNotFound" ? Effect.succeed(null) : Effect.fail(e),
        ),
      ),

    createAd: ({ token, adSetId, name, creative }) =>
      runSdkWrite(
        http,
        token,
        SnapchatAds.createAd({
          ad_squad_id: adSetId,
          ads: [
            {
              ad_squad_id: adSetId,
              name,
              type: "SNAP_AD",
              status: "PAUSED",
              ...(creative.creativeId ? { creative_id: creative.creativeId } : {}),
            },
          ],
        }),
      ).pipe(
        Effect.map((res) => {
          const first = unwrapSnapItems(res, "ads", "ad")[0] ?? {};
          return toManagedAd(
            { ...first, ad_squad_id: adSetId, name, status: "PAUSED" },
            strOf(first["id"]),
          );
        }),
      ),

    setAdStatus: ({ token, adId, status }) =>
      Effect.gen(function* () {
        const current = yield* runSdkRead(http, token, SnapchatAds.getAd({ ad_id: adId }));
        const existing = unwrapSnapItems(current, "ads", "ad")[0] ?? {};
        const adSquadId = strOf(existing["ad_squad_id"]);
        yield* runSdkWrite(
          http,
          token,
          SnapchatAds.updateAd({
            ad_squad_id: adSquadId,
            ads: [{ id: adId, status: toSnapStatus(status) }],
          }),
        );
        return toManagedAd(
          { id: adId, ad_squad_id: adSquadId, status: toSnapStatus(status) },
          adId,
        );
      }),

    deleteAd: ({ token, adId }) =>
      runSdkWrite(http, token, SnapchatAds.deleteAd({ ad_id: adId })).pipe(Effect.asVoid),

    listCreatives: ({ token, networkAccountId }) =>
      runSdkRead(
        http,
        token,
        SnapchatAds.fetchCreatives({ ad_account_id: rawAccountId(networkAccountId) }),
      ).pipe(
        Effect.map((res) => ({
          items: unwrapSnapItems(res, "creatives", "creative").map((row): ManagedCreative => ({
            id: strOf(row["id"]),
            name: strOf(row["name"], "Snapchat Creative"),
            title: strOf(row["headline"]) || null,
            body: strOf(row["brand_name"]) || null,
            callToAction: strOf(row["call_to_action"]) || null,
            destinationUrl: strOf(asRecord(row["web_view_properties"])["url"]) || null,
            imageHash: null,
            imageUrl: null,
            videoId: strOf(row["top_snap_media_id"]) || null,
            thumbnailUrl: null,
            status: strOf(row["review_status"]) || null,
          })),
          nextCursor: null,
        })),
      ),

    queryInsights: ({ token, networkAccountId, level, objectId, since, until }) => {
      const startTime = `${since}T00:00:00Z`;
      const endTime = `${until}T23:59:59Z`;
      const fields = "impressions,swipes,spend,conversion_purchases";
      const mapStats = (res: unknown): ReadonlyArray<AdInsightRow> => {
        const statsList = unwrapSnapItems(res, "timeseries_stats", "timeseries_stat");
        const rows: Array<AdInsightRow> = [];
        for (const stat of statsList) {
          const id = strOf(stat["id"]) || objectId || null;
          for (const series of asArray(stat["timeseries"])) {
            const m = asRecord(series["stats"]);
            const spend = minorFromMicros(m["spend"]);
            const impressions = Math.round(numOf(m["impressions"]));
            const clicks = Math.round(numOf(m["swipes"]));
            const results = Math.round(numOf(m["conversion_purchases"]));
            rows.push({
              objectId: id,
              objectName: null,
              day: strOf(series["start_time"]).slice(0, 10) || null,
              spend,
              impressions,
              reach: null,
              clicks,
              results,
              ctr: impressions > 0 ? clicks / impressions : null,
              cpc: clicks > 0 ? Math.round(spend / clicks) : null,
              cpm: impressions > 0 ? Math.round((spend * 1000) / impressions) : null,
              breakdowns: {},
            });
          }
        }
        return rows;
      };
      if (level === "campaign" && objectId) {
        return runSdkRead(
          http,
          token,
          SnapchatAds.getCampaignStats({
            campaign_id: objectId,
            granularity: "DAY",
            fields,
            start_time: startTime,
            end_time: endTime,
          }),
        ).pipe(Effect.map(mapStats));
      }
      if (level === "ad" && objectId) {
        return runSdkRead(
          http,
          token,
          SnapchatAds.getAdStats({
            ad_id: objectId,
            granularity: "DAY",
            fields,
            start_time: startTime,
            end_time: endTime,
          }),
        ).pipe(Effect.map(mapStats));
      }
      return runSdkRead(
        http,
        token,
        SnapchatAds.getAdAccountStats({
          ad_account_id: rawAccountId(networkAccountId),
          granularity: "DAY",
          fields,
          start_time: startTime,
          end_time: endTime,
        }),
      ).pipe(Effect.map(mapStats));
    },

    searchTargeting: ({ token, q }) =>
      runSdkRead(
        http,
        token,
        SnapchatAds.getSnapLifestyleCategoryTargetingOptions({ country_code: "us" }),
      ).pipe(
        Effect.map((res) => {
          const needle = q.trim().toLowerCase();
          return unwrapSnapItems(res, "targeting_dimensions", "scls")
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

    browseTargeting: ({ token }) =>
      runSdkRead(
        http,
        token,
        SnapchatAds.getSnapLifestyleCategoryTargetingOptions({ country_code: "us" }),
      ).pipe(
        Effect.map((res) =>
          unwrapSnapItems(res, "targeting_dimensions", "scls")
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

    estimateReach: ({ token, networkAccountId, targeting }) =>
      runSdkRead(
        http,
        token,
        SnapchatAds.audienceSizeByTargetingSpec({
          id: rawAccountId(networkAccountId),
          geos: targeting.countries.map((c) => ({ country_code: c.toLowerCase() })),
        }),
      ).pipe(
        Effect.map((res): ManagedReachEstimate => {
          const data = asRecord(asRecord(res)["audience_size"]);
          return {
            estimateReady: true,
            usersLowerBound: numOf(data["audience_size_minimum"]) || null,
            usersUpperBound: numOf(data["audience_size_maximum"]) || null,
          };
        }),
      ),

    estimateBidPricing: ({ token, networkAccountId }) =>
      runSdkRead(
        http,
        token,
        SnapchatAds.bidEstimateByTargetingSpec({
          id: rawAccountId(networkAccountId),
          optimization_goal: "SWIPES",
        }),
      ).pipe(
        Effect.map((res): ManagedBidPricing => {
          const data = asRecord(asRecord(res)["bid_estimate"]);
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
          };
        }),
      ),

    listAudiences: ({ token, networkAccountId }) =>
      runSdkRead(
        http,
        token,
        SnapchatAds.getAudienceSegments({ ad_account_id: rawAccountId(networkAccountId) }),
      ).pipe(
        Effect.map((res) => ({
          items: unwrapSnapItems(res, "segments", "segment").map((row): ManagedAudience => ({
            id: strOf(row["id"]),
            name: strOf(row["name"], "Snapchat Segment"),
            description: strOf(row["description"]) || null,
            subtype: "custom",
            approximateCountLowerBound: numOf(row["approximate_number_users"]) || null,
            approximateCountUpperBound: null,
            customerFileSource: null,
            status: strOf(row["status"]) || null,
            createdAt: parseIso(row["created_at"]),
            updatedAt: parseIso(row["updated_at"]),
          })),
          nextCursor: null,
        })),
      ),

    getAudience: ({ token, audienceId }) =>
      runSdkRead(http, token, SnapchatAds.getAudienceSegment({ segment_id: audienceId })).pipe(
        Effect.map((res) => {
          const row = unwrapSnapItems(res, "segments", "segment")[0];
          if (!row) return null;
          return {
            id: strOf(row["id"], audienceId),
            name: strOf(row["name"], "Snapchat Segment"),
            description: strOf(row["description"]) || null,
            subtype: "custom",
            approximateCountLowerBound: numOf(row["approximate_number_users"]) || null,
            approximateCountUpperBound: null,
            customerFileSource: null,
            status: strOf(row["status"]) || null,
            createdAt: parseIso(row["created_at"]),
            updatedAt: parseIso(row["updated_at"]),
          } satisfies ManagedAudience;
        }),
        Effect.catchTag("NetworkRefused", (e) =>
          e.code === "objectNotFound" ? Effect.succeed(null) : Effect.fail(e),
        ),
      ),

    createAudience: ({ token, networkAccountId, name, description, customerFileSource }) => {
      const accountId = rawAccountId(networkAccountId);
      return runSdkWrite(
        http,
        token,
        SnapchatAds.createAudienceSegment({
          ad_account_id: accountId,
          segments: [
            {
              ad_account_id: accountId,
              name,
              description: description ?? name,
              source_type: "FIRST_PARTY",
              retention_in_days: 180,
            },
          ],
        }),
      ).pipe(
        Effect.map((res): ManagedAudience => {
          const row = unwrapSnapItems(res, "segments", "segment")[0] ?? {};
          return {
            id: strOf(row["id"]),
            name,
            description: description ?? null,
            subtype: "custom",
            approximateCountLowerBound: null,
            approximateCountUpperBound: null,
            customerFileSource: customerFileSource ?? null,
            status: strOf(row["status"], "READY"),
            createdAt: parseIso(row["created_at"]),
            updatedAt: null,
          };
        }),
      );
    },

    updateAudience: ({ token, networkAccountId, audienceId, name, description }) =>
      runSdkWrite(
        http,
        token,
        SnapchatAds.updateAudienceSegment({
          ad_account_id: rawAccountId(networkAccountId),
          segments: [
            {
              id: audienceId,
              ...(name !== undefined ? { name } : {}),
              ...(description !== undefined ? { description } : {}),
            },
          ],
        }),
      ).pipe(
        Effect.map((res): ManagedAudience => {
          const row = unwrapSnapItems(res, "segments", "segment")[0] ?? {};
          return {
            id: strOf(row["id"], audienceId),
            name: strOf(row["name"], name ?? "Snapchat Segment"),
            description: strOf(row["description"], description ?? "") || null,
            subtype: "custom",
            approximateCountLowerBound: null,
            approximateCountUpperBound: null,
            customerFileSource: null,
            status: strOf(row["status"]) || null,
            createdAt: null,
            updatedAt: null,
          };
        }),
      ),

    deleteAudience: ({ token, audienceId }) =>
      runSdkWrite(http, token, SnapchatAds.deleteAudienceSegment({ segment_id: audienceId })).pipe(
        Effect.asVoid,
      ),

    addAudienceUsers: ({ token, audienceId, users }) =>
      sendSamUsers("POST", audienceId, token, users),

    removeAudienceUsers: ({ token, audienceId, users }) =>
      sendSamUsers("DELETE", audienceId, token, users),

    listTrackingTags: ({ token, networkAccountId }) =>
      runSdkRead(
        http,
        token,
        SnapchatAds.getPixelAssociatedWithAdAccount({
          ad_account_id: rawAccountId(networkAccountId),
        }),
      ).pipe(
        Effect.map((res) =>
          unwrapSnapItems(res, "pixels", "pixel").map((row): ManagedTrackingTag => ({
            id: strOf(row["id"]),
            name: strOf(row["name"], "Snap Pixel"),
            platform: "snapchat",
            status: strOf(row["status"]) || null,
            snippet: strOf(row["pixel_javascript"]) || null,
            automaticMatchingEnabled: null,
            lastFiredAt: null,
            createdAt: parseIso(row["created_at"]),
          })),
        ),
      ),

    sendConversionEvents: ({ token, tagId, testEventCode, events }) => {
      const data = events.map((ev: HashedConversionEvent) => ({
        event_name: ev.eventName.toUpperCase(),
        action_source: "WEB",
        event_time: Math.floor(DateTime.toEpochMillis(ev.eventTime) / 1000),
        event_id: ev.eventId,
        ...(ev.eventSourceUrl ? { event_source_url: ev.eventSourceUrl } : {}),
        user_data: {
          ...(ev.userData.emailHash ? { em: [ev.userData.emailHash] } : {}),
          ...(ev.userData.phoneHash ? { ph: [ev.userData.phoneHash] } : {}),
          ...(ev.userData.clientIpAddress
            ? { client_ip_address: ev.userData.clientIpAddress }
            : {}),
          ...(ev.userData.clientUserAgent
            ? { client_user_agent: ev.userData.clientUserAgent }
            : {}),
          ...(ev.userData.clickId ? { sc_click_id: ev.userData.clickId } : {}),
        },
        custom_data: {
          ...(ev.currency ? { currency: ev.currency } : {}),
          ...(ev.value !== null ? { value: ev.value } : {}),
        },
      }));
      if (testEventCode) {
        return runSdkWrite(
          http,
          token,
          SnapchatConversions.sendValidationEvent({ asset_id: tagId, data }),
        ).pipe(Effect.map(() => ({ receivedCount: events.length })));
      }
      return runSdkWrite(
        http,
        token,
        SnapchatConversions.sendEvent({ asset_id: tagId, data }),
      ).pipe(Effect.map(() => ({ receivedCount: events.length })));
    },
  };

  const adapter: NetworkAdapter = {
    network: "snapchat",
    signIn,
    describe: ({ networkAccountId, token }) =>
      runSdkRead(
        http,
        token,
        SnapchatAds.getAdAccount({ ad_account_id: rawAccountId(networkAccountId) }),
      ).pipe(
        Effect.map((res) => {
          const acc = unwrapSnapItems(res, "adaccounts", "adaccount")[0] ?? {};
          const rawStatus = strOf(acc["status"], "ACTIVE").toUpperCase();
          return {
            currency: Option.getOrElse(
              decodeCurrency(strOf(acc["currency"], "USD").toUpperCase()),
              () => Currency.make("USD"),
            ),
            status: (rawStatus === "ACTIVE" ? "active" : "disabled") as AccountStatus,
            spendCap: null,
            amountSpent: null,
          };
        }),
      ),

    create: (reach) =>
      Effect.gen(function* () {
        const boostLabel = `Peal Snap Boost ${reach.boostId}`;
        if (reach.object === "campaign") {
          const c = yield* management.createCampaign!({
            networkAccountId: reach.networkAccountId,
            token: reach.token,
            name: boostLabel,
            objective: "awareness",
          });
          return { objectId: c.id };
        }
        if (reach.object === "adSet") {
          const now = yield* DateTime.now;
          const s = yield* management.createAdSet!({
            networkAccountId: reach.networkAccountId,
            token: reach.token,
            campaignId: reach.parentId ?? "",
            name: `${boostLabel} — Ad Squad`,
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
          name: `${boostLabel} — Snap Ad`,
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

/** Snapchat Ads, where its OAuth 2.0 client credentials are set, for `RealNetworks`. */
export const snapchatNetworks: Effect.Effect<{ snapchat?: NetworkAdapter }, never, PlatformHttp> =
  Effect.gen(function* () {
    const settings = yield* snapchatAdsSettings;
    const entries: { snapchat?: NetworkAdapter } = {};
    if (settings !== null) {
      const http = yield* PlatformHttp;
      entries.snapchat = makeSnapchatAdsAdapter(settings, http);
    }
    return entries;
  });
