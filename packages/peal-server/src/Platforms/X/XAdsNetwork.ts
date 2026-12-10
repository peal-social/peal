import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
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
  ManagedCampaign,
  ManagedReachEstimate,
  ManagedReport,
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

const X_ADS_BASE = "https://ads-api.x.com/12";
const X_OAUTH_AUTH = "https://x.com/i/oauth2/authorize";
const X_OAUTH_TOKEN = "https://api.x.com/2/oauth2/token";

export interface XAdsSettings {
  readonly client: OAuthClient;
}

const xAdsScopes = ["tweet.read", "users.read", "offline.access"];

export const xAdsSettings: Effect.Effect<XAdsSettings | null> = Effect.gen(function* () {
  const dedicated = yield* oauthClientOf("X_ADS");
  const client = dedicated ?? (yield* oauthClientOf("X"));
  return client === null ? null : { client };
}).pipe(Effect.orElseSucceed(() => null));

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

// X Ads API v12 uses micro-currency (1 USD = 1_000_000; 1 minor cent = 10_000).
const microsFromMinor = (minor: number): number => Math.round(minor * 10_000);
const minorFromMicros = (micros: unknown): number => Math.round(numOf(micros, 0) / 10_000);

const parseIso = (value: unknown): DateTime.Utc | null => {
  const s = strOf(value);
  return s ? Option.getOrNull(DateTime.make(s)) : null;
};

const toXStatus = (status: AdWritableStatus): "ACTIVE" | "PAUSED" =>
  status === "active" ? "ACTIVE" : "PAUSED";

const fromXStatus = (status: unknown): AdEntityStatus => {
  const upper = strOf(status, "PAUSED").toUpperCase();
  if (upper === "ACTIVE") return "active";
  if (upper === "DELETED") return "deleted";
  return "paused";
};

const toXObjective = (objective: AdObjective | undefined): string => {
  switch (objective) {
    case "awareness":
      return "REACH";
    case "sales":
      return "WEBSITE_CONVERSIONS";
    case "appPromotion":
      return "APP_INSTALLS";
    case "engagement":
      return "ENGAGEMENTS";
    default:
      return "WEBSITE_CLICKS";
  }
};

const toManagedCampaign = (row: Record<string, unknown>, fallbackId = ""): ManagedCampaign => ({
  id: strOf(row["id"], fallbackId),
  name: strOf(row["name"], "X Campaign"),
  status: fromXStatus(row["entity_status"]),
  objective: null,
  buyingType: "AUCTION",
  dailyBudget:
    row["daily_budget_amount_local_micro"] !== undefined &&
    row["daily_budget_amount_local_micro"] !== null
      ? minorFromMicros(row["daily_budget_amount_local_micro"])
      : null,
  lifetimeBudget:
    row["total_budget_amount_local_micro"] !== undefined &&
    row["total_budget_amount_local_micro"] !== null
      ? minorFromMicros(row["total_budget_amount_local_micro"])
      : null,
  spendCap: null,
  createdAt: parseIso(row["created_at"]),
  updatedAt: parseIso(row["updated_at"]),
});

const toManagedAdSet = (row: Record<string, unknown>, fallbackId = ""): ManagedAdSet => ({
  id: strOf(row["id"], fallbackId),
  campaignId: strOf(row["campaign_id"]),
  name: strOf(row["name"], "X Line Item"),
  status: fromXStatus(row["entity_status"]),
  optimizationGoal: strOf(row["objective"]) || null,
  billingEvent: strOf(row["charge_by"]) || null,
  bidStrategy: strOf(row["bid_strategy"]) || null,
  bidAmount:
    row["bid_amount_local_micro"] !== undefined && row["bid_amount_local_micro"] !== null
      ? minorFromMicros(row["bid_amount_local_micro"])
      : null,
  dailyBudget: null,
  lifetimeBudget:
    row["total_budget_amount_local_micro"] !== undefined &&
    row["total_budget_amount_local_micro"] !== null
      ? minorFromMicros(row["total_budget_amount_local_micro"])
      : null,
  startsAt: parseIso(row["start_time"]),
  endsAt: parseIso(row["end_time"]),
  targeting: null,
});

const toManagedAd = (row: Record<string, unknown>, fallbackId = ""): ManagedAd => ({
  id: strOf(row["id"], fallbackId),
  campaignId: null,
  adSetId: strOf(row["line_item_id"]),
  creativeId: strOf(row["tweet_id"]) || null,
  name: strOf(row["tweet_id"], "Promoted Post"),
  status: fromXStatus(row["entity_status"]),
  effectiveStatus: strOf(row["approval_status"] ?? row["entity_status"]) || null,
  createdAt: parseIso(row["created_at"]),
});

/** Builds the X Ads API v12 `NetworkAdapter` over `PlatformHttp`. */
export const makeXAdsAdapter = (
  settings: XAdsSettings,
  http: PlatformHttp["Service"],
): NetworkAdapter => {
  const sendX = <E>(
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    token: Redacted.Redacted<string>,
    onLost: () => E,
    body?: Record<string, unknown>,
  ): Effect.Effect<Record<string, unknown>, ManagementReads | E> =>
    Effect.gen(function* () {
      const encoded = body !== undefined ? json(body) : null;
      const headers: Record<string, string> = {
        accept: "application/json",
        authorization: `Bearer ${Redacted.value(token)}`,
        ...(encoded !== null ? encoded.headers : {}),
      };
      const res = yield* http
        .send({
          url: new URL(`${X_ADS_BASE}${path}`),
          method,
          headers,
          body: encoded !== null ? encoded.body : null,
        })
        .pipe(
          Effect.mapError((noAnswer) =>
            noAnswer.sent === "lost"
              ? onLost()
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
      if (res.status === 404) {
        return yield* NetworkRefused.make({ kind: "other", code: "objectNotFound" });
      }
      if (res.status < 200 || res.status >= 300) {
        return yield* NetworkRefused.make({
          kind: res.status === 403 ? "permission" : "other",
          code: `http${res.status}`,
        });
      }
      if (res.body.length === 0) return {};
      return asRecord(
        yield* Effect.try({
          try: () => JSON.parse(new TextDecoder().decode(res.body)) as unknown,
          catch: () => NetworkUnavailable.make({ code: "bad_json", retryAfterMillis: null }),
        }),
      );
    });

  const callRead = (path: string, token: Redacted.Redacted<string>) =>
    sendX("GET", path, token, () =>
      NetworkUnavailable.make({ code: "lost", retryAfterMillis: null }),
    );

  const callWrite = (
    method: "POST" | "PUT" | "DELETE",
    path: string,
    token: Redacted.Redacted<string>,
    body?: Record<string, unknown>,
  ): Effect.Effect<Record<string, unknown>, ManagementWrites> =>
    sendX(method, path, token, () => OutcomeUnknown.make({}), body);

  const signIn: NetworkSignIn = {
    authorizationUrl: ({ state, codeChallenge, redirectUri }) => {
      const url = new URL(X_OAUTH_AUTH);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("client_id", settings.client.clientId);
      url.searchParams.set("redirect_uri", redirectUri);
      url.searchParams.set("scope", xAdsScopes.join(" "));
      url.searchParams.set("state", state);
      url.searchParams.set("code_challenge", codeChallenge);
      url.searchParams.set("code_challenge_method", "S256");
      return url.toString();
    },

    exchange: ({ code, codeVerifier, redirectUri }) =>
      Effect.gen(function* () {
        const creds = Buffer.from(
          `${settings.client.clientId}:${Redacted.value(settings.client.clientSecret)}`,
        ).toString("base64");
        const body = new TextEncoder().encode(
          new URLSearchParams({
            grant_type: "authorization_code",
            code,
            redirect_uri: redirectUri,
            code_verifier: Redacted.value(codeVerifier),
          }).toString(),
        );
        const res = yield* http
          .send({
            url: new URL(X_OAUTH_TOKEN),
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
        return { person: "x-ads-user", token: Redacted.make(accessToken) };
      }),

    accounts: (token) =>
      callRead("/accounts?count=200", token).pipe(
        Effect.map((res) => {
          const accounts: Array<ListedAccount> = asArray(res["data"]).map((acc) => {
            const id = strOf(acc["id"]);
            const approval = strOf(acc["approval_status"], "ACCEPTED").toUpperCase();
            const status: AccountStatus =
              approval === "ACCEPTED"
                ? "active"
                : approval === "UNDER_REVIEW"
                  ? "pendingReview"
                  : "disabled";
            const tz = Option.getOrNull(decodeTimeZone(strOf(acc["timezone"], "UTC")));
            return {
              networkAccountId: NetworkAccountId.make(`x:${id}`),
              name: strOf(acc["name"], `X Ads Account ${id}`),
              currency: Option.getOrElse(
                decodeCurrency(strOf(acc["currency"], "USD").toUpperCase()),
                () => Currency.make("USD"),
              ),
              timeZone: tz,
              status,
            };
          });
          return { accounts, complete: !res["next_cursor"] };
        }),
      ),
  };

  const management: NetworkManagementAdapter = {
    listCampaigns: ({ token, networkAccountId, limit, cursor }) => {
      const id = encodeURIComponent(rawAccountId(networkAccountId));
      const params = new URLSearchParams({ count: String(Math.min(limit ?? 100, 1000)) });
      if (cursor) params.set("cursor", cursor);
      return callRead(`/accounts/${id}/campaigns?${params.toString()}`, token).pipe(
        Effect.map((res) => ({
          items: asArray(res["data"]).map((row) => toManagedCampaign(row)),
          nextCursor: strOf(res["next_cursor"]) || null,
        })),
      );
    },

    getCampaign: ({ token, networkAccountId, campaignId }) =>
      callRead(
        `/accounts/${encodeURIComponent(rawAccountId(networkAccountId))}/campaigns/${encodeURIComponent(campaignId)}`,
        token,
      ).pipe(
        Effect.map((res) => toManagedCampaign(asRecord(res["data"]), campaignId)),
        Effect.catchTag("NetworkRefused", (e) =>
          e.code === "objectNotFound" ? Effect.succeed(null) : Effect.fail(e),
        ),
      ),

    createCampaign: ({ token, networkAccountId, name, budget }) =>
      callWrite(
        "POST",
        `/accounts/${encodeURIComponent(rawAccountId(networkAccountId))}/campaigns`,
        token,
        {
          name,
          entity_status: "PAUSED",
          ...(budget?.type === "daily"
            ? { daily_budget_amount_local_micro: microsFromMinor(budget.amount) }
            : {}),
          ...(budget?.type === "lifetime"
            ? { total_budget_amount_local_micro: microsFromMinor(budget.amount) }
            : {}),
        },
      ).pipe(
        Effect.map((res) => {
          const data = asRecord(res["data"]);
          return toManagedCampaign({ ...data, name, entity_status: "PAUSED" }, strOf(data["id"]));
        }),
      ),

    updateCampaign: ({ token, networkAccountId, campaignId, name, budget }) =>
      callWrite(
        "PUT",
        `/accounts/${encodeURIComponent(rawAccountId(networkAccountId))}/campaigns/${encodeURIComponent(campaignId)}`,
        token,
        {
          ...(name !== undefined ? { name } : {}),
          ...(budget?.type === "daily"
            ? { daily_budget_amount_local_micro: microsFromMinor(budget.amount) }
            : {}),
          ...(budget?.type === "lifetime"
            ? { total_budget_amount_local_micro: microsFromMinor(budget.amount) }
            : {}),
        },
      ).pipe(Effect.map((res) => toManagedCampaign(asRecord(res["data"]), campaignId))),

    setCampaignStatus: ({ token, networkAccountId, campaignId, status }) =>
      callWrite(
        "PUT",
        `/accounts/${encodeURIComponent(rawAccountId(networkAccountId))}/campaigns/${encodeURIComponent(campaignId)}`,
        token,
        { entity_status: toXStatus(status) },
      ).pipe(
        Effect.map(() =>
          toManagedCampaign({ id: campaignId, entity_status: toXStatus(status) }, campaignId),
        ),
      ),

    deleteCampaign: ({ token, networkAccountId, campaignId }) =>
      callWrite(
        "DELETE",
        `/accounts/${encodeURIComponent(rawAccountId(networkAccountId))}/campaigns/${encodeURIComponent(campaignId)}`,
        token,
      ).pipe(Effect.asVoid),

    listAdSets: ({ token, networkAccountId, campaignId, limit, cursor }) => {
      const id = encodeURIComponent(rawAccountId(networkAccountId));
      const params = new URLSearchParams({ count: String(Math.min(limit ?? 100, 1000)) });
      if (campaignId) params.set("campaign_ids", campaignId);
      if (cursor) params.set("cursor", cursor);
      return callRead(`/accounts/${id}/line_items?${params.toString()}`, token).pipe(
        Effect.map((res) => ({
          items: asArray(res["data"]).map((row) => toManagedAdSet(row)),
          nextCursor: strOf(res["next_cursor"]) || null,
        })),
      );
    },

    getAdSet: ({ token, networkAccountId, adSetId }) =>
      callRead(
        `/accounts/${encodeURIComponent(rawAccountId(networkAccountId))}/line_items/${encodeURIComponent(adSetId)}`,
        token,
      ).pipe(
        Effect.map((res) => toManagedAdSet(asRecord(res["data"]), adSetId)),
        Effect.catchTag("NetworkRefused", (e) =>
          e.code === "objectNotFound" ? Effect.succeed(null) : Effect.fail(e),
        ),
      ),

    createAdSet: ({
      token,
      networkAccountId,
      campaignId,
      name,
      objective,
      budget,
      bidAmount,
      startsAt,
      endsAt,
    }) =>
      callWrite(
        "POST",
        `/accounts/${encodeURIComponent(rawAccountId(networkAccountId))}/line_items`,
        token,
        {
          campaign_id: campaignId,
          name,
          product_type: "PROMOTED_TWEETS",
          placements: ["ALL_ON_TWITTER"],
          objective: toXObjective(objective),
          entity_status: "PAUSED",
          total_budget_amount_local_micro: microsFromMinor(budget.amount),
          ...(bidAmount !== undefined
            ? { bid_amount_local_micro: microsFromMinor(bidAmount) }
            : {}),
          start_time: DateTime.formatIso(startsAt),
          end_time: DateTime.formatIso(endsAt),
        },
      ).pipe(
        Effect.map((res) => {
          const data = asRecord(res["data"]);
          return toManagedAdSet(
            { ...data, campaign_id: campaignId, name, entity_status: "PAUSED" },
            strOf(data["id"]),
          );
        }),
      ),

    updateAdSet: ({ token, networkAccountId, adSetId, name, budget, bidAmount, endsAt }) =>
      callWrite(
        "PUT",
        `/accounts/${encodeURIComponent(rawAccountId(networkAccountId))}/line_items/${encodeURIComponent(adSetId)}`,
        token,
        {
          ...(name !== undefined ? { name } : {}),
          ...(budget !== undefined
            ? { total_budget_amount_local_micro: microsFromMinor(budget.amount) }
            : {}),
          ...(bidAmount !== undefined
            ? { bid_amount_local_micro: microsFromMinor(bidAmount) }
            : {}),
          ...(endsAt !== undefined ? { end_time: DateTime.formatIso(endsAt) } : {}),
        },
      ).pipe(Effect.map((res) => toManagedAdSet(asRecord(res["data"]), adSetId))),

    setAdSetStatus: ({ token, networkAccountId, adSetId, status }) =>
      callWrite(
        "PUT",
        `/accounts/${encodeURIComponent(rawAccountId(networkAccountId))}/line_items/${encodeURIComponent(adSetId)}`,
        token,
        { entity_status: toXStatus(status) },
      ).pipe(
        Effect.map(() =>
          toManagedAdSet({ id: adSetId, entity_status: toXStatus(status) }, adSetId),
        ),
      ),

    deleteAdSet: ({ token, networkAccountId, adSetId }) =>
      callWrite(
        "DELETE",
        `/accounts/${encodeURIComponent(rawAccountId(networkAccountId))}/line_items/${encodeURIComponent(adSetId)}`,
        token,
      ).pipe(Effect.asVoid),

    listAds: ({ token, networkAccountId, adSetId, limit, cursor }) => {
      const id = encodeURIComponent(rawAccountId(networkAccountId));
      const params = new URLSearchParams({ count: String(Math.min(limit ?? 100, 1000)) });
      if (adSetId) params.set("line_item_ids", adSetId);
      if (cursor) params.set("cursor", cursor);
      return callRead(`/accounts/${id}/promoted_tweets?${params.toString()}`, token).pipe(
        Effect.map((res) => ({
          items: asArray(res["data"]).map((row) => toManagedAd(row)),
          nextCursor: strOf(res["next_cursor"]) || null,
        })),
      );
    },

    getAd: ({ token, networkAccountId, adId }) =>
      callRead(
        `/accounts/${encodeURIComponent(rawAccountId(networkAccountId))}/promoted_tweets?promoted_tweet_ids=${encodeURIComponent(adId)}`,
        token,
      ).pipe(
        Effect.map((res) => {
          const first = asArray(res["data"])[0];
          return first ? toManagedAd(first, adId) : null;
        }),
      ),

    createAd: ({ token, networkAccountId, adSetId, creative }) =>
      callWrite(
        "POST",
        `/accounts/${encodeURIComponent(rawAccountId(networkAccountId))}/promoted_tweets`,
        token,
        {
          line_item_id: adSetId,
          tweet_ids: creative.creativeId ? [creative.creativeId] : [],
        },
      ).pipe(
        Effect.map((res) => {
          const first = asArray(res["data"])[0] ?? asRecord(res["data"]);
          return toManagedAd(
            { ...first, line_item_id: adSetId, entity_status: "PAUSED" },
            strOf(first["id"]),
          );
        }),
      ),

    setAdStatus: ({ token, networkAccountId, adId, status }) =>
      callWrite(
        "PUT",
        `/accounts/${encodeURIComponent(rawAccountId(networkAccountId))}/promoted_tweets/${encodeURIComponent(adId)}`,
        token,
        { entity_status: toXStatus(status) },
      ).pipe(Effect.map(() => toManagedAd({ id: adId, entity_status: toXStatus(status) }, adId))),

    deleteAd: ({ token, networkAccountId, adId }) =>
      callWrite(
        "DELETE",
        `/accounts/${encodeURIComponent(rawAccountId(networkAccountId))}/promoted_tweets/${encodeURIComponent(adId)}`,
        token,
      ).pipe(Effect.asVoid),

    queryInsights: ({ token, networkAccountId, level, objectId, since, until }) => {
      const id = encodeURIComponent(rawAccountId(networkAccountId));
      const entity =
        level === "ad" ? "PROMOTED_TWEET" : level === "adSet" ? "LINE_ITEM" : "CAMPAIGN";
      const params = new URLSearchParams({
        entity,
        start_time: `${since}T00:00:00Z`,
        end_time: `${until}T00:00:00Z`,
        granularity: "DAY",
        metric_groups: "ENGAGEMENT,BILLING,WEB_CONVERSION",
        placement: "ALL_ON_TWITTER",
      });
      if (objectId) params.set("entity_ids", objectId);
      return callRead(`/stats/accounts/${id}?${params.toString()}`, token).pipe(
        Effect.map((res) =>
          asArray(res["data"]).map((entry): AdInsightRow => {
            const firstSeg = asArray(entry["id_data"])[0] ?? {};
            const metrics = asRecord(firstSeg["metrics"]);
            const billing = asRecord(metrics["billing"]);
            const engagement = asRecord(metrics["engagement"]);
            const sumArr = (val: unknown): number =>
              Array.isArray(val) ? val.reduce((acc, v) => acc + numOf(v), 0) : numOf(val);
            const spend = minorFromMicros(sumArr(billing["billed_charge_local_micro"]));
            const impressions = Math.round(sumArr(engagement["impressions"]));
            const clicks = Math.round(sumArr(engagement["url_clicks"] ?? engagement["clicks"]));
            return {
              objectId: strOf(entry["id"]) || objectId || null,
              objectName: null,
              day: since,
              spend,
              impressions,
              reach: null,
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

    createReport: ({ token, networkAccountId, level, objectId, since, until }) => {
      const id = encodeURIComponent(rawAccountId(networkAccountId));
      const entity =
        level === "ad" ? "PROMOTED_TWEET" : level === "adSet" ? "LINE_ITEM" : "CAMPAIGN";
      return callWrite("POST", `/stats/jobs/accounts/${id}`, token, {
        entity,
        entity_ids: objectId ? [objectId] : [],
        start_time: `${since}T00:00:00Z`,
        end_time: `${until}T00:00:00Z`,
        granularity: "DAY",
        metric_groups: ["ENGAGEMENT", "BILLING", "WEB_CONVERSION"],
        placement: "ALL_ON_TWITTER",
      }).pipe(
        Effect.map((res): ManagedReport => ({
          reportId: strOf(asRecord(res["data"])["id_str"] ?? asRecord(res["data"])["id"]),
          status: "pending",
          percentComplete: 0,
          rows: [],
        })),
      );
    },

    getReport: ({ token, networkAccountId, reportId }) =>
      callRead(
        `/stats/jobs/accounts/${encodeURIComponent(rawAccountId(networkAccountId))}?job_ids=${encodeURIComponent(reportId)}`,
        token,
      ).pipe(
        Effect.map((res): ManagedReport => {
          const row = asArray(res["data"])[0] ?? {};
          const st = strOf(row["status"], "QUEUED").toUpperCase();
          const status: ManagedReport["status"] =
            st === "SUCCESS"
              ? "completed"
              : st === "FAILED"
                ? "failed"
                : st === "PROCESSING"
                  ? "running"
                  : "pending";
          return {
            reportId,
            status,
            percentComplete: status === "completed" ? 100 : status === "running" ? 50 : 0,
            rows: [],
          };
        }),
      ),

    searchTargeting: ({ token, q }) =>
      callRead(`/targeting_criteria/interests?q=${encodeURIComponent(q)}&count=50`, token).pipe(
        Effect.map((res) =>
          asArray(res["data"]).map((row): AdTargetingOption => ({
            id: strOf(row["targeting_value"] ?? row["id"]),
            name: strOf(row["name"]),
            type: "interest",
            audienceSizeLowerBound: null,
            audienceSizeUpperBound: null,
            path: [],
            description: null,
          })),
        ),
      ),

    browseTargeting: ({ token }) =>
      callRead("/targeting_criteria/interests?count=50", token).pipe(
        Effect.map((res) =>
          asArray(res["data"]).map((row): AdTargetingOption => ({
            id: strOf(row["targeting_value"] ?? row["id"]),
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
        `/accounts/${encodeURIComponent(rawAccountId(networkAccountId))}/reach_estimate?product_type=PROMOTED_TWEETS&objective=WEBSITE_CLICKS`,
        token,
      ).pipe(
        Effect.map((res): ManagedReachEstimate => {
          const data = asRecord(res["data"]);
          const count = asRecord(data["count"]);
          return {
            estimateReady: true,
            usersLowerBound: numOf(count["min"]) || null,
            usersUpperBound: numOf(count["max"]) || null,
          };
        }),
      ),

    listAudiences: ({ token, networkAccountId, limit, cursor }) => {
      const id = encodeURIComponent(rawAccountId(networkAccountId));
      const params = new URLSearchParams({ count: String(Math.min(limit ?? 100, 1000)) });
      if (cursor) params.set("cursor", cursor);
      return callRead(`/accounts/${id}/custom_audiences?${params.toString()}`, token).pipe(
        Effect.map((res) => ({
          items: asArray(res["data"]).map((row): ManagedAudience => ({
            id: strOf(row["id"]),
            name: strOf(row["name"], "X Custom Audience"),
            description: strOf(row["description"]) || null,
            subtype: "custom",
            approximateCountLowerBound: numOf(row["audience_size"]) || null,
            approximateCountUpperBound: null,
            customerFileSource: null,
            status: strOf(row["targetable"]) === "true" ? "ready" : "populating",
            createdAt: parseIso(row["created_at"]),
            updatedAt: parseIso(row["updated_at"]),
          })),
          nextCursor: strOf(res["next_cursor"]) || null,
        })),
      );
    },

    getAudience: ({ token, networkAccountId, audienceId }) =>
      callRead(
        `/accounts/${encodeURIComponent(rawAccountId(networkAccountId))}/custom_audiences/${encodeURIComponent(audienceId)}`,
        token,
      ).pipe(
        Effect.map((res): ManagedAudience => {
          const row = asRecord(res["data"]);
          return {
            id: strOf(row["id"], audienceId),
            name: strOf(row["name"], "X Custom Audience"),
            description: strOf(row["description"]) || null,
            subtype: "custom",
            approximateCountLowerBound: numOf(row["audience_size"]) || null,
            approximateCountUpperBound: null,
            customerFileSource: null,
            status: null,
            createdAt: parseIso(row["created_at"]),
            updatedAt: parseIso(row["updated_at"]),
          };
        }),
        Effect.catchTag("NetworkRefused", (e) =>
          e.code === "objectNotFound" ? Effect.succeed(null) : Effect.fail(e),
        ),
      ),

    createAudience: ({ token, networkAccountId, name, description, customerFileSource }) =>
      callWrite(
        "POST",
        `/accounts/${encodeURIComponent(rawAccountId(networkAccountId))}/custom_audiences`,
        token,
        { name, ...(description ? { description } : {}) },
      ).pipe(
        Effect.map((res): ManagedAudience => {
          const data = asRecord(res["data"]);
          return {
            id: strOf(data["id"]),
            name,
            description: description ?? null,
            subtype: "custom",
            approximateCountLowerBound: null,
            approximateCountUpperBound: null,
            customerFileSource: customerFileSource ?? null,
            status: "populating",
            createdAt: parseIso(data["created_at"]),
            updatedAt: null,
          };
        }),
      ),

    deleteAudience: ({ token, networkAccountId, audienceId }) =>
      callWrite(
        "DELETE",
        `/accounts/${encodeURIComponent(rawAccountId(networkAccountId))}/custom_audiences/${encodeURIComponent(audienceId)}`,
        token,
      ).pipe(Effect.asVoid),

    addAudienceUsers: ({ token, networkAccountId, audienceId, users }) => {
      const ops = users
        .map((u: HashedAudienceUser) => {
          const email = u.emailHash ? [{ email: u.emailHash }] : [];
          const phone = u.phoneHash ? [{ phone_number: u.phoneHash }] : [];
          return [...email, ...phone];
        })
        .flat();
      if (ops.length === 0) return Effect.succeed({ receivedCount: 0, sessionId: null });
      return callWrite(
        "POST",
        `/accounts/${encodeURIComponent(rawAccountId(networkAccountId))}/custom_audiences/${encodeURIComponent(audienceId)}/users`,
        token,
        {
          users: [
            {
              operation_type: "Update",
              params: { users: ops },
            },
          ],
        },
      ).pipe(Effect.map(() => ({ receivedCount: ops.length, sessionId: null })));
    },

    removeAudienceUsers: ({ token, networkAccountId, audienceId, users }) => {
      const ops = users
        .map((u: HashedAudienceUser) => {
          const email = u.emailHash ? [{ email: u.emailHash }] : [];
          const phone = u.phoneHash ? [{ phone_number: u.phoneHash }] : [];
          return [...email, ...phone];
        })
        .flat();
      if (ops.length === 0) return Effect.succeed({ receivedCount: 0, sessionId: null });
      return callWrite(
        "POST",
        `/accounts/${encodeURIComponent(rawAccountId(networkAccountId))}/custom_audiences/${encodeURIComponent(audienceId)}/users`,
        token,
        {
          users: [
            {
              operation_type: "Delete",
              params: { users: ops },
            },
          ],
        },
      ).pipe(Effect.map(() => ({ receivedCount: ops.length, sessionId: null })));
    },

    listTrackingTags: ({ token, networkAccountId }) =>
      callRead(
        `/accounts/${encodeURIComponent(rawAccountId(networkAccountId))}/web_event_tags`,
        token,
      ).pipe(
        Effect.map((res) =>
          asArray(res["data"]).map((row): ManagedTrackingTag => ({
            id: strOf(row["id"]),
            name: strOf(row["name"], "X Pixel"),
            platform: "x",
            status: strOf(row["status"]) || null,
            snippet: strOf(row["embed_code"]) || null,
            automaticMatchingEnabled: null,
            lastFiredAt: null,
            createdAt: parseIso(row["created_at"]),
          })),
        ),
      ),

    sendConversionEvents: ({ token, tagId, events }) =>
      callWrite("POST", `/measurement/conversions/${encodeURIComponent(tagId)}`, token, {
        conversions: events.map((ev: HashedConversionEvent) => ({
          event_id: ev.eventId,
          conversion_time: DateTime.formatIso(ev.eventTime),
          ...(ev.value !== null ? { value: String(ev.value) } : {}),
          ...(ev.currency ? { currency: ev.currency } : {}),
          identifiers: [
            ...(ev.userData.emailHash ? [{ hashed_email: ev.userData.emailHash }] : []),
            ...(ev.userData.phoneHash ? [{ hashed_phone_number: ev.userData.phoneHash }] : []),
            ...(ev.userData.clickId ? [{ twclid: ev.userData.clickId }] : []),
          ],
        })),
      }).pipe(Effect.map(() => ({ receivedCount: events.length }))),
  };

  const adapter: NetworkAdapter = {
    network: "x",
    signIn,
    describe: ({ networkAccountId, token }) =>
      callRead(`/accounts/${encodeURIComponent(rawAccountId(networkAccountId))}`, token).pipe(
        Effect.map((res) => {
          const data = asRecord(res["data"]);
          const approval = strOf(data["approval_status"], "ACCEPTED").toUpperCase();
          const status: AccountStatus =
            approval === "ACCEPTED"
              ? "active"
              : approval === "UNDER_REVIEW"
                ? "pendingReview"
                : "disabled";
          return {
            currency: Option.getOrElse(
              decodeCurrency(strOf(data["currency"], "USD").toUpperCase()),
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
        const boostLabel = `Peal X Boost ${reach.boostId}`;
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
            name: `${boostLabel} — Line Item`,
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
};

/** X Ads, where its OAuth 2.0 client credentials are set, for `RealNetworks`. */
export const xNetworks: Effect.Effect<{ x?: NetworkAdapter }, never, PlatformHttp> = Effect.gen(
  function* () {
    const settings = yield* xAdsSettings;
    const entries: { x?: NetworkAdapter } = {};
    if (settings !== null) {
      const http = yield* PlatformHttp;
      entries.x = makeXAdsAdapter(settings, http);
    }
    return entries;
  },
);
