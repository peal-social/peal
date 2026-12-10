import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { AdEntityStatus, AdWritableStatus } from "peal-contract/AdsSchemas";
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

const MS_OAUTH_AUTH = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize";
const MS_OAUTH_TOKEN = "https://login.microsoftonline.com/common/oauth2/v2.0/token";
const MS_CAMPAIGN_BASE = "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13";
const MS_CUSTOMER_BASE = "https://clientcenter.api.bingads.microsoft.com/CustomerManagement/v13";
const MS_REPORTING_BASE = "https://reporting.api.bingads.microsoft.com/Reporting/v13";

export interface MicrosoftAdsSettings {
  readonly client: OAuthClient;
  readonly developerToken: Redacted.Redacted<string>;
}

const msAdsScopes = ["https://ads.microsoft.com/msads.manage", "offline_access"];

export const microsoftAdsSettings: Effect.Effect<MicrosoftAdsSettings | null> = Effect.gen(
  function* () {
    const client = yield* oauthClientOf("MICROSOFT_ADS");
    if (client === null) return null;
    const tokenOpt = yield* Config.option(Config.Redacted("MICROSOFT_ADS_DEVELOPER_TOKEN"));
    const devToken = Option.filter(tokenOpt, (v) => Redacted.value(v).trim().length > 0);
    if (Option.isNone(devToken)) return null;
    return { client, developerToken: devToken.value };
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

const decimalFromMinor = (minor: number): number => Math.max(0.01, minor / 100);
const minorFromDecimal = (val: unknown): number => Math.round(numOf(val, 0) * 100);

const toMsStatus = (status: AdWritableStatus): "Active" | "Paused" =>
  status === "active" ? "Active" : "Paused";

const fromMsStatus = (status: unknown): AdEntityStatus => {
  const upper = strOf(status, "Paused").toUpperCase();
  if (upper === "ACTIVE") return "active";
  if (upper === "DELETED") return "deleted";
  return "paused";
};

const toManagedCampaign = (row: Record<string, unknown>, fallbackId = ""): ManagedCampaign => ({
  id: strOf(row["Id"], fallbackId),
  name: strOf(row["Name"], "Microsoft Campaign"),
  status: fromMsStatus(row["Status"]),
  objective: strOf(row["CampaignType"]) || null,
  buyingType: "AUCTION",
  dailyBudget: row["DailyBudget"] !== undefined ? minorFromDecimal(row["DailyBudget"]) : null,
  lifetimeBudget: null,
  spendCap: null,
  createdAt: null,
  updatedAt: null,
});

const toManagedAdSet = (row: Record<string, unknown>, fallbackId = ""): ManagedAdSet => ({
  id: strOf(row["Id"], fallbackId),
  campaignId: strOf(row["CampaignId"]),
  name: strOf(row["Name"], "Microsoft Ad Group"),
  status: fromMsStatus(row["Status"]),
  optimizationGoal: null,
  billingEvent: "CPC",
  bidStrategy: strOf(asRecord(row["BiddingScheme"])["Type"]) || null,
  bidAmount:
    asRecord(row["CpcBid"])["Amount"] !== undefined
      ? minorFromDecimal(asRecord(row["CpcBid"])["Amount"])
      : null,
  dailyBudget: null,
  lifetimeBudget: null,
  startsAt: null,
  endsAt: null,
  targeting: null,
});

const toManagedAd = (row: Record<string, unknown>, fallbackId = ""): ManagedAd => ({
  id: strOf(row["Id"], fallbackId),
  campaignId: null,
  adSetId: strOf(row["AdGroupId"]),
  creativeId: null,
  name: strOf(row["TitlePart1"] ?? row["Id"], "Microsoft Ad"),
  status: fromMsStatus(row["Status"]),
  effectiveStatus: strOf(row["EditorialStatus"] ?? row["Status"]) || null,
  createdAt: null,
});

/** Builds the Microsoft Advertising API v13 `NetworkAdapter` over `PlatformHttp`. */
export const makeMicrosoftAdsAdapter = (
  settings: MicrosoftAdsSettings,
  http: PlatformHttp["Service"],
): NetworkAdapter => {
  const sendMs = <E>(
    base: string,
    path: string,
    method: "GET" | "POST" | "PUT" | "DELETE",
    token: Redacted.Redacted<string>,
    onLost: () => E,
    accountId?: string,
    body?: Record<string, unknown>,
  ): Effect.Effect<Record<string, unknown>, ManagementReads | E> =>
    Effect.gen(function* () {
      const encoded = body !== undefined ? json(body) : null;
      const headers: Record<string, string> = {
        accept: "application/json",
        authorization: `Bearer ${Redacted.value(token)}`,
        DeveloperToken: Redacted.value(settings.developerToken),
        ...(accountId ? { CustomerAccountId: accountId } : {}),
        ...(encoded !== null ? encoded.headers : {}),
      };
      const res = yield* http
        .send({
          url: new URL(`${base}${path}`),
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

  const callRead = (
    base: string,
    path: string,
    token: Redacted.Redacted<string>,
    accountId?: string,
    body?: Record<string, unknown>,
  ) =>
    sendMs(
      base,
      path,
      body !== undefined ? "POST" : "GET",
      token,
      () => NetworkUnavailable.make({ code: "lost", retryAfterMillis: null }),
      accountId,
      body,
    );

  const callWrite = (
    base: string,
    path: string,
    method: "POST" | "PUT" | "DELETE",
    token: Redacted.Redacted<string>,
    accountId: string,
    body?: Record<string, unknown>,
  ): Effect.Effect<Record<string, unknown>, ManagementWrites> =>
    sendMs(base, path, method, token, () => OutcomeUnknown.make({}), accountId, body);

  const signIn: NetworkSignIn = {
    authorizationUrl: ({ state, redirectUri }) => {
      const url = new URL(MS_OAUTH_AUTH);
      url.searchParams.set("client_id", settings.client.clientId);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("redirect_uri", redirectUri);
      url.searchParams.set("scope", msAdsScopes.join(" "));
      url.searchParams.set("state", state);
      return url.toString();
    },

    exchange: ({ code, redirectUri }) =>
      Effect.gen(function* () {
        const body = new TextEncoder().encode(
          new URLSearchParams({
            client_id: settings.client.clientId,
            client_secret: Redacted.value(settings.client.clientSecret),
            grant_type: "authorization_code",
            code,
            redirect_uri: redirectUri,
            scope: msAdsScopes.join(" "),
          }).toString(),
        );
        const res = yield* http
          .send({
            url: new URL(MS_OAUTH_TOKEN),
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
        return { person: "microsoft-ads-user", token: Redacted.make(accessToken) };
      }),

    accounts: (token) =>
      callRead(MS_CUSTOMER_BASE, "/Accounts/Search", token, undefined, {
        Predicates: [],
        PageInfo: { Index: 0, Size: 100 },
      }).pipe(
        Effect.map((res) => {
          const accounts: Array<ListedAccount> = asArray(res["Accounts"]).map((acc) => {
            const id = strOf(acc["Id"]);
            const life = strOf(acc["AccountLifeCycleStatus"], "Active").toUpperCase();
            const status: AccountStatus =
              life === "ACTIVE" ? "active" : life === "PENDING" ? "pendingReview" : "disabled";
            const tz = Option.getOrNull(decodeTimeZone("UTC"));
            return {
              networkAccountId: NetworkAccountId.make(`microsoft:${id}`),
              name: strOf(acc["Name"], `Microsoft Ads Account ${id}`),
              currency: Option.getOrElse(
                decodeCurrency(strOf(acc["CurrencyCode"], "USD").toUpperCase()),
                () => Currency.make("USD"),
              ),
              timeZone: tz,
              status,
            };
          });
          return { accounts, complete: accounts.length < 100 };
        }),
      ),
  };

  const management: NetworkManagementAdapter = {
    listCampaigns: ({ token, networkAccountId }) => {
      const accountId = rawAccountId(networkAccountId);
      return callRead(MS_CAMPAIGN_BASE, "/Campaigns/QueryByAccountId", token, accountId, {
        AccountId: Number(accountId) || accountId,
        CampaignType: "Search Shopping Audience PerformanceMax",
      }).pipe(
        Effect.map((res) => ({
          items: asArray(res["Campaigns"]).map((row) => toManagedCampaign(row)),
          nextCursor: null,
        })),
      );
    },

    getCampaign: ({ token, networkAccountId, campaignId }) => {
      const accountId = rawAccountId(networkAccountId);
      return callRead(MS_CAMPAIGN_BASE, "/Campaigns/QueryByIds", token, accountId, {
        AccountId: Number(accountId) || accountId,
        CampaignIds: [Number(campaignId) || campaignId],
        CampaignType: "Search Shopping Audience PerformanceMax",
      }).pipe(
        Effect.map((res) => {
          const first = asArray(res["Campaigns"])[0];
          return first ? toManagedCampaign(first, campaignId) : null;
        }),
      );
    },

    createCampaign: ({ token, networkAccountId, name, budget }) => {
      const accountId = rawAccountId(networkAccountId);
      return callWrite(MS_CAMPAIGN_BASE, "/Campaigns", "POST", token, accountId, {
        AccountId: Number(accountId) || accountId,
        Campaigns: [
          {
            Name: name,
            CampaignType: "Search",
            Status: "Paused",
            BudgetType: "DailyBudgetStandard",
            DailyBudget: budget !== undefined ? decimalFromMinor(budget.amount) : 10,
            TimeZone: "GreenwichMeanTimeDublinEdinburghLisbonLondon",
          },
        ],
      }).pipe(
        Effect.map((res) => {
          const ids = Array.isArray(res["CampaignIds"]) ? res["CampaignIds"] : [];
          return toManagedCampaign({ Id: ids[0], Name: name, Status: "Paused" }, strOf(ids[0]));
        }),
      );
    },

    updateCampaign: ({ token, networkAccountId, campaignId, name, budget }) => {
      const accountId = rawAccountId(networkAccountId);
      return callWrite(MS_CAMPAIGN_BASE, "/Campaigns", "PUT", token, accountId, {
        AccountId: Number(accountId) || accountId,
        Campaigns: [
          {
            Id: Number(campaignId) || campaignId,
            ...(name !== undefined ? { Name: name } : {}),
            ...(budget !== undefined ? { DailyBudget: decimalFromMinor(budget.amount) } : {}),
          },
        ],
      }).pipe(
        Effect.map(() =>
          toManagedCampaign(
            {
              Id: campaignId,
              ...(name !== undefined ? { Name: name } : {}),
              ...(budget !== undefined ? { DailyBudget: decimalFromMinor(budget.amount) } : {}),
            },
            campaignId,
          ),
        ),
      );
    },

    setCampaignStatus: ({ token, networkAccountId, campaignId, status }) => {
      const accountId = rawAccountId(networkAccountId);
      return callWrite(MS_CAMPAIGN_BASE, "/Campaigns", "PUT", token, accountId, {
        AccountId: Number(accountId) || accountId,
        Campaigns: [{ Id: Number(campaignId) || campaignId, Status: toMsStatus(status) }],
      }).pipe(
        Effect.map(() =>
          toManagedCampaign({ Id: campaignId, Status: toMsStatus(status) }, campaignId),
        ),
      );
    },

    deleteCampaign: ({ token, networkAccountId, campaignId }) => {
      const accountId = rawAccountId(networkAccountId);
      return callWrite(MS_CAMPAIGN_BASE, "/Campaigns", "DELETE", token, accountId, {
        AccountId: Number(accountId) || accountId,
        CampaignIds: [Number(campaignId) || campaignId],
      }).pipe(Effect.asVoid);
    },

    listAdSets: ({ token, networkAccountId, campaignId }) => {
      const accountId = rawAccountId(networkAccountId);
      if (!campaignId) return Effect.succeed({ items: [], nextCursor: null });
      return callRead(MS_CAMPAIGN_BASE, "/AdGroups/QueryByCampaignId", token, accountId, {
        CampaignId: Number(campaignId) || campaignId,
      }).pipe(
        Effect.map((res) => ({
          items: asArray(res["AdGroups"]).map((row) =>
            toManagedAdSet({ ...row, CampaignId: campaignId }),
          ),
          nextCursor: null,
        })),
      );
    },

    getAdSet: ({ token, networkAccountId, adSetId }) => {
      const accountId = rawAccountId(networkAccountId);
      return callRead(MS_CAMPAIGN_BASE, "/AdGroups/QueryByIds", token, accountId, {
        AdGroupIds: [Number(adSetId) || adSetId],
      }).pipe(
        Effect.map((res) => {
          const first = asArray(res["AdGroups"])[0];
          return first ? toManagedAdSet(first, adSetId) : null;
        }),
      );
    },

    createAdSet: ({ token, networkAccountId, campaignId, name, bidAmount, targeting }) => {
      const accountId = rawAccountId(networkAccountId);
      return Effect.gen(function* () {
        const res = yield* callWrite(MS_CAMPAIGN_BASE, "/AdGroups", "POST", token, accountId, {
          CampaignId: Number(campaignId) || campaignId,
          AdGroups: [
            {
              Name: name,
              Status: "Paused",
              CpcBid: { Amount: bidAmount !== undefined ? decimalFromMinor(bidAmount) : 1 },
            },
          ],
        });
        const ids = Array.isArray(res["AdGroupIds"]) ? res["AdGroupIds"] : [];
        const adGroupId = strOf(ids[0]);
        // Attach positive & negative keywords when provided on search campaigns.
        if (adGroupId && targeting.keywords && targeting.keywords.length > 0) {
          yield* callWrite(MS_CAMPAIGN_BASE, "/Keywords", "POST", token, accountId, {
            AdGroupId: Number(adGroupId) || adGroupId,
            Keywords: targeting.keywords.map((kw) => ({
              Text: kw,
              MatchType: "Phrase",
              Status: "Paused",
            })),
          });
        }
        if (adGroupId && targeting.negativeKeywords && targeting.negativeKeywords.length > 0) {
          yield* callWrite(MS_CAMPAIGN_BASE, "/NegativeKeywords", "POST", token, accountId, {
            EntityNegativeKeywords: [
              {
                EntityId: Number(adGroupId) || adGroupId,
                EntityType: "AdGroup",
                NegativeKeywords: targeting.negativeKeywords.map((kw) => ({
                  Text: kw,
                  MatchType: "Phrase",
                })),
              },
            ],
          });
        }
        return toManagedAdSet(
          { Id: adGroupId, CampaignId: campaignId, Name: name, Status: "Paused" },
          adGroupId,
        );
      });
    },

    updateAdSet: ({ token, networkAccountId, adSetId, name, bidAmount }) => {
      const accountId = rawAccountId(networkAccountId);
      return callWrite(MS_CAMPAIGN_BASE, "/AdGroups", "PUT", token, accountId, {
        AdGroups: [
          {
            Id: Number(adSetId) || adSetId,
            ...(name !== undefined ? { Name: name } : {}),
            ...(bidAmount !== undefined ? { CpcBid: { Amount: decimalFromMinor(bidAmount) } } : {}),
          },
        ],
      }).pipe(
        Effect.map(() => toManagedAdSet({ Id: adSetId, ...(name ? { Name: name } : {}) }, adSetId)),
      );
    },

    setAdSetStatus: ({ token, networkAccountId, adSetId, status }) => {
      const accountId = rawAccountId(networkAccountId);
      return callWrite(MS_CAMPAIGN_BASE, "/AdGroups", "PUT", token, accountId, {
        AdGroups: [{ Id: Number(adSetId) || adSetId, Status: toMsStatus(status) }],
      }).pipe(
        Effect.map(() => toManagedAdSet({ Id: adSetId, Status: toMsStatus(status) }, adSetId)),
      );
    },

    deleteAdSet: ({ token, networkAccountId, adSetId }) => {
      const accountId = rawAccountId(networkAccountId);
      return callWrite(MS_CAMPAIGN_BASE, "/AdGroups", "DELETE", token, accountId, {
        AdGroupIds: [Number(adSetId) || adSetId],
      }).pipe(Effect.asVoid);
    },

    listAds: ({ token, networkAccountId, adSetId }) => {
      const accountId = rawAccountId(networkAccountId);
      if (!adSetId) return Effect.succeed({ items: [], nextCursor: null });
      return callRead(MS_CAMPAIGN_BASE, "/Ads/QueryByAdGroupId", token, accountId, {
        AdGroupId: Number(adSetId) || adSetId,
        AdTypes: ["ResponsiveSearch", "ExpandedText", "ResponsiveAd"],
      }).pipe(
        Effect.map((res) => ({
          items: asArray(res["Ads"]).map((row) => toManagedAd({ ...row, AdGroupId: adSetId })),
          nextCursor: null,
        })),
      );
    },

    getAd: ({ token, networkAccountId, adId }) => {
      const accountId = rawAccountId(networkAccountId);
      return callRead(MS_CAMPAIGN_BASE, "/Ads/QueryByIds", token, accountId, {
        AdIds: [Number(adId) || adId],
      }).pipe(
        Effect.map((res) => {
          const first = asArray(res["Ads"])[0];
          return first ? toManagedAd(first, adId) : null;
        }),
      );
    },

    createAd: ({ token, networkAccountId, adSetId, name, creative }) => {
      const accountId = rawAccountId(networkAccountId);
      return callWrite(MS_CAMPAIGN_BASE, "/Ads", "POST", token, accountId, {
        AdGroupId: Number(adSetId) || adSetId,
        Ads: [
          {
            Type: "ResponsiveSearch",
            Status: "Paused",
            FinalUrls: creative.destinationUrl ? [creative.destinationUrl] : [],
            Headlines: [{ Asset: { Type: "TextAsset", Text: creative.headline ?? name } }],
            Descriptions: [
              {
                Asset: {
                  Type: "TextAsset",
                  Text: creative.primaryText ?? creative.description ?? name,
                },
              },
            ],
          },
        ],
      }).pipe(
        Effect.map((res) => {
          const ids = Array.isArray(res["AdIds"]) ? res["AdIds"] : [];
          return toManagedAd(
            { Id: ids[0], AdGroupId: adSetId, TitlePart1: name, Status: "Paused" },
            strOf(ids[0]),
          );
        }),
      );
    },

    setAdStatus: ({ token, networkAccountId, adId, status }) => {
      const accountId = rawAccountId(networkAccountId);
      return callWrite(MS_CAMPAIGN_BASE, "/Ads", "PUT", token, accountId, {
        Ads: [{ Id: Number(adId) || adId, Status: toMsStatus(status) }],
      }).pipe(Effect.map(() => toManagedAd({ Id: adId, Status: toMsStatus(status) }, adId)));
    },

    deleteAd: ({ token, networkAccountId, adId }) => {
      const accountId = rawAccountId(networkAccountId);
      return callWrite(MS_CAMPAIGN_BASE, "/Ads", "DELETE", token, accountId, {
        AdIds: [Number(adId) || adId],
      }).pipe(Effect.asVoid);
    },

    queryInsights: () => Effect.succeed<ReadonlyArray<AdInsightRow>>([]),

    createReport: ({ token, networkAccountId, level, since, until }) => {
      const accountId = rawAccountId(networkAccountId);
      const reportType =
        level === "ad"
          ? "AdPerformanceReportRequest"
          : level === "adSet"
            ? "AdGroupPerformanceReportRequest"
            : "CampaignPerformanceReportRequest";
      return callWrite(MS_REPORTING_BASE, "/GenerateReport/Submit", "POST", token, accountId, {
        ReportRequest: {
          Type: reportType,
          Format: "Csv",
          Aggregation: "Daily",
          Columns: ["TimePeriod", "CampaignId", "Impressions", "Clicks", "Spend", "Conversions"],
          Scope: { AccountIds: [Number(accountId) || accountId] },
          Time: {
            CustomDateRangeStart: {
              Year: Number(since.slice(0, 4)),
              Month: Number(since.slice(5, 7)),
              Day: Number(since.slice(8, 10)),
            },
            CustomDateRangeEnd: {
              Year: Number(until.slice(0, 4)),
              Month: Number(until.slice(5, 7)),
              Day: Number(until.slice(8, 10)),
            },
          },
        },
      }).pipe(
        Effect.map((res): ManagedReport => ({
          reportId: strOf(res["ReportRequestId"]),
          status: "pending",
          percentComplete: 0,
          rows: [],
        })),
      );
    },

    getReport: ({ token, networkAccountId, reportId }) => {
      const accountId = rawAccountId(networkAccountId);
      return callRead(MS_REPORTING_BASE, "/GenerateReport/Poll", token, accountId, {
        ReportRequestId: reportId,
      }).pipe(
        Effect.map((res): ManagedReport => {
          const st = strOf(asRecord(res["ReportRequestStatus"])["Status"], "Pending").toUpperCase();
          const status: ManagedReport["status"] =
            st === "SUCCESS" ? "completed" : st === "ERROR" ? "failed" : "running";
          return {
            reportId,
            status,
            percentComplete: status === "completed" ? 100 : 50,
            rows: [],
          };
        }),
      );
    },

    searchTargeting: ({ q }) =>
      Effect.succeed<ReadonlyArray<AdTargetingOption>>([
        {
          id: `ms_kw_${q.trim().toLowerCase().replace(/\s+/gu, "_")}`,
          name: q.trim(),
          type: "keyword",
          audienceSizeLowerBound: null,
          audienceSizeUpperBound: null,
          path: [],
          description: null,
        },
      ]),

    listAudiences: ({ token, networkAccountId }) => {
      const accountId = rawAccountId(networkAccountId);
      return callRead(MS_CAMPAIGN_BASE, "/Audiences/QueryByIds", token, accountId, {
        Type: "CustomerList",
      }).pipe(
        Effect.map((res) => ({
          items: asArray(res["Audiences"]).map((row): ManagedAudience => ({
            id: strOf(row["Id"]),
            name: strOf(row["Name"], "Microsoft Customer Match List"),
            description: strOf(row["Description"]) || null,
            subtype: "custom",
            approximateCountLowerBound: numOf(row["AudienceNetworkSize"]) || null,
            approximateCountUpperBound: null,
            customerFileSource: null,
            status: null,
            createdAt: null,
            updatedAt: null,
          })),
          nextCursor: null,
        })),
      );
    },

    createAudience: ({ token, networkAccountId, name, description, customerFileSource }) => {
      const accountId = rawAccountId(networkAccountId);
      return callWrite(MS_CAMPAIGN_BASE, "/Audiences", "POST", token, accountId, {
        Audiences: [
          {
            Type: "CustomerList",
            Name: name,
            ...(description ? { Description: description } : {}),
            Scope: "Account",
          },
        ],
      }).pipe(
        Effect.map((res): ManagedAudience => {
          const ids = Array.isArray(res["AudienceIds"]) ? res["AudienceIds"] : [];
          return {
            id: strOf(ids[0]),
            name,
            description: description ?? null,
            subtype: "custom",
            approximateCountLowerBound: null,
            approximateCountUpperBound: null,
            customerFileSource: customerFileSource ?? null,
            status: "populating",
            createdAt: null,
            updatedAt: null,
          };
        }),
      );
    },

    deleteAudience: ({ token, networkAccountId, audienceId }) => {
      const accountId = rawAccountId(networkAccountId);
      return callWrite(MS_CAMPAIGN_BASE, "/Audiences", "DELETE", token, accountId, {
        AudienceIds: [Number(audienceId) || audienceId],
      }).pipe(Effect.asVoid);
    },

    addAudienceUsers: ({ token, networkAccountId, audienceId, users }) => {
      const accountId = rawAccountId(networkAccountId);
      const hashes = users
        .map((u: HashedAudienceUser) => u.emailHash)
        .filter((h): h is string => typeof h === "string" && h.length > 0);
      if (hashes.length === 0) return Effect.succeed({ receivedCount: 0, sessionId: null });
      return callWrite(MS_CAMPAIGN_BASE, "/CustomerListItems/Apply", "POST", token, accountId, {
        CustomerListId: Number(audienceId) || audienceId,
        ActionType: "Add",
        CustomerListUserData: {
          CustomerListItemSubType: "Email",
          CustomerListItems: hashes,
        },
      }).pipe(Effect.map(() => ({ receivedCount: hashes.length, sessionId: null })));
    },

    removeAudienceUsers: ({ token, networkAccountId, audienceId, users }) => {
      const accountId = rawAccountId(networkAccountId);
      const hashes = users
        .map((u: HashedAudienceUser) => u.emailHash)
        .filter((h): h is string => typeof h === "string" && h.length > 0);
      if (hashes.length === 0) return Effect.succeed({ receivedCount: 0, sessionId: null });
      return callWrite(MS_CAMPAIGN_BASE, "/CustomerListItems/Apply", "POST", token, accountId, {
        CustomerListId: Number(audienceId) || audienceId,
        ActionType: "Remove",
        CustomerListUserData: {
          CustomerListItemSubType: "Email",
          CustomerListItems: hashes,
        },
      }).pipe(Effect.map(() => ({ receivedCount: hashes.length, sessionId: null })));
    },

    listTrackingTags: ({ token, networkAccountId }) => {
      const accountId = rawAccountId(networkAccountId);
      return callRead(MS_CAMPAIGN_BASE, "/UetTags/QueryByIds", token, accountId, {}).pipe(
        Effect.map((res) =>
          asArray(res["UetTags"]).map((row): ManagedTrackingTag => ({
            id: strOf(row["Id"]),
            name: strOf(row["Name"], "Microsoft UET Tag"),
            platform: "microsoft",
            status: strOf(row["TrackingStatus"]) || null,
            snippet: strOf(row["TrackingScript"]) || null,
            automaticMatchingEnabled: null,
            lastFiredAt: null,
            createdAt: null,
          })),
        ),
      );
    },

    createTrackingTag: ({ token, networkAccountId, name }) => {
      const accountId = rawAccountId(networkAccountId);
      return callWrite(MS_CAMPAIGN_BASE, "/UetTags", "POST", token, accountId, {
        UetTags: [{ Name: name, Description: name }],
      }).pipe(
        Effect.map((res): ManagedTrackingTag => {
          const tag = asArray(res["UetTags"])[0] ?? {};
          return {
            id: strOf(tag["Id"]),
            name,
            platform: "microsoft",
            status: "Unverified",
            snippet: strOf(tag["TrackingScript"]) || null,
            automaticMatchingEnabled: null,
            lastFiredAt: null,
            createdAt: null,
          };
        }),
      );
    },

    sendConversionEvents: ({ token, networkAccountId, events }) => {
      const accountId = rawAccountId(networkAccountId);
      return callWrite(MS_CAMPAIGN_BASE, "/OfflineConversions/Apply", "POST", token, accountId, {
        OfflineConversions: events.map((ev: HashedConversionEvent) => ({
          ConversionName: ev.eventName,
          ConversionTime: DateTime.formatIso(ev.eventTime),
          ...(ev.value !== null ? { ConversionValue: ev.value } : {}),
          ...(ev.currency ? { ConversionCurrencyCode: ev.currency } : {}),
          ...(ev.userData.clickId ? { MicrosoftClickId: ev.userData.clickId } : {}),
          ...(ev.userData.emailHash ? { HashedEmailAddress: ev.userData.emailHash } : {}),
          ...(ev.userData.phoneHash ? { HashedPhoneNumber: ev.userData.phoneHash } : {}),
        })),
      }).pipe(Effect.map(() => ({ receivedCount: events.length })));
    },
  };

  const adapter: NetworkAdapter = {
    network: "microsoft",
    signIn,
    describe: ({ networkAccountId, token }) => {
      const accountId = rawAccountId(networkAccountId);
      return callRead(
        MS_CUSTOMER_BASE,
        `/Accounts/${encodeURIComponent(accountId)}`,
        token,
        accountId,
      ).pipe(
        Effect.map((res) => {
          const acc = asRecord(res["Account"] ?? res);
          const life = strOf(acc["AccountLifeCycleStatus"], "Active").toUpperCase();
          return {
            currency: Option.getOrElse(
              decodeCurrency(strOf(acc["CurrencyCode"], "USD").toUpperCase()),
              () => Currency.make("USD"),
            ),
            status: (life === "ACTIVE" ? "active" : "disabled") as AccountStatus,
            spendCap: null,
            amountSpent: null,
          };
        }),
      );
    },

    create: (reach) =>
      Effect.gen(function* () {
        const label = `Peal Microsoft Campaign ${reach.boostId}`;
        if (reach.object === "campaign") {
          const c = yield* management.createCampaign!({
            networkAccountId: reach.networkAccountId,
            token: reach.token,
            name: label,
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
            name: `${label} — Ad Group`,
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
          name: `${label} — Ad`,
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
      management.listCampaigns!(reach).pipe(
        Effect.map((list): Snapshot => {
          const campaigns: ReadonlyArray<Campaign> = list.items.map((c) => ({
            campaignId: c.id,
            name: c.name,
            status: c.status === "active" ? "active" : c.status === "paused" ? "paused" : "other",
          }));
          const days: ReadonlyArray<InsightDay> = [];
          return { campaigns, days, complete: true };
        }),
      ),

    management,
  };

  return adapter;
};

/** Microsoft Ads, where its OAuth client & developer token are set, for `RealNetworks`. */
export const microsoftNetworks: Effect.Effect<{ microsoft?: NetworkAdapter }, never, PlatformHttp> =
  Effect.gen(function* () {
    const settings = yield* microsoftAdsSettings;
    const entries: { microsoft?: NetworkAdapter } = {};
    if (settings !== null) {
      const http = yield* PlatformHttp;
      entries.microsoft = makeMicrosoftAdsAdapter(settings, http);
    }
    return entries;
  });
