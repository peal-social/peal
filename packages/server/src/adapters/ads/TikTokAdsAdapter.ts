import * as TikTokBusinessCredentials from "@distilled.cloud/tiktok-business/Credentials";
import {
  createSmartPlusCampaign,
  getReportIntegrated,
  getSmartPlusCampaign,
  updateSmartPlusCampaign,
  updateSmartPlusCampaignStatus,
} from "@distilled.cloud/tiktok-business/tiktok-business";
import { majorDecimalToMinorUnits, minorUnitsToMajorDecimal } from "@peal/shared/Ads";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { randomTokenHex } from "../../http/HttpHelpers.ts";
import type { AdNetworkAdapter } from "./AdAdapter.ts";
import {
  AdAdapterError,
  classifyAdAdapterError,
  parseProposedDailyBudgetCents,
  recordAdAdapterErrorMetric,
} from "./AdAdapter.ts";

const TikTokCampaignRowSchema = Schema.Struct({
  budget: Schema.optionalKey(Schema.Finite),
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
});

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
      const raw = yield* createSmartPlusCampaign({
        advertiser_id: advertiserId,
        budget: budgetDecimal,
        budget_mode: "BUDGET_MODE_DAY",
        campaign_name: input.proposedValue,
        objective_type: "TRAFFIC",
        operation_status: "DISABLE",
        request_id: `peal_${randomTokenHex(8)}`,
      }).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyAdAdapterError("tiktok", err)),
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
      const prevMinor = majorDecimalToMinorUnits(beforeBudget ?? 0, currency, "tiktok");
      const nextMinor = yield* parseProposedDailyBudgetCents(
        "tiktok",
        input.proposedDailyBudgetCents,
        input.proposedValue,
      );
      const nextDecimal = minorUnitsToMajorDecimal(nextMinor, currency);
      const raw = yield* updateSmartPlusCampaign({
        advertiser_id: advertiserId,
        budget: nextDecimal,
        campaign_id: input.targetRef,
      }).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyAdAdapterError("tiktok", err)),
      );
      yield* unwrapTikTokEnvelope(raw, Schema.Unknown);

      const after = yield* fetchCampaign(
        input.credentials.accessToken,
        advertiserId,
        input.targetRef,
      );
      const verifiedMinor = majorDecimalToMinorUnits(after?.budget ?? 0, currency, "tiktok");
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
    beforeStatus: string | undefined,
    advertiserId: string,
  ) =>
    Effect.gen(function* () {
      const nextStatus = input.kind === "pauseCampaign" ? "DISABLE" : "ENABLE";
      const prevStatus = beforeStatus ?? "DISABLE";
      const raw = yield* updateSmartPlusCampaignStatus({
        advertiser_id: advertiserId,
        campaign_ids: [input.targetRef],
        operation_status: nextStatus,
      }).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyAdAdapterError("tiktok", err)),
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
      const currency = input.credentials.currency ?? "USD";

      if (input.kind === "addNegativeKeyword" || input.kind === "boostOrganicPost") {
        return yield* new AdAdapterError({
          kind: "invalid_request",
          network: "tiktok",
          reason: `TikTok Ads adapter does not support kind "${input.kind}"`,
        });
      }

      if (input.kind === "createPausedCampaign") {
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
        return yield* updateCampaignBudget(creds, input, before.budget, advertiserId, currency);
      }

      return yield* updateCampaignStatus(creds, input, before.operation_status, advertiserId);
    }, Effect.tapError(recordAdAdapterErrorMetric)),

    fetchCampaignSnapshots: Effect.fn(function* ({
      attributionWindow,
      conversionAction,
      credentials,
    }) {
      const creds = TikTokBusinessCredentials.fromAccessToken({
        accessToken: credentials.accessToken,
      });
      const currency = credentials.currency ?? "USD";
      const raw = yield* getReportIntegrated({
        advertiser_id: credentials.externalAccountId,
        data_level: "AUCTION_CAMPAIGN",
        dimensions: ["campaign_id"],
        metrics: ["campaign_name", "spend", "impressions", "clicks", "conversion"],
        report_type: "BASIC",
      }).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyAdAdapterError("tiktok", err)),
      );
      const report = yield* unwrapTikTokEnvelope(raw, TikTokReportDataSchema);

      return (report.list ?? []).flatMap((item) => {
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
            spendUsdCents: majorDecimalToMinorUnits(spendMajor, currency, "tiktok"),
          },
        ];
      });
    }),

    network: "tiktok",

    rollbackChange: Effect.fn(function* (input) {
      const creds = TikTokBusinessCredentials.fromAccessToken({
        accessToken: input.credentials.accessToken,
      });
      const advertiserId = input.credentials.externalAccountId;
      const currency = input.credentials.currency ?? "USD";

      if (input.previousValueSnapshot.startsWith("delete:")) {
        const createdId = input.previousValueSnapshot.slice("delete:".length);
        const raw = yield* updateSmartPlusCampaignStatus({
          advertiser_id: advertiserId,
          campaign_ids: [createdId],
          operation_status: "DELETE",
        }).pipe(
          Effect.provide(creds),
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.mapError((err) => classifyAdAdapterError("tiktok", err)),
        );
        yield* unwrapTikTokEnvelope(raw, Schema.Unknown);

        return { reverted: true };
      }

      if (/^\d+$/u.test(input.previousValueSnapshot)) {
        const prevMinor = Number.parseInt(input.previousValueSnapshot, 10);
        const raw = yield* updateSmartPlusCampaign({
          advertiser_id: advertiserId,
          budget: minorUnitsToMajorDecimal(prevMinor, currency),
          campaign_id: input.targetRef,
        }).pipe(
          Effect.provide(creds),
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.mapError((err) => classifyAdAdapterError("tiktok", err)),
        );
        yield* unwrapTikTokEnvelope(raw, Schema.Unknown);

        return { reverted: true };
      }

      if (input.previousValueSnapshot === "ENABLE" || input.previousValueSnapshot === "DISABLE") {
        const raw = yield* updateSmartPlusCampaignStatus({
          advertiser_id: advertiserId,
          campaign_ids: [input.targetRef],
          operation_status: input.previousValueSnapshot,
        }).pipe(
          Effect.provide(creds),
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.mapError((err) => classifyAdAdapterError("tiktok", err)),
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
