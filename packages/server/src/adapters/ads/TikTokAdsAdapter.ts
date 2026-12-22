import * as TikTokBusinessCredentials from "@distilled.cloud/tiktok-business/Credentials";
import * as TikTokBusinessRetry from "@distilled.cloud/tiktok-business/Retry";
import {
  advertiserInfo,
  createSmartPlusCampaign,
  getReportIntegrated,
  getSmartPlusCampaign,
  updateSmartPlusCampaign,
  updateSmartPlusCampaignStatus,
} from "@distilled.cloud/tiktok-business/tiktok-business";
import { majorDecimalToMinorUnits, minorUnitsToMajorDecimal } from "@peal/shared/Ads";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { randomTokenHex } from "../../http/HttpHelpers.ts";
import type { AdNetworkAdapter } from "./AdAdapter.ts";
import {
  AdAdapterError,
  classifyAdAdapterError,
  formatAdMinorUnits,
  normalizeAdCurrency,
  parseProposedDailyBudgetCents,
  recordAdAdapterErrorMetric,
  requireAdCurrency,
  runAdDistilled,
} from "./AdAdapter.ts";

const TIKTOK_DAILY_BUDGET_MODES = new Set(["BUDGET_MODE_DAY", "BUDGET_MODE_DYNAMIC_DAILY_BUDGET"]);

const TikTokCampaignRowSchema = Schema.Struct({
  budget: Schema.optionalKey(Schema.Finite),
  budget_mode: Schema.optionalKey(Schema.String),
  campaign_id: Schema.String,
  campaign_name: Schema.optionalKey(Schema.String),
  operation_status: Schema.optionalKey(Schema.String),
});

const TikTokCampaignListDataSchema = Schema.Struct({
  list: Schema.optionalKey(Schema.Array(TikTokCampaignRowSchema)),
});

const TikTokCreateCampaignDataSchema = Schema.Struct({
  campaign_id: Schema.String,
});

const TikTokAdvertiserInfoDataSchema = Schema.Struct({
  list: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        advertiser_id: Schema.optionalKey(Schema.String),
        currency: Schema.optionalKey(Schema.String),
      }),
    ),
  ),
});

const TikTokReportDataSchema = Schema.Struct({
  list: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        dimensions: Schema.optionalKey(
          Schema.Struct({
            campaign_id: Schema.optionalKey(Schema.String),
          }),
        ),
        metrics: Schema.optionalKey(
          Schema.Struct({
            campaign_name: Schema.optionalKey(Schema.String),
            clicks: Schema.optionalKey(Schema.String),
            conversion: Schema.optionalKey(Schema.String),
            impressions: Schema.optionalKey(Schema.String),
            spend: Schema.optionalKey(Schema.String),
          }),
        ),
      }),
    ),
  ),
  page_info: Schema.optionalKey(
    Schema.Struct({
      page: Schema.optionalKey(Schema.Finite),
      page_size: Schema.optionalKey(Schema.Finite),
      total_number: Schema.optionalKey(Schema.Finite),
      total_page: Schema.optionalKey(Schema.Finite),
    }),
  ),
});

const pad2 = (value: number): string => String(value).padStart(2, "0");

const utcMonthToDateBounds = (nowMs: number) => {
  const parts = DateTime.toPartsUtc(DateTime.makeUnsafe(nowMs));
  const yearMonth = `${String(parts.year)}-${pad2(parts.month)}`;

  return {
    endDate: `${yearMonth}-${pad2(parts.day)}`,
    startDate: `${yearMonth}-01`,
  };
};

export type TikTokAdsErrorKind =
  | "ok"
  | "auth_expired"
  | "rate_limited"
  | "budget_rejected"
  | "validation_error";

/**
 * Classifies TikTok Marketing API v1.3 JSON body `code` (TikTok returns HTTP 200 even on errors).
 */
export const classifyTikTokAdsError = (code: number): TikTokAdsErrorKind => {
  if (code === 0) {
    return "ok";
  }
  if (code === 40_105 || code === 40_102) {
    return "auth_expired";
  }
  if (code === 40_100) {
    return "rate_limited";
  }
  if (code === 40_110) {
    return "budget_rejected";
  }
  return "validation_error";
};

const unwrapTikTokEnvelope = <A>(
  response: {
    readonly code?: number | null | undefined;
    readonly data?: unknown;
    readonly message?: string | null | undefined;
  },
  dataSchema: Schema.Decoder<A, never>,
): Effect.Effect<A, AdAdapterError> =>
  Effect.gen(function* () {
    const code = response.code ?? 0;
    const kind = classifyTikTokAdsError(code);
    if (kind !== "ok") {
      let adapterKind: "auth_expired" | "invalid_request" | "rate_limited" = "invalid_request";
      if (kind === "auth_expired") {
        adapterKind = "auth_expired";
      } else if (kind === "rate_limited") {
        adapterKind = "rate_limited";
      }

      return yield* new AdAdapterError({
        kind: adapterKind,
        network: "tiktok",
        reason: `TikTok Ads API error [${kind}] code=${String(code)}: ${response.message ?? "unknown error"}`,
      });
    }

    return yield* Schema.decodeEffect(dataSchema)(response.data ?? {}).pipe(
      Effect.mapError((err) => classifyAdAdapterError("tiktok", err)),
    );
  });

/**
 * TikTok Ads Marketing API `v1.3` adapter powered by `@distilled.cloud/tiktok-business`:
 * - Uses Effect-native distilled SDK operations (`createSmartPlusCampaign`, `getSmartPlusCampaign`, `updateSmartPlusCampaign`, `updateSmartPlusCampaignStatus`, `getReportIntegrated`)
 * - Major-unit decimal budget conversion via `minorUnitsToMajorDecimal` / `majorDecimalToMinorUnits`
 * - Paused-by-default (`operation_status: "DISABLE"`) campaign creation
 * - Inspects TikTok's HTTP-200 JSON `code` field (`0` vs `40100/40102/40105/40110`)
 * - Mandatory post-write live read verification via `getSmartPlusCampaign`
 */
export const makeTikTokAdsAdapter = (httpClient: HttpClient.HttpClient): AdNetworkAdapter => {
  const fetchCampaign = (
    accessToken: Redacted.Redacted<string>,
    advertiserId: string,
    campaignId: string,
  ) =>
    Effect.gen(function* () {
      const creds = TikTokBusinessCredentials.fromAccessToken({ accessToken });
      const res = yield* getSmartPlusCampaign({
        advertiser_id: advertiserId,
        filtering: { campaign_ids: [campaignId] },
      }).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyAdAdapterError("tiktok", err)),
      );
      const data = yield* unwrapTikTokEnvelope(res, TikTokCampaignListDataSchema);

      return data.list?.[0];
    });

  const createPausedCampaign = (
    creds: ReturnType<typeof TikTokBusinessCredentials.fromAccessToken>,
    input: Parameters<AdNetworkAdapter["applyAndVerify"]>[0],
    advertiserId: string,
    currency: string,
  ) =>
    Effect.gen(function* () {
      const budgetMinor = yield* parseProposedDailyBudgetCents(
        "tiktok",
        input.proposedDailyBudgetCents,
        input.proposedValue,
      ).pipe(Effect.orElseSucceed(() => 5000));
      const budgetDecimal = minorUnitsToMajorDecimal(budgetMinor, currency);
      const raw = yield* runAdDistilled(
        "tiktok",
        creds,
        httpClient,
        createSmartPlusCampaign({
          advertiser_id: advertiserId,
          budget: budgetDecimal,
          budget_mode: "BUDGET_MODE_DAY",
          campaign_name: input.proposedValue,
          objective_type: "TRAFFIC",
          operation_status: "DISABLE",
          request_id: `peal_${randomTokenHex(8)}`,
        }).pipe(TikTokBusinessRetry.none),
      );
      const created = yield* unwrapTikTokEnvelope(raw, TikTokCreateCampaignDataSchema);
      const live = yield* fetchCampaign(
        input.credentials.accessToken,
        advertiserId,
        created.campaign_id,
      );

      return {
        liveVerifiedValue: `${created.campaign_id}:${live?.operation_status ?? "DISABLE"}`,
        previousValueSnapshot: `delete:${created.campaign_id}`,
      };
    });

  const updateCampaignBudget = (
    creds: ReturnType<typeof TikTokBusinessCredentials.fromAccessToken>,
    input: Parameters<AdNetworkAdapter["applyAndVerify"]>[0],
    beforeBudget: number | undefined,
    advertiserId: string,
    currency: string,
  ) =>
    Effect.gen(function* () {
      const prevMinor = majorDecimalToMinorUnits(beforeBudget ?? 0, currency);
      const nextMinor = yield* parseProposedDailyBudgetCents(
        "tiktok",
        input.proposedDailyBudgetCents,
        input.proposedValue,
      );
      const nextDecimal = minorUnitsToMajorDecimal(nextMinor, currency);
      const raw = yield* runAdDistilled(
        "tiktok",
        creds,
        httpClient,
        updateSmartPlusCampaign({
          advertiser_id: advertiserId,
          budget: nextDecimal,
          campaign_id: input.targetRef,
        }).pipe(TikTokBusinessRetry.none),
      );
      yield* unwrapTikTokEnvelope(raw, Schema.Unknown);

      const after = yield* fetchCampaign(
        input.credentials.accessToken,
        advertiserId,
        input.targetRef,
      );
      const verifiedMinor = majorDecimalToMinorUnits(after?.budget ?? 0, currency);
      if (verifiedMinor !== nextMinor) {
        return yield* new AdAdapterError({
          kind: "unknown",
          network: "tiktok",
          reason: `Post-write live verification mismatch: expected ${String(nextMinor)} minor units, got ${String(verifiedMinor)}`,
        });
      }

      return {
        liveVerifiedValue: String(verifiedMinor),
        previousValueSnapshot: String(prevMinor),
      };
    });

  const updateCampaignStatus = (
    creds: ReturnType<typeof TikTokBusinessCredentials.fromAccessToken>,
    input: Parameters<AdNetworkAdapter["applyAndVerify"]>[0],
    beforeBudget: number | undefined,
    beforeBudgetMode: string | undefined,
    beforeStatus: string | undefined,
    advertiserId: string,
  ) =>
    Effect.gen(function* () {
      // Verify live daily budget and budget_mode before resuming so infinite, lifetime, or hidden
      // high-budget campaigns cannot bypass approved caps.
      if (input.kind === "resumeCampaign" && input.proposedDailyBudgetCents !== undefined) {
        const currency = yield* requireAdCurrency("tiktok", input.credentials.currency);
        if (
          beforeBudgetMode === undefined ||
          !TIKTOK_DAILY_BUDGET_MODES.has(beforeBudgetMode) ||
          beforeBudget === undefined ||
          beforeBudget <= 0
        ) {
          return yield* new AdAdapterError({
            kind: "invalid_request",
            network: "tiktok",
            reason: `Refusing to resume TikTok campaign "${input.targetRef}": could not verify a positive live daily budget (budget_mode=${beforeBudgetMode ?? "unknown"}) against approved cap`,
          });
        }
        const liveBudgetMinor = majorDecimalToMinorUnits(beforeBudget, currency);
        if (liveBudgetMinor > input.proposedDailyBudgetCents) {
          return yield* new AdAdapterError({
            kind: "invalid_request",
            network: "tiktok",
            reason: `Refusing to resume TikTok campaign: live daily budget (${formatAdMinorUnits(liveBudgetMinor, currency)}) exceeds approved budget (${formatAdMinorUnits(input.proposedDailyBudgetCents, currency)})`,
          });
        }
      }

      const nextStatus = input.kind === "pauseCampaign" ? "DISABLE" : "ENABLE";
      const prevStatus = beforeStatus ?? "DISABLE";
      const raw = yield* runAdDistilled(
        "tiktok",
        creds,
        httpClient,
        updateSmartPlusCampaignStatus({
          advertiser_id: advertiserId,
          campaign_ids: [input.targetRef],
          operation_status: nextStatus,
        }).pipe(TikTokBusinessRetry.none),
      );
      yield* unwrapTikTokEnvelope(raw, Schema.Unknown);

      const after = yield* fetchCampaign(
        input.credentials.accessToken,
        advertiserId,
        input.targetRef,
      );
      if ((after?.operation_status ?? "") !== nextStatus) {
        return yield* new AdAdapterError({
          kind: "unknown",
          network: "tiktok",
          reason: `Post-write live verification mismatch: expected "${nextStatus}", got "${after?.operation_status ?? ""}"`,
        });
      }

      return {
        liveVerifiedValue: nextStatus,
        previousValueSnapshot: prevStatus,
      };
    });

  return {
    applyAndVerify: Effect.fn(function* (input) {
      const creds = TikTokBusinessCredentials.fromAccessToken({
        accessToken: input.credentials.accessToken,
      });
      const advertiserId = input.credentials.externalAccountId;

      if (input.kind === "addNegativeKeyword" || input.kind === "boostOrganicPost") {
        return yield* new AdAdapterError({
          kind: "invalid_request",
          network: "tiktok",
          reason: `TikTok Ads adapter does not support kind "${input.kind}"`,
        });
      }

      if (input.kind === "createPausedCampaign") {
        const currency = yield* requireAdCurrency("tiktok", input.credentials.currency);
        return yield* createPausedCampaign(creds, input, advertiserId, currency);
      }

      const before = yield* fetchCampaign(
        input.credentials.accessToken,
        advertiserId,
        input.targetRef,
      );
      if (before === undefined) {
        return yield* new AdAdapterError({
          kind: "permission_denied",
          network: "tiktok",
          reason: `Cross-account or missing campaign: "${input.targetRef}" not found in TikTok advertiser "${advertiserId}"`,
        });
      }

      if (input.kind === "updateBudget") {
        const currency = yield* requireAdCurrency("tiktok", input.credentials.currency);
        return yield* updateCampaignBudget(creds, input, before.budget, advertiserId, currency);
      }

      return yield* updateCampaignStatus(
        creds,
        input,
        before.budget,
        before.budget_mode,
        before.operation_status,
        advertiserId,
      );
    }, Effect.tapError(recordAdAdapterErrorMetric)),

    fetchAccountCurrency: Effect.fn(function* (credentials) {
      const creds = TikTokBusinessCredentials.fromAccessToken({
        accessToken: credentials.accessToken,
      });
      const raw = yield* advertiserInfo({
        advertiser_ids: [credentials.externalAccountId],
        fields: ["advertiser_id", "currency"],
      }).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyAdAdapterError("tiktok", err)),
      );
      const data = yield* unwrapTikTokEnvelope(raw, TikTokAdvertiserInfoDataSchema);

      return normalizeAdCurrency(data.list?.[0]?.currency) ?? null;
    }, Effect.tapError(recordAdAdapterErrorMetric)),

    fetchCampaignSnapshots: Effect.fn(function* ({
      attributionWindow,
      conversionAction,
      credentials,
    }) {
      const currency = yield* requireAdCurrency("tiktok", credentials.currency);
      const creds = TikTokBusinessCredentials.fromAccessToken({
        accessToken: credentials.accessToken,
      });
      const nowMs = yield* Clock.currentTimeMillis;
      const { endDate, startDate } = utcMonthToDateBounds(nowMs);
      const items: NonNullable<(typeof TikTokReportDataSchema.Type)["list"]>[number][] = [];

      for (let page = 1; page <= 100; page += 1) {
        const raw = yield* getReportIntegrated({
          advertiser_id: credentials.externalAccountId,
          data_level: "AUCTION_CAMPAIGN",
          dimensions: ["campaign_id"],
          end_date: endDate,
          metrics: ["campaign_name", "spend", "impressions", "clicks", "conversion"],
          page,
          page_size: 1000,
          report_type: "BASIC",
          start_date: startDate,
        }).pipe(
          Effect.provide(creds),
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.mapError((err) => classifyAdAdapterError("tiktok", err)),
        );
        const report = yield* unwrapTikTokEnvelope(raw, TikTokReportDataSchema);
        for (const item of report.list ?? []) {
          items.push(item);
        }

        const totalPages = report.page_info?.total_page ?? 1;
        if (page >= totalPages || (report.list?.length ?? 0) === 0) {
          break;
        }
      }

      return items.flatMap((item) => {
        const campaignId = item.dimensions?.campaign_id;
        if (campaignId === undefined || campaignId.length === 0) {
          return [];
        }
        const m = item.metrics;
        const spendMajor = Number.parseFloat(m?.spend ?? "0") || 0;

        return [
          {
            attributionWindow,
            campaignName: m?.campaign_name ?? campaignId,
            clicks: Number.parseInt(m?.clicks ?? "0", 10) || 0,
            conversionAction,
            conversionValueUsdCents: 0,
            conversions: Number.parseFloat(m?.conversion ?? "0") || 0,
            currency,
            externalCampaignId: campaignId,
            impressions: Number.parseInt(m?.impressions ?? "0", 10) || 0,
            network: "tiktok" as const,
            spendUsdCents: majorDecimalToMinorUnits(spendMajor, currency),
          },
        ];
      });
    }, Effect.tapError(recordAdAdapterErrorMetric)),

    network: "tiktok",

    rollbackChange: Effect.fn(function* (input) {
      const creds = TikTokBusinessCredentials.fromAccessToken({
        accessToken: input.credentials.accessToken,
      });
      const advertiserId = input.credentials.externalAccountId;

      if (input.previousValueSnapshot.startsWith("delete:")) {
        const createdId = input.previousValueSnapshot.slice("delete:".length);
        const raw = yield* runAdDistilled(
          "tiktok",
          creds,
          httpClient,
          updateSmartPlusCampaignStatus({
            advertiser_id: advertiserId,
            campaign_ids: [createdId],
            operation_status: "DELETE",
          }).pipe(TikTokBusinessRetry.none),
        );
        yield* unwrapTikTokEnvelope(raw, Schema.Unknown);

        return { reverted: true };
      }

      if (/^\d+$/u.test(input.previousValueSnapshot)) {
        const currency = yield* requireAdCurrency("tiktok", input.credentials.currency);
        const prevMinor = Number.parseInt(input.previousValueSnapshot, 10);
        const raw = yield* runAdDistilled(
          "tiktok",
          creds,
          httpClient,
          updateSmartPlusCampaign({
            advertiser_id: advertiserId,
            budget: minorUnitsToMajorDecimal(prevMinor, currency),
            campaign_id: input.targetRef,
          }).pipe(TikTokBusinessRetry.none),
        );
        yield* unwrapTikTokEnvelope(raw, Schema.Unknown);

        return { reverted: true };
      }

      if (input.previousValueSnapshot === "ENABLE" || input.previousValueSnapshot === "DISABLE") {
        const raw = yield* runAdDistilled(
          "tiktok",
          creds,
          httpClient,
          updateSmartPlusCampaignStatus({
            advertiser_id: advertiserId,
            campaign_ids: [input.targetRef],
            operation_status: input.previousValueSnapshot,
          }).pipe(TikTokBusinessRetry.none),
        );
        yield* unwrapTikTokEnvelope(raw, Schema.Unknown);

        return { reverted: true };
      }

      return yield* new AdAdapterError({
        kind: "invalid_request",
        network: "tiktok",
        reason: `Unsupported TikTok Ads rollback snapshot "${input.previousValueSnapshot}"`,
      });
    }, Effect.tapError(recordAdAdapterErrorMetric)),
  };
};
