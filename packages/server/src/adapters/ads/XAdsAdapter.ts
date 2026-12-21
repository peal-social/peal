import * as XAdsCredentials from "@distilled.cloud/x-ads/Credentials";
import * as XAdsOAuth1a from "@distilled.cloud/x-ads/OAuth1a";
import * as XAdsRetry from "@distilled.cloud/x-ads/Retry";
import {
  createCampaign,
  getCampaign,
  getStats,
  listCampaigns,
  listFundingInstruments,
  updateCampaign,
} from "@distilled.cloud/x-ads/x-ads";
import { microsToMinorUnits, minorUnitsToMicros } from "@peal/shared/Ads";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { AdNetworkAdapter } from "./AdAdapter.ts";
import {
  AdAdapterError,
  classifyAdAdapterError,
  parseProposedDailyBudgetCents,
  recordAdAdapterErrorMetric,
} from "./AdAdapter.ts";

export const X_ADS_BASE = XAdsCredentials.DEFAULT_API_BASE_URL;
export const X_ADS_OAUTH1A_SUNSET_ISO = "2027-03-31";

/**
 * Signs an X Ads API v12 OAuth 1.0a request using `@distilled.cloud/x-ads/OAuth1a`
 * (RFC 5849 WebCrypto HMAC-SHA1).
 */
export const buildOAuth1aAuthorizationHeader = (input: {
  readonly consumerKey: string;
  readonly consumerSecret: string;
  readonly method: string;
  readonly token: string;
  readonly tokenSecret: string;
  readonly url: string;
}): Effect.Effect<string, AdAdapterError> =>
  Effect.gen(function* () {
    const nowSec = Math.floor((yield* Clock.currentTimeMillis) / 1000);

    return yield* XAdsOAuth1a.buildOAuth1AuthorizationHeader({
      credentials: {
        accessToken: Redacted.make(input.token),
        accessTokenSecret: Redacted.make(input.tokenSecret),
        consumerKey: Redacted.make(input.consumerKey),
        consumerSecret: Redacted.make(input.consumerSecret),
      },
      method: input.method,
      timestamp: String(nowSec),
      url: input.url,
    }).pipe(Effect.mapError((err) => classifyAdAdapterError("x", err)));
  });

const featureDisabledError = () =>
  new AdAdapterError({
    kind: "invalid_request",
    network: "x",
    reason: `FEATURE_DISABLED: X Ads API v12 is disabled by default (OAuth 1.0a sunsets ${X_ADS_OAUTH1A_SUNSET_ISO}). Set X_ADS_ENABLED=true with approved X Ads partner credentials to enable.`,
  });

const XAdsMetricValueSchema = Schema.Union([
  Schema.Finite,
  Schema.Array(Schema.Union([Schema.Finite, Schema.Null])),
  Schema.Null,
]);

type XAdsMetricValue = typeof XAdsMetricValueSchema.Type;

const XAdsMetricBucketSchema = Schema.Struct({
  billed_charge_local_micro: Schema.optional(XAdsMetricValueSchema),
  billing: Schema.optional(
    Schema.Struct({
      billed_charge_local_micro: Schema.optional(XAdsMetricValueSchema),
    }),
  ),
  clicks: Schema.optional(XAdsMetricValueSchema),
  engagement: Schema.optional(
    Schema.Struct({
      clicks: Schema.optional(XAdsMetricValueSchema),
      impressions: Schema.optional(XAdsMetricValueSchema),
      url_clicks: Schema.optional(XAdsMetricValueSchema),
    }),
  ),
  impressions: Schema.optional(XAdsMetricValueSchema),
});

const sumMetricSeries = (value: XAdsMetricValue | undefined): number => {
  if (value === undefined || value === null) {
    return 0;
  }
  if (Schema.is(Schema.Finite)(value)) {
    return value;
  }

  let total = 0;
  for (const item of value) {
    if (item !== null) {
      total += item;
    }
  }

  return total;
};

const formatWholeHourIso = (epochMs: number): string => {
  const roundedMs = Math.floor(epochMs / 3_600_000) * 3_600_000;

  return DateTime.formatIso(DateTime.makeUnsafe(roundedMs)).replace(/\.\d{3}Z$/u, "Z");
};

/**
 * Conditional X Ads API `v12` adapter powered by Effect-native `@distilled.cloud/x-ads`:
 * - Strictly fail-closed (`FEATURE_DISABLED`) unless `X_ADS_ENABLED=true`
 * - Uses `@distilled.cloud/x-ads` (`listFundingInstruments`, `createCampaign`, `getCampaign`,
 *   `updateCampaign`, `listCampaigns`, `getStats`) with RFC 5849 OAuth 1.0a HMAC-SHA1 signing
 * - Micros budget conversion via `minorUnitsToMicros` / `microsToMinorUnits`
 * - Paused-by-default (`entity_status: "PAUSED"`) with mandatory post-write live read verification
 */
export const makeXAdsAdapter = (
  httpClient: HttpClient.HttpClient,
  options?: {
    readonly apiBaseUrl?: string;
    readonly consumerKey?: string;
    readonly consumerSecret?: string;
    readonly enabled?: boolean;
  },
): AdNetworkAdapter => {
  const enabled = options?.enabled === true;

  const buildCredentialsLayer = (accessToken: Redacted.Redacted<string>) =>
    Effect.gen(function* () {
      if (!enabled) {
        return yield* featureDisabledError();
      }
      const consumerKey = options?.consumerKey?.trim() ?? "";
      const consumerSecret = options?.consumerSecret?.trim() ?? "";
      if (consumerKey.length === 0 || consumerSecret.length === 0) {
        return yield* new AdAdapterError({
          kind: "invalid_request",
          network: "x",
          reason:
            "X_ADS_CONSUMER_KEY and X_ADS_CONSUMER_SECRET are required when X_ADS_ENABLED=true.",
        });
      }

      const rawToken = Redacted.value(accessToken);
      const separatorIdx = rawToken.indexOf(":");
      const oauthToken = separatorIdx >= 0 ? rawToken.slice(0, separatorIdx) : rawToken;
      const oauthTokenSecret = separatorIdx >= 0 ? rawToken.slice(separatorIdx + 1) : "";

      if (oauthTokenSecret.length === 0) {
        return XAdsCredentials.fromBearerToken({
          ...(options?.apiBaseUrl !== undefined ? { apiBaseUrl: options.apiBaseUrl } : {}),
          bearerToken: Redacted.make(oauthToken),
        });
      }

      return XAdsCredentials.fromOAuth1({
        ...(options?.apiBaseUrl !== undefined ? { apiBaseUrl: options.apiBaseUrl } : {}),
        accessToken: Redacted.make(oauthToken),
        accessTokenSecret: Redacted.make(oauthTokenSecret),
        consumerKey: Redacted.make(consumerKey),
        consumerSecret: Redacted.make(consumerSecret),
      });
    });

  const resolveFundingInstrumentId = (
    credsLayer: Effect.Success<ReturnType<typeof buildCredentialsLayer>>,
    accountId: string,
    fallbackTargetRef: string,
  ) =>
    Effect.gen(function* () {
      const fundingRes = yield* listFundingInstruments({
        account_id: accountId,
      }).pipe(
        Effect.provide(credsLayer),
        XAdsRetry.none,
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyAdAdapterError("x", err)),
      );

      const items = (fundingRes.data ?? []).filter(
        (fi): fi is typeof fi & { readonly id: string } => fi.id !== undefined && fi.id.length > 0,
      );
      const eligible = items.find((fi) => fi.able_to_fund !== false) ?? items[0];
      const fundingInstrumentId = eligible?.id ?? fallbackTargetRef.trim();

      if (fundingInstrumentId.length === 0) {
        return yield* new AdAdapterError({
          kind: "invalid_request",
          network: "x",
          reason: `X Ads account ${accountId} has no active funding instrument for campaign creation`,
        });
      }

      return fundingInstrumentId;
    });

  const createPausedXCampaign = (
    credsLayer: Effect.Success<ReturnType<typeof buildCredentialsLayer>>,
    input: Parameters<AdNetworkAdapter["applyAndVerify"]>[0],
    accountId: string,
    currency: string,
  ) =>
    Effect.gen(function* () {
      const budgetMinor = yield* parseProposedDailyBudgetCents(
        "x",
        input.proposedDailyBudgetCents,
        input.proposedValue,
      ).pipe(Effect.orElseSucceed(() => 5000));
      const budgetMicros = minorUnitsToMicros(budgetMinor, currency);
      const fundingInstrumentId = yield* resolveFundingInstrumentId(
        credsLayer,
        accountId,
        input.targetRef,
      );

      const created = yield* createCampaign({
        account_id: accountId,
        daily_budget_amount_local_micro: budgetMicros,
        entity_status: "PAUSED",
        funding_instrument_id: fundingInstrumentId,
        name: input.proposedValue,
      }).pipe(
        Effect.provide(credsLayer),
        XAdsRetry.none,
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyAdAdapterError("x", err)),
      );

      const campaignId = created.data?.id;
      if (campaignId === undefined || campaignId.length === 0) {
        return yield* new AdAdapterError({
          kind: "unknown",
          network: "x",
          reason: "X Ads campaign creation returned no campaign id",
        });
      }

      const verified = yield* getCampaign({
        account_id: accountId,
        campaign_id: campaignId,
      }).pipe(
        Effect.provide(credsLayer),
        XAdsRetry.none,
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyAdAdapterError("x", err)),
      );

      return {
        liveVerifiedValue: `${verified.data?.id ?? campaignId}:${verified.data?.entity_status ?? created.data?.entity_status ?? "PAUSED"}`,
        previousValueSnapshot: `delete:${campaignId}`,
      };
    });

  const updateXCampaignBudget = (
    credsLayer: Effect.Success<ReturnType<typeof buildCredentialsLayer>>,
    input: Parameters<AdNetworkAdapter["applyAndVerify"]>[0],
    accountId: string,
    currency: string,
    beforeMicros: number,
  ) =>
    Effect.gen(function* () {
      const campId = input.targetRef;
      const prevMinor = microsToMinorUnits(beforeMicros, currency);
      const nextMinor = yield* parseProposedDailyBudgetCents(
        "x",
        input.proposedDailyBudgetCents,
        input.proposedValue,
      );
      const nextMicros = minorUnitsToMicros(nextMinor, currency);

      yield* updateCampaign({
        account_id: accountId,
        campaign_id: campId,
        daily_budget_amount_local_micro: nextMicros,
      }).pipe(
        Effect.provide(credsLayer),
        XAdsRetry.none,
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyAdAdapterError("x", err)),
      );

      const after = yield* getCampaign({
        account_id: accountId,
        campaign_id: campId,
      }).pipe(
        Effect.provide(credsLayer),
        XAdsRetry.none,
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyAdAdapterError("x", err)),
      );

      const verifiedMinor = microsToMinorUnits(
        after.data?.daily_budget_amount_local_micro ?? 0,
        currency,
      );
      if (verifiedMinor !== nextMinor) {
        return yield* new AdAdapterError({
          kind: "unknown",
          network: "x",
          reason: `X Ads live verification mismatch: expected ${String(nextMinor)}, got ${String(verifiedMinor)}`,
        });
      }

      return {
        liveVerifiedValue: String(verifiedMinor),
        previousValueSnapshot: String(prevMinor),
      };
    });

  const updateXCampaignStatus = (
    credsLayer: Effect.Success<ReturnType<typeof buildCredentialsLayer>>,
    input: Parameters<AdNetworkAdapter["applyAndVerify"]>[0],
    accountId: string,
    prevStatus: string,
  ) =>
    Effect.gen(function* () {
      const campId = input.targetRef;
      const nextStatus = input.kind === "pauseCampaign" ? "PAUSED" : "ACTIVE";

      yield* updateCampaign({
        account_id: accountId,
        campaign_id: campId,
        entity_status: nextStatus,
      }).pipe(
        Effect.provide(credsLayer),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyAdAdapterError("x", err)),
      );

      const after = yield* getCampaign({
        account_id: accountId,
        campaign_id: campId,
      }).pipe(
        Effect.provide(credsLayer),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyAdAdapterError("x", err)),
      );

      if ((after.data?.entity_status ?? "") !== nextStatus) {
        return yield* new AdAdapterError({
          kind: "unknown",
          network: "x",
          reason: `X Ads live verification mismatch: expected "${nextStatus}", got "${after.data?.entity_status ?? ""}"`,
        });
      }

      return {
        liveVerifiedValue: nextStatus,
        previousValueSnapshot: prevStatus,
      };
    });

  const aggregateXCampaignMetrics = (
    rows: readonly {
      readonly id?: string | undefined;
      readonly id_data?: readonly { readonly metrics?: unknown }[] | undefined;
    }[],
    currency: string,
  ): ReadonlyMap<
    string,
    {
      readonly clicks: number;
      readonly impressions: number;
      readonly spendMinorUnits: number;
    }
  > => {
    const metricsByCampaignId = new Map<
      string,
      {
        readonly clicks: number;
        readonly impressions: number;
        readonly spendMinorUnits: number;
      }
    >();

    for (const row of rows) {
      if (row.id === undefined || row.id.length === 0) {
        continue;
      }
      const totals = sumXStatBuckets(row.id_data ?? []);
      metricsByCampaignId.set(row.id, {
        clicks: Math.trunc(totals.clicks),
        impressions: Math.trunc(totals.impressions),
        spendMinorUnits: microsToMinorUnits(totals.billedMicros, currency),
      });
    }

    return metricsByCampaignId;
  };

  const sumXStatBuckets = (buckets: readonly { readonly metrics?: unknown }[]) => {
    let clicks = 0;
    let impressions = 0;
    let billedMicros = 0;

    for (const bucket of buckets) {
      const parsedMetrics = Schema.decodeUnknownOption(XAdsMetricBucketSchema)(bucket.metrics);
      if (parsedMetrics._tag === "None") {
        continue;
      }
      const metrics = parsedMetrics.value;
      billedMicros += sumMetricSeries(
        metrics.billing?.billed_charge_local_micro ?? metrics.billed_charge_local_micro,
      );
      impressions += sumMetricSeries(metrics.engagement?.impressions ?? metrics.impressions);
      clicks += sumMetricSeries(
        metrics.engagement?.clicks ?? metrics.engagement?.url_clicks ?? metrics.clicks,
      );
    }

    return { billedMicros, clicks, impressions };
  };

  return {
    applyAndVerify: Effect.fn(function* (input) {
      const credsLayer = yield* buildCredentialsLayer(input.credentials.accessToken);
      const accountId = input.credentials.externalAccountId;
      const currency = input.credentials.currency ?? "USD";

      if (input.kind === "addNegativeKeyword" || input.kind === "boostOrganicPost") {
        return yield* new AdAdapterError({
          kind: "invalid_request",
          network: "x",
          reason: `X Ads adapter does not support kind "${input.kind}"`,
        });
      }

      if (input.kind === "createPausedCampaign") {
        return yield* createPausedXCampaign(credsLayer, input, accountId, currency);
      }

      const before = yield* getCampaign({
        account_id: accountId,
        campaign_id: input.targetRef,
      }).pipe(
        Effect.provide(credsLayer),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyAdAdapterError("x", err)),
      );

      if (input.kind === "updateBudget") {
        return yield* updateXCampaignBudget(
          credsLayer,
          input,
          accountId,
          currency,
          before.data?.daily_budget_amount_local_micro ?? 0,
        );
      }

      return yield* updateXCampaignStatus(
        credsLayer,
        input,
        accountId,
        before.data?.entity_status ?? "PAUSED",
      );
    }, Effect.tapError(recordAdAdapterErrorMetric)),

    fetchCampaignSnapshots: Effect.fn(function* ({
      attributionWindow,
      conversionAction,
      credentials,
    }) {
      const credsLayer = yield* buildCredentialsLayer(credentials.accessToken);
      const accountId = credentials.externalAccountId;
      const currency = credentials.currency ?? "USD";

      const list = yield* listCampaigns({
        account_id: accountId,
      }).pipe(
        Effect.provide(credsLayer),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyAdAdapterError("x", err)),
      );

      const campaigns = (list.data ?? []).filter(
        (camp): camp is typeof camp & { readonly id: string } =>
          camp.id !== undefined && camp.id.length > 0,
      );

      let metricsByCampaignId: ReadonlyMap<
        string,
        {
          readonly clicks: number;
          readonly impressions: number;
          readonly spendMinorUnits: number;
        }
      > = new Map();

      if (campaigns.length > 0) {
        const nowMs = yield* Clock.currentTimeMillis;
        // X Ads sync `/stats` supports up to 7-day rolling windows expressed in whole hours.
        const endTime = formatWholeHourIso(nowMs);
        const startTime = formatWholeHourIso(nowMs - 7 * 24 * 60 * 60 * 1000);
        const batchIds = campaigns.slice(0, 20).map((camp) => camp.id);

        const statsRes = yield* getStats({
          account_id: accountId,
          end_time: endTime,
          entity: "CAMPAIGN",
          entity_ids: batchIds,
          granularity: "TOTAL",
          metric_groups: ["ENGAGEMENT", "BILLING"],
          placement: "ALL_ON_TWITTER",
          start_time: startTime,
        }).pipe(
          Effect.provide(credsLayer),
          XAdsRetry.none,
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.orElseSucceed(() => ({ data: [] })),
        );

        metricsByCampaignId = aggregateXCampaignMetrics(statsRes.data ?? [], currency);
      }

      return campaigns.map((camp) => {
        const stats = metricsByCampaignId.get(camp.id);

        return {
          attributionWindow,
          campaignName: camp.name ?? camp.id,
          clicks: stats?.clicks ?? 0,
          conversionAction,
          conversionValueUsdCents: 0,
          conversions: 0,
          currency,
          externalCampaignId: camp.id,
          impressions: stats?.impressions ?? 0,
          network: "x" as const,
          spendUsdCents: stats?.spendMinorUnits ?? 0,
        };
      });
    }, Effect.tapError(recordAdAdapterErrorMetric)),

    network: "x",

    rollbackChange: Effect.fn(function* (input) {
      const credsLayer = yield* buildCredentialsLayer(input.credentials.accessToken);
      const accountId = input.credentials.externalAccountId;
      const currency = input.credentials.currency ?? "USD";

      if (input.previousValueSnapshot.startsWith("delete:")) {
        const createdId = input.previousValueSnapshot.slice("delete:".length);
        if (createdId.length === 0) {
          return yield* new AdAdapterError({
            kind: "invalid_request",
            network: "x",
            reason: "Missing created campaign id in delete rollback snapshot",
          });
        }

        yield* updateCampaign({
          account_id: accountId,
          campaign_id: createdId,
          entity_status: "PAUSED",
        }).pipe(
          Effect.provide(credsLayer),
          XAdsRetry.none,
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.mapError((err) => classifyAdAdapterError("x", err)),
        );

        return { reverted: true };
      }

      const campId = input.targetRef;
      if (/^\d+$/u.test(input.previousValueSnapshot)) {
        const prevMinor = Number.parseInt(input.previousValueSnapshot, 10);
        const prevMicros = minorUnitsToMicros(prevMinor, currency);

        yield* updateCampaign({
          account_id: accountId,
          campaign_id: campId,
          daily_budget_amount_local_micro: prevMicros,
        }).pipe(
          Effect.provide(credsLayer),
          XAdsRetry.none,
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.mapError((err) => classifyAdAdapterError("x", err)),
        );

        return { reverted: true };
      }

      if (input.previousValueSnapshot === "ACTIVE" || input.previousValueSnapshot === "PAUSED") {
        yield* updateCampaign({
          account_id: accountId,
          campaign_id: campId,
          entity_status: input.previousValueSnapshot,
        }).pipe(
          Effect.provide(credsLayer),
          XAdsRetry.none,
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.mapError((err) => classifyAdAdapterError("x", err)),
        );

        return { reverted: true };
      }

      return yield* new AdAdapterError({
        kind: "invalid_request",
        network: "x",
        reason: `Unsupported X Ads rollback snapshot "${input.previousValueSnapshot}"`,
      });
    }, Effect.tapError(recordAdAdapterErrorMetric)),
  };
};
