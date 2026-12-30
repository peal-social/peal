import type { ListActiveEntitiesResponseDataItem } from "@distilled.cloud/x/ads/ads";
import {
  createCampaign,
  getCampaign,
  getStats,
  listActiveEntities,
  listCampaigns,
  listFundingInstruments,
  listLineItems,
  updateCampaign,
} from "@distilled.cloud/x/ads/ads";
import * as XAdsCredentials from "@distilled.cloud/x/ads/Credentials";
import * as XAdsOAuth1a from "@distilled.cloud/x/ads/OAuth1a";
import * as XAdsRetry from "@distilled.cloud/x/ads/Retry";
import { microsToMinorUnits, minorUnitsToMicros } from "@peal/shared/Ads";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { pipe } from "effect/Function";
import * as HttpClient from "effect/http/HttpClient";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { AdNetworkAdapter } from "./AdAdapter.ts";
import {
  AdAdapterError,
  classifyAdAdapterError,
  formatAdMinorUnits,
  normalizeAdCurrency,
  parseProposedDailyBudgetCents,
  recordAdAdapterErrorMetric,
  requireAdCurrency,
  requireApprovedCurrentBudget,
  requireRolledBack,
  requireRollbackWithinLimit,
  runAdDistilled,
  runningBudgetsOf,
} from "./AdAdapter.ts";

export const X_ADS_BASE = XAdsCredentials.DEFAULT_API_BASE_URL;
export const X_ADS_OAUTH1A_SUNSET_ISO = "2027-03-31";

/**
 * Signs an X Ads API v12 OAuth 1.0a request using `@distilled.cloud/x/ads/OAuth1a`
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
    }).pipe(Effect.mapError((error) => classifyAdAdapterError("x", error)));
  });

const featureDisabledError = () =>
  new AdAdapterError({
    kind: "invalid_request",
    network: "x",
    reason: `FEATURE_DISABLED: X Ads API v12 is disabled via X_ADS_ENABLED=false (OAuth 1.0a sunsets ${X_ADS_OAUTH1A_SUNSET_ISO}). Set X_ADS_ENABLED=true with approved X Ads partner credentials to enable.`,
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

const HOUR_MS = 3_600_000;
const SEVEN_DAYS_MS = 7 * 24 * HOUR_MS;
const X_ADS_STATS_BATCH_SIZE = 20;
/** X takes one placement per request, and bills takeovers under the last two only. */
const X_ADS_STATS_PLACEMENTS = ["ALL_ON_TWITTER", "SPOTLIGHT", "TREND"] as const;

const formatWholeHourIso = (epochMs: number): string => {
  const roundedMs = Math.floor(epochMs / HOUR_MS) * HOUR_MS;

  return DateTime.formatIso(DateTime.makeUnsafe(roundedMs)).replace(/\.\d{3}Z$/u, "Z");
};

interface XStatsWindow {
  readonly endTime: string;
  readonly startTime: string;
}

/** The UTC month so far, whole and in the 7-day chunks X Ads sync `/stats` accepts. */
const buildUtcMonthWindow = (
  nowMs: number,
): XStatsWindow & { readonly chunks: readonly XStatsWindow[] } => {
  const parts = DateTime.toPartsUtc(DateTime.makeUnsafe(nowMs));
  const monthStartMs = Date.UTC(parts.year, parts.month - 1, 1, 0, 0, 0, 0);
  const ceilHourMs = Math.ceil(nowMs / HOUR_MS) * HOUR_MS;
  const endMs = Math.max(monthStartMs + HOUR_MS, ceilHourMs);

  const chunks: XStatsWindow[] = [];
  for (let cursor = monthStartMs; cursor < endMs; cursor += SEVEN_DAYS_MS) {
    const chunkEnd = Math.min(cursor + SEVEN_DAYS_MS, endMs);
    chunks.push({
      endTime: formatWholeHourIso(chunkEnd),
      startTime: formatWholeHourIso(cursor),
    });
  }

  return {
    chunks,
    endTime: formatWholeHourIso(endMs),
    startTime: formatWholeHourIso(monthStartMs),
  };
};

/**
 * X allows 250 `/stats` calls in 15 minutes, so ask only about the campaigns, placements and weeks
 * it lists as active.
 */
const planXStatsRequests = (
  active: readonly ListActiveEntitiesResponseDataItem[],
  windows: readonly XStatsWindow[],
) =>
  windows.flatMap(({ endTime, startTime }) =>
    X_ADS_STATS_PLACEMENTS.flatMap((placement) => {
      const ids = pipe(
        active,
        Array.filter(
          (entity) =>
            (entity.placements ?? []).includes(placement) &&
            (entity.activity_start_time ?? startTime) < endTime &&
            (entity.activity_end_time ?? endTime) >= startTime,
        ),
        Array.map((entity) => entity.entity_id),
        Array.filter(Predicate.isNotUndefined),
      );

      return Array.chunksOf(ids, X_ADS_STATS_BATCH_SIZE).map((entityIds) => ({
        end_time: endTime,
        entity_ids: entityIds,
        placement,
        start_time: startTime,
      }));
    }),
  );

/**
 * Conditional X Ads API `v12` adapter powered by Effect-native `@distilled.cloud/x/ads`:
 * - Fails closed (`FEATURE_DISABLED`) when `X_ADS_ENABLED=false` or when `X_ADS_CONSUMER_KEY`/`X_ADS_CONSUMER_SECRET` are missing
 * - Uses `@distilled.cloud/x/ads` (`listFundingInstruments`, `createCampaign`, `getCampaign`,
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

  const readXDailyBudget = (
    credsLayer: Effect.Success<ReturnType<typeof buildCredentialsLayer>>,
    {
      accountId,
      campaignId,
      currency,
    }: { readonly accountId: string; readonly campaignId: string; readonly currency: string },
  ) =>
    runAdDistilled(
      "x",
      credsLayer,
      httpClient,
      getCampaign({ account_id: accountId, campaign_id: campaignId }),
    ).pipe(
      Effect.map((campaign) => {
        const micros = campaign.data?.daily_budget_amount_local_micro ?? 0;

        return {
          active: campaign.data?.entity_status === "ACTIVE",
          budgetRef: campaign.data?.id ?? campaignId,
          dailyBudgetCents: micros > 0 ? microsToMinorUnits(micros, currency) : null,
        };
      }),
    );

  /** Reads a campaign back after a rollback, and refuses one that isn't what it was to be. */
  const verifyRolledBack = Effect.fnUntraced(function* (
    credsLayer: Effect.Success<ReturnType<typeof buildCredentialsLayer>>,
    {
      accountId,
      campaignId,
      expected,
    }: {
      readonly accountId: string;
      readonly campaignId: string;
      readonly expected:
        | { readonly dailyBudgetMicros: number }
        | { readonly status: "ACTIVE" | "PAUSED" };
    },
  ) {
    const { data: campaign } = yield* runAdDistilled(
      "x",
      credsLayer,
      httpClient,
      getCampaign({ account_id: accountId, campaign_id: campaignId }),
    );
    const [expectedValue, liveValue] =
      "status" in expected
        ? [expected.status, campaign?.entity_status ?? ""]
        : [
            String(expected.dailyBudgetMicros),
            String(campaign?.daily_budget_amount_local_micro ?? ""),
          ];

    return yield* requireRolledBack("x", {
      expectedValue,
      isRestored: liveValue === expectedValue,
      liveValue,
    });
  });

  const resolveFundingInstrumentId = (
    credsLayer: Effect.Success<ReturnType<typeof buildCredentialsLayer>>,
    {
      accountId,
      fallbackTargetRef,
    }: { readonly accountId: string; readonly fallbackTargetRef: string },
  ) =>
    Effect.gen(function* () {
      const fundingRes = yield* runAdDistilled(
        "x",
        credsLayer,
        httpClient,
        listFundingInstruments({ account_id: accountId }).pipe(XAdsRetry.none),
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
    {
      input,
      accountId,
      currency,
    }: {
      readonly input: Parameters<AdNetworkAdapter["applyAndVerify"]>[0];
      readonly accountId: string;
      readonly currency: string;
    },
  ) =>
    Effect.gen(function* () {
      const budgetMinor = yield* parseProposedDailyBudgetCents(
        "x",
        input.proposedDailyBudgetCents,
        input.proposedValue,
      );
      const budgetMicros = minorUnitsToMicros(budgetMinor, currency);
      const fundingInstrumentId = yield* resolveFundingInstrumentId(credsLayer, {
        accountId,
        fallbackTargetRef: input.targetRef,
      });

      const created = yield* runAdDistilled(
        "x",
        credsLayer,
        httpClient,
        createCampaign({
          account_id: accountId,
          daily_budget_amount_local_micro: budgetMicros,
          entity_status: "PAUSED",
          funding_instrument_id: fundingInstrumentId,
          name: input.proposedValue,
        }).pipe(XAdsRetry.none),
      );

      const campaignId = created.data?.id;
      if (campaignId === undefined || campaignId.length === 0) {
        return yield* new AdAdapterError({
          kind: "unknown",
          network: "x",
          reason: "X Ads campaign creation returned no campaign id",
        });
      }

      const verified = yield* runAdDistilled(
        "x",
        credsLayer,
        httpClient,
        getCampaign({
          account_id: accountId,
          campaign_id: campaignId,
        }).pipe(XAdsRetry.none),
      );

      return {
        liveVerifiedValue: `${verified.data?.id ?? campaignId}:${verified.data?.entity_status ?? created.data?.entity_status ?? "PAUSED"}`,
        previousValueSnapshot: `delete:${campaignId}`,
      };
    });

  const updateXCampaignBudget = (
    credsLayer: Effect.Success<ReturnType<typeof buildCredentialsLayer>>,
    {
      input,
      accountId,
      currency,
      beforeMicros,
    }: {
      readonly input: Parameters<AdNetworkAdapter["applyAndVerify"]>[0];
      readonly accountId: string;
      readonly currency: string;
      readonly beforeMicros: number;
    },
  ) =>
    Effect.gen(function* () {
      const campId = input.targetRef;
      const prevMinor = yield* requireApprovedCurrentBudget(
        "x",
        microsToMinorUnits(beforeMicros, currency),
        input,
        currency,
      );
      const nextMinor = yield* parseProposedDailyBudgetCents(
        "x",
        input.proposedDailyBudgetCents,
        input.proposedValue,
      );
      const nextMicros = minorUnitsToMicros(nextMinor, currency);

      yield* runAdDistilled(
        "x",
        credsLayer,
        httpClient,
        updateCampaign({
          account_id: accountId,
          campaign_id: campId,
          daily_budget_amount_local_micro: nextMicros,
        }).pipe(XAdsRetry.none),
      );

      const after = yield* runAdDistilled(
        "x",
        credsLayer,
        httpClient,
        getCampaign({
          account_id: accountId,
          campaign_id: campId,
        }).pipe(XAdsRetry.none),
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
    beforeMicros: number | undefined,
    prevStatus: string,
  ) =>
    Effect.gen(function* () {
      // Verify live daily budget before resuming so a hidden high-budget campaign cannot bypass caps.
      if (input.kind === "resumeCampaign" && input.proposedDailyBudgetCents !== undefined) {
        const currency = yield* requireAdCurrency("x", input.credentials.currency);
        // Without a budget of its own, the campaign spends what its line items are set to.
        if (beforeMicros === undefined || !(beforeMicros > 0)) {
          return yield* new AdAdapterError({
            kind: "invalid_request",
            network: "x",
            reason: `Refusing to resume X campaign "${input.targetRef}": could not verify live daily budget against approved cap`,
          });
        }
        const liveBudgetMinor = microsToMinorUnits(beforeMicros, currency);
        if (liveBudgetMinor > input.proposedDailyBudgetCents) {
          return yield* new AdAdapterError({
            kind: "invalid_request",
            network: "x",
            reason: `Refusing to resume X campaign: live daily budget (${formatAdMinorUnits(liveBudgetMinor, currency)}) exceeds approved budget (${formatAdMinorUnits(input.proposedDailyBudgetCents, currency)})`,
          });
        }
      }

      const campId = input.targetRef;
      const nextStatus = input.kind === "pauseCampaign" ? "PAUSED" : "ACTIVE";

      yield* runAdDistilled(
        "x",
        credsLayer,
        httpClient,
        updateCampaign({
          account_id: accountId,
          campaign_id: campId,
          entity_status: nextStatus,
        }).pipe(XAdsRetry.none),
      );

      const after = yield* runAdDistilled(
        "x",
        credsLayer,
        httpClient,
        getCampaign({
          account_id: accountId,
          campaign_id: campId,
        }),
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

  const accumulateXCampaignMetrics = (
    target: Map<
      string,
      {
        readonly billedMicros: number;
        readonly clicks: number;
        readonly impressions: number;
      }
    >,
    rows: readonly {
      readonly id?: string | undefined;
      readonly id_data?: readonly { readonly metrics?: unknown }[] | undefined;
    }[],
  ): void => {
    for (const row of rows) {
      if (row.id === undefined || row.id.length === 0) {
        continue;
      }
      const totals = sumXStatBuckets(row.id_data ?? []);
      const prev = target.get(row.id);
      target.set(row.id, {
        billedMicros: (prev?.billedMicros ?? 0) + totals.billedMicros,
        clicks: (prev?.clicks ?? 0) + Math.trunc(totals.clicks),
        impressions: (prev?.impressions ?? 0) + Math.trunc(totals.impressions),
      });
    }
  };

  const sumXStatBuckets = (buckets: readonly { readonly metrics?: unknown }[]) => {
    let clicks = 0;
    let impressions = 0;
    let billedMicros = 0;

    for (const bucket of buckets) {
      const maybeMetrics = Schema.decodeUnknownOption(XAdsMetricBucketSchema)(bucket.metrics);
      if (maybeMetrics._tag === "None") {
        continue;
      }
      const metrics = maybeMetrics.value;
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

      if (input.kind === "addNegativeKeyword" || input.kind === "boostOrganicPost") {
        return yield* new AdAdapterError({
          kind: "invalid_request",
          network: "x",
          reason: `X Ads adapter does not support kind "${input.kind}"`,
        });
      }

      if (input.kind === "createPausedCampaign") {
        const currency = yield* requireAdCurrency("x", input.credentials.currency);
        return yield* createPausedXCampaign(credsLayer, { input, accountId, currency });
      }

      const before = yield* getCampaign({
        account_id: accountId,
        campaign_id: input.targetRef,
      }).pipe(
        Effect.provide(credsLayer),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((error) => classifyAdAdapterError("x", error)),
      );

      if (input.kind === "updateBudget") {
        const currency = yield* requireAdCurrency("x", input.credentials.currency);
        return yield* updateXCampaignBudget(credsLayer, {
          input,
          accountId,
          currency,
          beforeMicros: before.data?.daily_budget_amount_local_micro ?? 0,
        });
      }

      return yield* updateXCampaignStatus(
        credsLayer,
        input,
        accountId,
        before.data?.daily_budget_amount_local_micro,
        before.data?.entity_status ?? "PAUSED",
      );
    }, Effect.tapError(recordAdAdapterErrorMetric)),

    fetchRunningBudgets: Effect.fn(function* (credentials) {
      const credsLayer = yield* buildCredentialsLayer(credentials.accessToken);
      const currency = yield* requireAdCurrency("x", credentials.currency);
      const request = { account_id: credentials.externalAccountId, count: 1000 };
      const [campaignPages, lineItemPages] = yield* Effect.all(
        [
          Stream.runCollect(listCampaigns.pages(request)),
          Stream.runCollect(listLineItems.pages(request)),
        ],
        { concurrency: 2 },
      ).pipe(
        Effect.provide(credsLayer),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((error) => classifyAdAdapterError("x", error)),
      );
      const campaigns = campaignPages
        .flatMap((page) => page.data ?? [])
        .filter((campaign) => campaign.entity_status === "ACTIVE")
        .map((campaign) => ({
          dailyBudgetCents: microsToMinorUnits(
            campaign.daily_budget_amount_local_micro ?? 0,
            currency,
          ),
          targetRef: campaign.id ?? "unknown",
        }));
      // A campaign without a daily budget of its own spends the ones of its line items.
      const budgetedByLineItem = new Set(
        campaigns
          .filter((campaign) => campaign.dailyBudgetCents === 0)
          .map((campaign) => campaign.targetRef),
      );
      const lineItems = lineItemPages
        .flatMap((page) => page.data ?? [])
        .filter(
          (lineItem) =>
            lineItem.entity_status === "ACTIVE" &&
            budgetedByLineItem.has(lineItem.campaign_id ?? "unknown"),
        )
        .map((lineItem) => ({
          dailyBudgetCents: microsToMinorUnits(
            lineItem.daily_budget_amount_local_micro ?? 0,
            currency,
          ),
          targetRef: lineItem.campaign_id ?? "unknown",
        }));

      return runningBudgetsOf([...campaigns, ...lineItems]);
    }, Effect.tapError(recordAdAdapterErrorMetric)),

    fetchAccountCurrency: Effect.fn(function* (credentials) {
      const credsLayer = yield* buildCredentialsLayer(credentials.accessToken);
      const accountId = credentials.externalAccountId;
      const fundingRes = yield* runAdDistilled(
        "x",
        credsLayer,
        httpClient,
        listFundingInstruments({ account_id: accountId }).pipe(XAdsRetry.none),
      );

      for (const fi of fundingRes.data ?? []) {
        const found = normalizeAdCurrency(fi.currency);
        if (found !== undefined) {
          return found;
        }
      }

      const listRes = yield* runAdDistilled(
        "x",
        credsLayer,
        httpClient,
        listCampaigns({ account_id: accountId, count: 1 }).pipe(XAdsRetry.none),
      );

      return normalizeAdCurrency(listRes.data?.[0]?.currency) ?? null;
    }, Effect.tapError(recordAdAdapterErrorMetric)),

    fetchCampaignSnapshots: Effect.fn(function* ({
      attributionWindow,
      conversionAction,
      credentials,
    }) {
      const credsLayer = yield* buildCredentialsLayer(credentials.accessToken);
      const currency = yield* requireAdCurrency("x", credentials.currency);
      const accountId = credentials.externalAccountId;

      const pages = yield* listCampaigns
        .pages({
          account_id: accountId,
          count: 1000,
          // What a campaign spent before it was deleted still counts for this month.
          with_deleted: true,
        })
        .pipe(
          Stream.runCollect,
          Effect.provide(credsLayer),
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.mapError((error) => classifyAdAdapterError("x", error)),
        );

      const campaigns = pages
        .flatMap((page) => page.data ?? [])
        .filter(
          (camp): camp is typeof camp & { readonly id: string } =>
            camp.id !== undefined && camp.id.length > 0,
        );

      const rawTotalsByCampaignId = new Map<
        string,
        {
          readonly billedMicros: number;
          readonly clicks: number;
          readonly impressions: number;
        }
      >();

      if (Array.isReadonlyArrayNonEmpty(campaigns)) {
        const nowMs = yield* Clock.currentTimeMillis;
        const month = buildUtcMonthWindow(nowMs);
        // X lists changes by when it recorded them, and this month's cannot be older than the month,
        // so this covers everything billed since it began.
        const active = yield* runAdDistilled(
          "x",
          credsLayer,
          httpClient,
          listActiveEntities({
            account_id: accountId,
            end_time: month.endTime,
            entity: "CAMPAIGN",
            start_time: month.startTime,
          }).pipe(XAdsRetry.none),
        );

        for (const request of planXStatsRequests(active.data ?? [], month.chunks)) {
          const statsRes = yield* runAdDistilled(
            "x",
            credsLayer,
            httpClient,
            getStats({
              ...request,
              account_id: accountId,
              entity: "CAMPAIGN",
              granularity: "TOTAL",
              metric_groups: ["ENGAGEMENT", "BILLING"],
            }).pipe(XAdsRetry.none),
          );

          accumulateXCampaignMetrics(rawTotalsByCampaignId, statsRes.data ?? []);
        }
      }

      return campaigns.flatMap((camp) => {
        const totals = rawTotalsByCampaignId.get(camp.id);
        if (camp.deleted === true && (totals?.billedMicros ?? 0) === 0) {
          return [];
        }

        return {
          attributionWindow,
          campaignName: camp.name ?? camp.id,
          clicks: totals?.clicks ?? 0,
          conversionAction,
          conversionValueUsdCents: null,
          conversions: 0,
          currency,
          externalCampaignId: camp.id,
          impressions: totals?.impressions ?? 0,
          network: "x" as const,
          spendUsdCents:
            totals !== undefined ? microsToMinorUnits(totals.billedMicros, currency) : 0,
        };
      });
    }, Effect.tapError(recordAdAdapterErrorMetric)),

    network: "x",

    readCampaignBudget: Effect.fn(function* ({ credentials, targetRef }) {
      const credsLayer = yield* buildCredentialsLayer(credentials.accessToken);
      const currency = yield* requireAdCurrency("x", credentials.currency);

      return yield* readXDailyBudget(credsLayer, {
        accountId: credentials.externalAccountId,
        campaignId: targetRef,
        currency,
      });
    }, Effect.tapError(recordAdAdapterErrorMetric)),

    rollbackChange: Effect.fn(function* (input) {
      const credsLayer = yield* buildCredentialsLayer(input.credentials.accessToken);
      const accountId = input.credentials.externalAccountId;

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
          Effect.mapError((error) => classifyAdAdapterError("x", error)),
        );

        // X only pauses it: a deleted campaign can't be brought back.
        return yield* verifyRolledBack(credsLayer, {
          accountId,
          campaignId: createdId,
          expected: { status: "PAUSED" },
        });
      }

      const campId = input.targetRef;
      if (/^\d+$/u.test(input.previousValueSnapshot)) {
        const currency = yield* requireAdCurrency("x", input.credentials.currency);
        const prevMinor = Number.parseInt(input.previousValueSnapshot, 10);
        const prevMicros = minorUnitsToMicros(prevMinor, currency);
        yield* requireRollbackWithinLimit("x", {
          restoredDailyBudgetCents: prevMinor,
          maxDailyBudgetCents: input.maxDailyBudgetCents,
          currency,
        });

        yield* updateCampaign({
          account_id: accountId,
          campaign_id: campId,
          daily_budget_amount_local_micro: prevMicros,
        }).pipe(
          Effect.provide(credsLayer),
          XAdsRetry.none,
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.mapError((error) => classifyAdAdapterError("x", error)),
        );

        return yield* verifyRolledBack(credsLayer, {
          accountId,
          campaignId: campId,
          expected: { dailyBudgetMicros: prevMicros },
        });
      }

      if (input.previousValueSnapshot === "ACTIVE" || input.previousValueSnapshot === "PAUSED") {
        if (input.previousValueSnapshot === "ACTIVE" && input.maxDailyBudgetCents !== undefined) {
          const currency = yield* requireAdCurrency("x", input.credentials.currency);
          const campaign = yield* readXDailyBudget(credsLayer, {
            accountId,
            campaignId: campId,
            currency,
          });
          yield* requireRollbackWithinLimit("x", {
            restoredDailyBudgetCents: campaign.dailyBudgetCents,
            maxDailyBudgetCents: input.maxDailyBudgetCents,
            currency,
          });
        }
        yield* updateCampaign({
          account_id: accountId,
          campaign_id: campId,
          entity_status: input.previousValueSnapshot,
        }).pipe(
          Effect.provide(credsLayer),
          XAdsRetry.none,
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.mapError((error) => classifyAdAdapterError("x", error)),
        );

        return yield* verifyRolledBack(credsLayer, {
          accountId,
          campaignId: campId,
          expected: { status: input.previousValueSnapshot },
        });
      }

      return yield* new AdAdapterError({
        kind: "invalid_request",
        network: "x",
        reason: `Unsupported X Ads rollback snapshot "${input.previousValueSnapshot}"`,
      });
    }, Effect.tapError(recordAdAdapterErrorMetric)),
  };
};
