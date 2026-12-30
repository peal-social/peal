import * as TikTokBusinessCredentials from "@distilled.cloud/tiktok-business/Credentials";
import * as TikTokBusinessRetry from "@distilled.cloud/tiktok-business/Retry";
import {
  advertiserInfo,
  createSmartPlusCampaign,
  getReportIntegrated,
  getSmartPlusAdgroup,
  getSmartPlusCampaign,
  updateSmartPlusCampaign,
  updateSmartPlusCampaignStatus,
} from "@distilled.cloud/tiktok-business/tiktok-business";
import type { Iso4217Currency } from "@peal/shared/Ads";
import {
  majorDecimalToMinorUnits,
  maxAdCampaignNameLength,
  minorUnitsToMajorDecimal,
} from "@peal/shared/Ads";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { pipe } from "effect/Function";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { randomTokenHex } from "../../http/HttpHelpers.ts";
import type {
  AdCredentials,
  AdNetworkAdapter,
  ApplyAdChangeInput,
  DistilledAdErrorInput,
  RollbackAdChangeInput,
} from "./AdAdapter.ts";
import {
  AdAdapterError,
  beforeWriting,
  classifyAdAdapterError,
  classifyAdWriteError,
  formatAdMinorUnits,
  isValidIsoDay,
  normalizeAdCurrency,
  parseProposedDailyBudgetCents,
  recordAdAdapterErrorMetric,
  requireAdCurrency,
  requireApprovedCurrentBudget,
  requireRolledBack,
  requireRollbackWithinLimit,
  runningBudgetsOf,
  validateDailyMetricRange,
  withNothingWritten,
} from "./AdAdapter.ts";

const TIKTOK_DAILY_BUDGET_MODES = new Set(["BUDGET_MODE_DAY", "BUDGET_MODE_DYNAMIC_DAILY_BUDGET"]);

const TikTokBudgetFields = {
  budget: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  budget_mode: Schema.optionalKey(Schema.NullOr(Schema.String)),
};

const TikTokCampaignRowSchema = Schema.Struct({
  ...TikTokBudgetFields,
  campaign_id: Schema.String,
  campaign_name: Schema.optionalKey(Schema.String),
  operation_status: Schema.optionalKey(Schema.String),
  secondary_status: Schema.optionalKey(Schema.String),
});
type TikTokCampaign = typeof TikTokCampaignRowSchema.Type;

const TikTokPageInfoSchema = Schema.Struct({
  page: Schema.optionalKey(Schema.Finite),
  page_size: Schema.optionalKey(Schema.Finite),
  total_number: Schema.optionalKey(Schema.Finite),
  total_page: Schema.optionalKey(Schema.Finite),
});

const TikTokCampaignListDataSchema = Schema.Struct({
  list: Schema.optionalKey(Schema.Array(TikTokCampaignRowSchema)),
  page_info: Schema.optionalKey(TikTokPageInfoSchema),
});

const TikTokAdGroupListDataSchema = Schema.Struct({
  list: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        ...TikTokBudgetFields,
        adgroup_id: Schema.String,
        campaign_id: Schema.String,
        operation_status: Schema.optionalKey(Schema.String),
        secondary_status: Schema.optionalKey(Schema.String),
      }),
    ),
  ),
  page_info: Schema.optionalKey(TikTokPageInfoSchema),
});

/** An ad group whose end date has passed. TikTok keeps its `operation_status` on `ENABLE`. */
const TIKTOK_AD_GROUP_ENDED = "ADGROUP_STATUS_TIME_DONE";

const TikTokEnvelopeSchema = Schema.Struct({
  code: Schema.Finite,
  data: Schema.optionalKey(Schema.Unknown),
  message: Schema.optionalKey(Schema.String),
});

/** The daily budget set on a campaign or ad group itself, or `null` for a lifetime budget or none. */
const tiktokDailyBudgetCents = (
  row: Schema.Schema.Type<Schema.Struct<typeof TikTokBudgetFields>> | undefined,
  currency: string,
): number | null =>
  row?.budget !== undefined &&
  row.budget !== null &&
  row.budget > 0 &&
  row.budget_mode !== undefined &&
  row.budget_mode !== null &&
  TIKTOK_DAILY_BUDGET_MODES.has(row.budget_mode)
    ? majorDecimalToMinorUnits(row.budget, currency)
    : null;

type TikTokOperationStatus = "DELETE" | "DISABLE" | "ENABLE";

const isDeleted = ({ operation_status: operation, secondary_status: status }: TikTokCampaign) =>
  operation === "DELETE" || status === "CAMPAIGN_STATUS_DELETE";

const TikTokCreateCampaignDataSchema = Schema.Struct({
  campaign_id: Schema.String,
});

const TikTokAdvertiserInfoDataSchema = Schema.Struct({
  list: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        advertiser_id: Schema.optionalKey(Schema.String),
        currency: Schema.optionalKey(Schema.String),
        name: Schema.optionalKey(Schema.String),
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
            stat_time_day: Schema.optionalKey(Schema.String),
          }),
        ),
        metrics: Schema.optionalKey(
          Schema.Struct({
            campaign_name: Schema.optionalKey(Schema.String),
            clicks: Schema.optionalKey(Schema.String),
            complete_payment: Schema.optionalKey(Schema.String),
            conversion: Schema.optionalKey(Schema.String),
            impressions: Schema.optionalKey(Schema.String),
            onsite_total_purchase: Schema.optionalKey(Schema.String),
            onsite_total_purchase_value: Schema.optionalKey(Schema.String),
            reach: Schema.optionalKey(Schema.String),
            spend: Schema.optionalKey(Schema.String),
            total_complete_payment_rate: Schema.optionalKey(Schema.String),
            total_purchase: Schema.optionalKey(Schema.String),
            total_purchase_value: Schema.optionalKey(Schema.String),
          }),
        ),
      }),
    ),
  ),
  page_info: Schema.optionalKey(TikTokPageInfoSchema),
});

type TikTokReportRow = NonNullable<(typeof TikTokReportDataSchema.Type)["list"]>[number];
type TikTokReportMetrics = NonNullable<TikTokReportRow["metrics"]>;

const TIKTOK_REPORT_PAGE_SIZE = 1000;
const TIKTOK_REPORT_MAX_PAGES = 100;
const TIKTOK_LIST_PAGE_SIZE = 100;
const TIKTOK_MAX_DAILY_RANGE_DAYS = 30;
const DAY_MS = 86_400_000;

const TIKTOK_REPORT_METRICS = [
  "campaign_name",
  "spend",
  "impressions",
  "clicks",
  "reach",
  "conversion",
  "complete_payment",
  "total_purchase",
  "onsite_total_purchase",
  "total_complete_payment_rate",
  "total_purchase_value",
  "onsite_total_purchase_value",
];

// Synchronous reports leave out deleted campaigns by default, which would lower the spend total.
const TIKTOK_ALL_CAMPAIGNS_FILTER = [
  { field_name: "campaign_status", filter_type: "IN", filter_value: '["STATUS_ALL"]' },
];

const TikTokReturnCodeErrorSchema = Schema.TaggedStruct("TiktokBusinessError", {
  code: Schema.Finite,
  message: Schema.String,
});

/** TikTok return codes are not HTTP statuses, so map them before the shared classifier. */
const classifyTikTokSdkError = (error: DistilledAdErrorInput): AdAdapterError => {
  const maybeReturnCodeError = Schema.decodeUnknownOption(TikTokReturnCodeErrorSchema)(error);
  if (Option.isNone(maybeReturnCodeError)) {
    return classifyAdAdapterError("tiktok", error);
  }
  const { code, message } = maybeReturnCodeError.value;

  return new AdAdapterError({
    kind: code === 40_001 || code === 40_300 ? "permission_denied" : "invalid_request",
    network: "tiktok",
    reason: `TikTok Ads API error code=${String(code)}: ${message}`,
  });
};

/** TikTok's own failures start at 50000. Below, it turned the request down and changed nothing. */
const isTikTokRefusal = (code: number): boolean => code >= 40_000 && code < 50_000;

const classifyTikTokWriteError = (error: DistilledAdErrorInput): AdAdapterError => {
  const maybeReturnCodeError = Schema.decodeUnknownOption(TikTokReturnCodeErrorSchema)(error);
  if (Option.isNone(maybeReturnCodeError)) {
    return classifyAdWriteError("tiktok", error);
  }
  const classified = classifyTikTokSdkError(error);

  return isTikTokRefusal(maybeReturnCodeError.value.code)
    ? withNothingWritten(classified)
    : classified;
};

/** TikTok sends numbers as strings and uses "-" for "no value". */
const parseTikTokNumber = (raw: string | undefined): number | null => {
  const trimmed = raw?.trim() ?? "";
  if (trimmed.length === 0) {
    return null;
  }
  const value = Number(trimmed);

  return Number.isFinite(value) && value >= 0 ? value : null;
};

const sumPresent = (values: readonly (number | null)[]): number | null => {
  const present = values.filter((value) => value !== null);

  return Array.match(present, {
    onEmpty: () => null,
    onNonEmpty: (numbers) => numbers.reduce((total, value) => total + value, 0),
  });
};

interface ResolvedTikTokConversions {
  readonly conversions: number;
  readonly valueMinorUnits: number | null;
}

const resolveTikTokConversions = (
  metrics: TikTokReportMetrics | undefined,
  { conversionAction, currency }: { readonly conversionAction: string; readonly currency: string },
): ResolvedTikTokConversions => {
  if (conversionAction !== "purchase") {
    return { conversions: parseTikTokNumber(metrics?.conversion) ?? 0, valueMinorUnits: null };
  }

  const value = sumPresent([
    parseTikTokNumber(metrics?.total_complete_payment_rate),
    parseTikTokNumber(metrics?.total_purchase_value),
    parseTikTokNumber(metrics?.onsite_total_purchase_value),
  ]);

  return {
    conversions:
      sumPresent([
        parseTikTokNumber(metrics?.complete_payment),
        parseTikTokNumber(metrics?.total_purchase),
        parseTikTokNumber(metrics?.onsite_total_purchase),
      ]) ?? 0,
    valueMinorUnits: value === null ? null : majorDecimalToMinorUnits(value, currency),
  };
};

const pad2 = (value: number): string => String(value).padStart(2, "0");

const utcMonthToDateBounds = (nowMs: number) => {
  const parts = DateTime.toPartsUtc(DateTime.makeUnsafe(nowMs));
  const yearMonth = `${String(parts.year)}-${pad2(parts.month)}`;

  return {
    endDate: `${yearMonth}-${pad2(parts.day)}`,
    startDate: `${yearMonth}-01`,
  };
};

export type TikTokAdsErrorKind = "ok" | "auth_expired" | "rate_limited" | "validation_error";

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
      Effect.mapError((error) => classifyAdAdapterError("tiktok", error)),
    );
  });

const runTikTokDistilledWith =
  (
    httpClient: HttpClient.HttpClient,
    classify: (error: DistilledAdErrorInput) => AdAdapterError = classifyTikTokSdkError,
  ) =>
  <A, E extends DistilledAdErrorInput, C, CE extends DistilledAdErrorInput = never>(
    credentials: Layer.Layer<C, CE>,
    effect: Effect.Effect<A, E, C | HttpClient.HttpClient>,
  ): Effect.Effect<A, AdAdapterError> =>
    effect.pipe(
      Effect.provide(credentials),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError(classify),
    );

interface TikTokAdvertiser {
  readonly currency?: Iso4217Currency;
  readonly name?: string;
}

/** Reads one ad account's name and currency. `null` when TikTok returns no matching row. */
export const fetchTikTokAdvertiser = (
  httpClient: HttpClient.HttpClient,
  accessToken: Redacted.Redacted<string>,
  advertiserId: string,
): Effect.Effect<TikTokAdvertiser | null, AdAdapterError> =>
  Effect.gen(function* () {
    const raw = yield* runTikTokDistilledWith(httpClient)(
      TikTokBusinessCredentials.fromAccessToken({ accessToken }),
      advertiserInfo({
        advertiser_ids: [advertiserId],
        fields: ["advertiser_id", "name", "currency"],
      }),
    );
    const data = yield* unwrapTikTokEnvelope(raw, TikTokAdvertiserInfoDataSchema);
    const row = data.list?.[0];
    if (row === undefined) {
      return null;
    }
    const currency = normalizeAdCurrency(row.currency);
    const name = row.name?.trim() ?? "";

    return {
      ...(currency !== undefined ? { currency } : {}),
      ...(name.length > 0 ? { name } : {}),
    };
  });

/**
 * TikTok Ads Marketing API `v1.3` adapter powered by `@distilled.cloud/tiktok-business`:
 * - Uses Effect-native distilled SDK operations (`createSmartPlusCampaign`, `getSmartPlusCampaign`, `updateSmartPlusCampaign`, `updateSmartPlusCampaignStatus`, `getReportIntegrated`)
 * - Falls back to TikTok's standard campaign endpoints for campaigns that are not Smart+
 * - Major-unit decimal budget conversion via `minorUnitsToMajorDecimal` / `majorDecimalToMinorUnits`
 * - Paused-by-default (`operation_status: "DISABLE"`) campaign creation
 * - Inspects TikTok's HTTP-200 JSON `code` field (`0` vs `40100/40102/40105`)
 * - A live read after every write and every rollback
 */
export const makeTikTokAdsAdapter = (httpClient: HttpClient.HttpClient): AdNetworkAdapter => {
  const runTikTokDistilled = runTikTokDistilledWith(httpClient);

  const writeTikTokDistilled = runTikTokDistilledWith(httpClient, classifyTikTokWriteError);

  const executeStandard = (
    credentials: AdCredentials,
    request: HttpClientRequest.HttpClientRequest,
    isWrite = false,
  ) =>
    httpClient
      .execute(
        request.pipe(
          HttpClientRequest.setHeader("access-token", Redacted.value(credentials.accessToken)),
          HttpClientRequest.acceptJson,
        ),
      )
      .pipe(
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.flatMap(HttpClientResponse.schemaBodyJson(TikTokEnvelopeSchema)),
        Effect.mapError((error) =>
          isWrite ? classifyTikTokWriteError(error) : classifyAdAdapterError("tiktok", error),
        ),
      );

  /**
   * TikTok's standard listings (`/campaign/get/`, `/adgroup/get/`), which
   * `@distilled.cloud/tiktok-business` has no operation for.
   */
  const getStandardList = (
    credentials: AdCredentials,
    path: "/adgroup/get/" | "/campaign/get/",
    query: Readonly<Record<string, string>>,
  ) =>
    executeStandard(
      credentials,
      HttpClientRequest.get(`${TikTokBusinessCredentials.DEFAULT_API_BASE_URL}${path}`).pipe(
        HttpClientRequest.setUrlParams({
          advertiser_id: credentials.externalAccountId,
          page_size: String(TIKTOK_LIST_PAGE_SIZE),
          ...query,
        }),
      ),
    );

  /** TikTok's standard writes, which `@distilled.cloud/tiktok-business` has no operation for. */
  const writeStandard = (
    credentials: AdCredentials,
    path: "/campaign/status/update/" | "/campaign/update/",
    body: Readonly<Record<string, number | string | readonly string[]>>,
  ) =>
    Effect.gen(function* () {
      const envelope = yield* executeStandard(
        credentials,
        HttpClientRequest.post(`${TikTokBusinessCredentials.DEFAULT_API_BASE_URL}${path}`).pipe(
          HttpClientRequest.bodyJsonUnsafe({
            ...body,
            advertiser_id: credentials.externalAccountId,
          }),
        ),
        true,
      );
      yield* unwrapTikTokEnvelope(envelope, Schema.Unknown).pipe(
        Effect.mapError((error) =>
          isTikTokRefusal(envelope.code) ? withNothingWritten(error) : error,
        ),
      );
    });

  const fetchSmartPlusCampaign = (credentials: AdCredentials, campaignId: string) =>
    runTikTokDistilled(
      TikTokBusinessCredentials.fromAccessToken({ accessToken: credentials.accessToken }),
      getSmartPlusCampaign({
        advertiser_id: credentials.externalAccountId,
        filtering: { campaign_ids: [campaignId] },
      }),
    ).pipe(
      Effect.flatMap((raw) => unwrapTikTokEnvelope(raw, TikTokCampaignListDataSchema)),
      // TikTok can refuse the id of a standard campaign here instead of listing nothing.
      Effect.catchIf(
        (error) => error.kind === "invalid_request",
        () => Effect.succeed<typeof TikTokCampaignListDataSchema.Type>({}),
      ),
      Effect.map(({ list = [] }) => list.find((row) => row.campaign_id === campaignId)),
    );

  const fetchStandardCampaign = (credentials: AdCredentials, campaignId: string) =>
    getStandardList(credentials, "/campaign/get/", {
      filtering: JSON.stringify({ campaign_ids: [campaignId] }),
    }).pipe(
      Effect.flatMap((raw) => unwrapTikTokEnvelope(raw, TikTokCampaignListDataSchema)),
      Effect.map(({ list = [] }) => list.find((row) => row.campaign_id === campaignId)),
    );

  /** The two families of TikTok campaigns. Each only takes writes on its own endpoints. */
  const campaignApis = {
    smartPlus: {
      fetch: fetchSmartPlusCampaign,
      setBudget: (
        credentials: AdCredentials,
        change: { readonly budget: number; readonly campaignId: string },
      ) =>
        writeTikTokDistilled(
          TikTokBusinessCredentials.fromAccessToken({ accessToken: credentials.accessToken }),
          updateSmartPlusCampaign({
            advertiser_id: credentials.externalAccountId,
            budget: change.budget,
            campaign_id: change.campaignId,
          }).pipe(TikTokBusinessRetry.none),
        ).pipe(
          Effect.flatMap((raw) => unwrapTikTokEnvelope(raw, Schema.Unknown)),
          Effect.asVoid,
        ),
      setStatus: (
        credentials: AdCredentials,
        change: { readonly campaignId: string; readonly status: TikTokOperationStatus },
      ) =>
        writeTikTokDistilled(
          TikTokBusinessCredentials.fromAccessToken({ accessToken: credentials.accessToken }),
          updateSmartPlusCampaignStatus({
            advertiser_id: credentials.externalAccountId,
            campaign_ids: [change.campaignId],
            operation_status: change.status,
          }).pipe(TikTokBusinessRetry.none),
        ).pipe(
          Effect.flatMap((raw) => unwrapTikTokEnvelope(raw, Schema.Unknown)),
          Effect.asVoid,
        ),
    },
    standard: {
      fetch: fetchStandardCampaign,
      setBudget: (
        credentials: AdCredentials,
        change: { readonly budget: number; readonly campaignId: string },
      ) =>
        writeStandard(credentials, "/campaign/update/", {
          budget: change.budget,
          campaign_id: change.campaignId,
        }),
      setStatus: (
        credentials: AdCredentials,
        change: { readonly campaignId: string; readonly status: TikTokOperationStatus },
      ) =>
        writeStandard(credentials, "/campaign/status/update/", {
          campaign_ids: [change.campaignId],
          operation_status: change.status,
        }),
    },
  };

  /** Asks for a Smart+ campaign first: the standard listing can hold those too. */
  const findCampaign = Effect.fnUntraced(function* (
    credentials: AdCredentials,
    campaignId: string,
  ) {
    const smartPlus = yield* campaignApis.smartPlus.fetch(credentials, campaignId);
    if (smartPlus !== undefined) {
      return { api: campaignApis.smartPlus, campaign: smartPlus };
    }

    const standard = yield* campaignApis.standard.fetch(credentials, campaignId);

    return standard === undefined ? undefined : { api: campaignApis.standard, campaign: standard };
  });

  const requireCampaign = Effect.fnUntraced(function* (
    credentials: AdCredentials,
    campaignId: string,
  ) {
    const found = yield* findCampaign(credentials, campaignId);
    if (found === undefined) {
      return yield* new AdAdapterError({
        kind: "permission_denied",
        network: "tiktok",
        reason: `Cross-account or missing campaign: "${campaignId}" not found in TikTok advertiser "${credentials.externalAccountId}"`,
      });
    }

    return found;
  });

  const createPausedCampaign = Effect.fnUntraced(function* (input: ApplyAdChangeInput) {
    const { accessToken, externalAccountId } = input.credentials;
    const currency = yield* beforeWriting(requireAdCurrency("tiktok", input.credentials.currency));
    const budgetMinor = yield* beforeWriting(
      parseProposedDailyBudgetCents("tiktok", input.proposedDailyBudgetCents, input.proposedValue),
    );
    const raw = yield* writeTikTokDistilled(
      TikTokBusinessCredentials.fromAccessToken({ accessToken }),
      createSmartPlusCampaign({
        advertiser_id: externalAccountId,
        budget: minorUnitsToMajorDecimal(budgetMinor, currency),
        budget_mode: "BUDGET_MODE_DAY",
        campaign_name: input.proposedValue,
        objective_type: "TRAFFIC",
        operation_status: "DISABLE",
        request_id: `peal_${randomTokenHex(8)}`,
      }).pipe(TikTokBusinessRetry.none),
    );
    const { campaign_id: campaignId } = yield* unwrapTikTokEnvelope(
      raw,
      TikTokCreateCampaignDataSchema,
    );
    const live = yield* campaignApis.smartPlus.fetch(input.credentials, campaignId);

    return {
      liveVerifiedValue: `${campaignId}:${live?.operation_status ?? "DISABLE"}`,
      previousValueSnapshot: `delete:${campaignId}`,
    };
  });

  const updateCampaignBudget = Effect.fnUntraced(function* (input: ApplyAdChangeInput) {
    const { credentials, targetRef } = input;
    const { api, currency, nextMinor, previousMinor } = yield* beforeWriting(
      Effect.gen(function* () {
        const found = yield* requireCampaign(credentials, targetRef);
        const accountCurrency = yield* requireAdCurrency("tiktok", credentials.currency);
        const liveDailyMinor = tiktokDailyBudgetCents(found.campaign, accountCurrency);
        if (liveDailyMinor === null) {
          return yield* new AdAdapterError({
            kind: "invalid_request",
            network: "tiktok",
            nothingWritten: true,
            reason: `Refusing to update budget on TikTok campaign "${targetRef}": campaign does not use a daily budget (budget_mode=${found.campaign.budget_mode ?? "unknown"})`,
          });
        }
        const approvedMinor = yield* requireApprovedCurrentBudget(
          "tiktok",
          liveDailyMinor,
          input,
          accountCurrency,
        );
        const proposedMinor = yield* parseProposedDailyBudgetCents(
          "tiktok",
          input.proposedDailyBudgetCents,
          input.proposedValue,
        );

        return {
          api: found.api,
          currency: accountCurrency,
          nextMinor: proposedMinor,
          previousMinor: approvedMinor,
        };
      }),
    );
    yield* api.setBudget(credentials, {
      budget: minorUnitsToMajorDecimal(nextMinor, currency),
      campaignId: targetRef,
    });

    const after = yield* api.fetch(credentials, targetRef);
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
      previousValueSnapshot: String(previousMinor),
    };
  });

  /**
   * Checks the live daily budget and `budget_mode` before a resume, so an unlimited, lifetime or
   * higher budget can't get past the approved one.
   */
  const requireResumableBudget = Effect.fnUntraced(function* (
    { credentials, proposedDailyBudgetCents, targetRef }: ApplyAdChangeInput,
    campaign: TikTokCampaign,
  ) {
    if (proposedDailyBudgetCents === undefined) {
      return;
    }

    const currency = yield* requireAdCurrency("tiktok", credentials.currency);
    const liveMinor = tiktokDailyBudgetCents(campaign, currency);
    if (liveMinor === null) {
      return yield* new AdAdapterError({
        kind: "invalid_request",
        network: "tiktok",
        reason: `Refusing to resume TikTok campaign "${targetRef}": could not verify a positive live daily budget (budget_mode=${campaign.budget_mode ?? "unknown"}) against approved cap`,
      });
    }

    if (liveMinor > proposedDailyBudgetCents) {
      return yield* new AdAdapterError({
        kind: "invalid_request",
        network: "tiktok",
        reason: `Refusing to resume TikTok campaign: live daily budget (${formatAdMinorUnits(liveMinor, currency)}) exceeds approved budget (${formatAdMinorUnits(proposedDailyBudgetCents, currency)})`,
      });
    }
  });

  const updateCampaignStatus = Effect.fnUntraced(function* (input: ApplyAdChangeInput) {
    const { credentials, targetRef } = input;
    const { api, campaign } = yield* beforeWriting(requireCampaign(credentials, targetRef));
    if (input.kind === "resumeCampaign") {
      yield* beforeWriting(requireResumableBudget(input, campaign));
    }

    const status = input.kind === "pauseCampaign" ? "DISABLE" : "ENABLE";
    yield* api.setStatus(credentials, { campaignId: targetRef, status });

    const after = yield* api.fetch(credentials, targetRef);
    if (after?.operation_status !== status) {
      return yield* new AdAdapterError({
        kind: "unknown",
        network: "tiktok",
        reason: `Post-write live verification mismatch: expected "${status}", got "${after?.operation_status ?? ""}"`,
      });
    }

    return {
      liveVerifiedValue: status,
      previousValueSnapshot: campaign.operation_status ?? "DISABLE",
    };
  });

  /** Removes the campaign a change created. */
  const removeCreatedCampaign = Effect.fnUntraced(function* (
    credentials: AdCredentials,
    campaignId: string,
  ) {
    // TikTok stops listing a campaign once it is deleted, so an earlier attempt may have done it.
    const found = yield* beforeWriting(findCampaign(credentials, campaignId));
    if (found !== undefined && !isDeleted(found.campaign)) {
      yield* found.api.setStatus(credentials, { campaignId, status: "DELETE" });
    }

    const after = yield* findCampaign(credentials, campaignId);

    return yield* requireRolledBack("tiktok", {
      expectedValue: "DELETE",
      isRestored: after === undefined || isDeleted(after.campaign),
      liveValue: after?.campaign.operation_status ?? "DELETE",
    });
  });

  /** Puts back the daily budget a change replaced. */
  const restoreBudget = Effect.fnUntraced(function* ({
    credentials,
    maxDailyBudgetCents,
    previousValueSnapshot,
    targetRef,
  }: RollbackAdChangeInput) {
    const previousMinor = Number.parseInt(previousValueSnapshot, 10);
    const currency = yield* beforeWriting(requireAdCurrency("tiktok", credentials.currency));
    yield* beforeWriting(
      requireRollbackWithinLimit("tiktok", {
        currency,
        maxDailyBudgetCents,
        restoredDailyBudgetCents: previousMinor,
      }),
    );
    const found = yield* beforeWriting(requireCampaign(credentials, targetRef));
    const liveDailyMinor = tiktokDailyBudgetCents(found.campaign, currency);
    if (liveDailyMinor === null) {
      return yield* new AdAdapterError({
        kind: "invalid_request",
        network: "tiktok",
        nothingWritten: true,
        reason: `Refusing to roll back budget on TikTok campaign "${targetRef}": campaign does not use a daily budget (budget_mode=${found.campaign.budget_mode ?? "unknown"})`,
      });
    }
    yield* found.api.setBudget(credentials, {
      budget: minorUnitsToMajorDecimal(previousMinor, currency),
      campaignId: targetRef,
    });

    const after = yield* found.api.fetch(credentials, targetRef);
    const liveMinor = after === undefined ? null : tiktokDailyBudgetCents(after, currency);

    return yield* requireRolledBack("tiktok", {
      expectedValue: String(previousMinor),
      isRestored: liveMinor === previousMinor,
      liveValue: String(liveMinor ?? "unknown"),
    });
  });

  /** Starts or stops a campaign again, as it was before a change. */
  const restoreStatus = Effect.fnUntraced(function* (
    { credentials, maxDailyBudgetCents, targetRef }: RollbackAdChangeInput,
    status: "DISABLE" | "ENABLE",
  ) {
    const { api, campaign } = yield* beforeWriting(requireCampaign(credentials, targetRef));
    if (status === "ENABLE" && maxDailyBudgetCents !== undefined) {
      const currency = yield* beforeWriting(requireAdCurrency("tiktok", credentials.currency));
      yield* beforeWriting(
        requireRollbackWithinLimit("tiktok", {
          currency,
          maxDailyBudgetCents,
          restoredDailyBudgetCents: tiktokDailyBudgetCents(campaign, currency),
        }),
      );
    }
    yield* api.setStatus(credentials, { campaignId: targetRef, status });

    const after = yield* api.fetch(credentials, targetRef);
    const liveValue = after?.operation_status ?? "";

    return yield* requireRolledBack("tiktok", {
      expectedValue: status,
      isRestored: liveValue === status,
      liveValue,
    });
  });

  /** Reads every page of a listing, or fails: a partial list would leave budgets out. */
  const collectList = <Row>(
    fetchPage: (page: number) => Effect.Effect<
      {
        readonly list?: readonly Row[];
        readonly page_info?: typeof TikTokPageInfoSchema.Type;
      },
      AdAdapterError
    >,
  ): Effect.Effect<readonly Row[], AdAdapterError> =>
    Effect.gen(function* () {
      const rows: Row[] = [];

      for (let page = 1; page <= TIKTOK_REPORT_MAX_PAGES; page += 1) {
        const data = yield* fetchPage(page);
        const list = data.list ?? [];
        rows.push(...list);

        const totalPages = data.page_info?.total_page;
        const isLastPage =
          totalPages !== undefined ? page >= totalPages : list.length < TIKTOK_LIST_PAGE_SIZE;
        if (isLastPage || list.length === 0) {
          return rows;
        }
      }

      return yield* new AdAdapterError({
        kind: "invalid_request",
        network: "tiktok",
        reason: `TikTok lists more than ${String(TIKTOK_REPORT_MAX_PAGES)} pages; refusing to use a partial total`,
      });
    });

  const collectReportRows = (input: {
    readonly credentials: AdCredentials;
    readonly dimensions: string[];
    readonly endDate: string;
    readonly startDate: string;
  }): Effect.Effect<readonly TikTokReportRow[], AdAdapterError> =>
    Effect.gen(function* () {
      const credentials = TikTokBusinessCredentials.fromAccessToken({
        accessToken: input.credentials.accessToken,
      });
      const rows: TikTokReportRow[] = [];

      for (let page = 1; page <= TIKTOK_REPORT_MAX_PAGES; page += 1) {
        const raw = yield* runTikTokDistilled(
          credentials,
          getReportIntegrated({
            advertiser_id: input.credentials.externalAccountId,
            data_level: "AUCTION_CAMPAIGN",
            dimensions: input.dimensions,
            end_date: input.endDate,
            filtering: TIKTOK_ALL_CAMPAIGNS_FILTER,
            metrics: TIKTOK_REPORT_METRICS,
            page,
            page_size: TIKTOK_REPORT_PAGE_SIZE,
            report_type: "BASIC",
            start_date: input.startDate,
          }),
        );
        const report = yield* unwrapTikTokEnvelope(raw, TikTokReportDataSchema);
        const list = report.list ?? [];
        rows.push(...list);

        const totalPages = report.page_info?.total_page;
        const isLastPage =
          totalPages !== undefined ? page >= totalPages : list.length < TIKTOK_REPORT_PAGE_SIZE;
        if (isLastPage || list.length === 0) {
          return rows;
        }
      }

      return yield* new AdAdapterError({
        kind: "invalid_request",
        network: "tiktok",
        reason: `TikTok report has more than ${String(TIKTOK_REPORT_MAX_PAGES)} pages; refusing to use a partial total`,
      });
    });

  return {
    applyAndVerify: Effect.fn(function* (input) {
      if (input.kind === "addNegativeKeyword" || input.kind === "boostOrganicPost") {
        return yield* new AdAdapterError({
          kind: "invalid_request",
          network: "tiktok",
          nothingWritten: true,
          reason: `TikTok Ads adapter does not support kind "${input.kind}"`,
        });
      }

      if (input.kind === "createPausedCampaign") {
        return yield* createPausedCampaign(input);
      }

      return yield* input.kind === "updateBudget"
        ? updateCampaignBudget(input)
        : updateCampaignStatus(input);
    }, Effect.tapError(recordAdAdapterErrorMetric)),

    fetchRunningBudgets: Effect.fn(function* (credentials) {
      const currency = yield* requireAdCurrency("tiktok", credentials.currency);
      const credentialsLayer = TikTokBusinessCredentials.fromAccessToken({
        accessToken: credentials.accessToken,
      });
      const smartPlusPage = (page: number) => ({
        advertiser_id: credentials.externalAccountId,
        page,
        page_size: TIKTOK_LIST_PAGE_SIZE,
      });
      const [campaigns, smartPlusCampaigns, adGroups, smartPlusAdGroups] = yield* Effect.all(
        [
          collectList((page) =>
            getStandardList(credentials, "/campaign/get/", { page: String(page) }).pipe(
              Effect.flatMap((raw) => unwrapTikTokEnvelope(raw, TikTokCampaignListDataSchema)),
            ),
          ),
          collectList((page) =>
            runTikTokDistilled(credentialsLayer, getSmartPlusCampaign(smartPlusPage(page))).pipe(
              Effect.flatMap((raw) => unwrapTikTokEnvelope(raw, TikTokCampaignListDataSchema)),
            ),
          ),
          collectList((page) =>
            getStandardList(credentials, "/adgroup/get/", { page: String(page) }).pipe(
              Effect.flatMap((raw) => unwrapTikTokEnvelope(raw, TikTokAdGroupListDataSchema)),
            ),
          ),
          collectList((page) =>
            runTikTokDistilled(credentialsLayer, getSmartPlusAdgroup(smartPlusPage(page))).pipe(
              Effect.flatMap((raw) => unwrapTikTokEnvelope(raw, TikTokAdGroupListDataSchema)),
            ),
          ),
        ],
        { concurrency: 2 },
      );

      // A Smart+ campaign can be in both listings, and counts once.
      const running = new Map<string, number | null>();
      for (const campaign of [...campaigns, ...smartPlusCampaigns]) {
        if (campaign.operation_status === "ENABLE") {
          running.set(campaign.campaign_id, tiktokDailyBudgetCents(campaign, currency));
        }
      }
      // A campaign's own daily budget is the most its ad groups can spend together.
      const runningAdGroups = new Map(
        pipe(
          [...adGroups, ...smartPlusAdGroups],
          Array.filter(
            (adGroup) =>
              adGroup.operation_status === "ENABLE" &&
              adGroup.secondary_status !== TIKTOK_AD_GROUP_ENDED &&
              running.get(adGroup.campaign_id) === null,
          ),
          Array.map((adGroup) => [adGroup.adgroup_id, adGroup] as const),
        ),
      );

      return runningBudgetsOf([
        ...[...running].map(([targetRef, dailyBudgetCents]) => ({ dailyBudgetCents, targetRef })),
        ...[...runningAdGroups.values()].map((adGroup) => ({
          dailyBudgetCents: tiktokDailyBudgetCents(adGroup, currency),
          targetRef: adGroup.campaign_id,
        })),
      ]);
    }, Effect.tapError(recordAdAdapterErrorMetric)),

    fetchAccountCurrency: Effect.fn(function* (credentials) {
      const advertiser = yield* fetchTikTokAdvertiser(
        httpClient,
        credentials.accessToken,
        credentials.externalAccountId,
      );

      return advertiser?.currency ?? null;
    }, Effect.tapError(recordAdAdapterErrorMetric)),

    fetchCampaignSnapshots: Effect.fn(function* ({
      attributionWindow,
      conversionAction,
      credentials,
    }) {
      const currency = yield* requireAdCurrency("tiktok", credentials.currency);
      const nowMs = yield* Clock.currentTimeMillis;
      const { endDate, startDate } = utcMonthToDateBounds(nowMs);
      const rows = yield* collectReportRows({
        credentials,
        dimensions: ["campaign_id"],
        endDate,
        startDate,
      });

      return rows.flatMap((row) => {
        const campaignId = row.dimensions?.campaign_id;
        if (campaignId === undefined || campaignId.length === 0) {
          return [];
        }
        const metrics = row.metrics;
        const { conversions, valueMinorUnits } = resolveTikTokConversions(metrics, {
          conversionAction,
          currency,
        });

        return [
          {
            attributionWindow,
            campaignName: metrics?.campaign_name ?? campaignId,
            clicks: Math.trunc(parseTikTokNumber(metrics?.clicks) ?? 0),
            conversionAction,
            conversionValueUsdCents: valueMinorUnits ?? 0,
            conversions,
            currency,
            externalCampaignId: campaignId,
            impressions: Math.trunc(parseTikTokNumber(metrics?.impressions) ?? 0),
            network: "tiktok" as const,
            spendUsdCents: majorDecimalToMinorUnits(
              parseTikTokNumber(metrics?.spend) ?? 0,
              currency,
            ),
          },
        ];
      });
    }, Effect.tapError(recordAdAdapterErrorMetric)),

    fetchDailyCampaignMetrics: Effect.fn(function* ({
      attributionWindow,
      conversionAction,
      credentials,
      since,
      until,
    }) {
      const range = yield* validateDailyMetricRange("tiktok", { since, until });
      const spanDays = (Date.parse(range.until) - Date.parse(range.since)) / DAY_MS + 1;
      if (spanDays > TIKTOK_MAX_DAILY_RANGE_DAYS) {
        return yield* new AdAdapterError({
          kind: "invalid_request",
          network: "tiktok",
          reason: `TikTok daily reports cover at most ${String(TIKTOK_MAX_DAILY_RANGE_DAYS)} days, got ${String(spanDays)}`,
        });
      }
      const currency = yield* requireAdCurrency("tiktok", credentials.currency);
      const rows = yield* collectReportRows({
        credentials,
        dimensions: ["campaign_id", "stat_time_day"],
        endDate: range.until,
        startDate: range.since,
      });

      return rows.flatMap((row) => {
        const campaignId = row.dimensions?.campaign_id ?? "";
        const day = row.dimensions?.stat_time_day?.slice(0, 10) ?? "";
        if (campaignId.length === 0 || !isValidIsoDay(day)) {
          return [];
        }
        const metrics = row.metrics;
        const reach = parseTikTokNumber(metrics?.reach);
        const { conversions, valueMinorUnits } = resolveTikTokConversions(metrics, {
          conversionAction,
          currency,
        });

        return [
          {
            attributionWindow,
            campaignName: metrics?.campaign_name ?? campaignId,
            clicks: Math.trunc(parseTikTokNumber(metrics?.clicks) ?? 0),
            conversionAction,
            conversionValueMinorUnits: valueMinorUnits,
            conversions,
            currency,
            day,
            externalCampaignId: campaignId,
            impressions: Math.trunc(parseTikTokNumber(metrics?.impressions) ?? 0),
            network: "tiktok" as const,
            reach: reach === null ? null : Math.trunc(reach),
            spendMinorUnits: majorDecimalToMinorUnits(
              parseTikTokNumber(metrics?.spend) ?? 0,
              currency,
            ),
          },
        ];
      });
    }, Effect.tapError(recordAdAdapterErrorMetric)),

    network: "tiktok",

    probeReportAccess: Effect.fn(function* (credentials) {
      const nowMs = yield* Clock.currentTimeMillis;
      const { endDate } = utcMonthToDateBounds(nowMs);
      const raw = yield* runTikTokDistilled(
        TikTokBusinessCredentials.fromAccessToken({ accessToken: credentials.accessToken }),
        getReportIntegrated({
          advertiser_id: credentials.externalAccountId,
          data_level: "AUCTION_CAMPAIGN",
          dimensions: ["campaign_id"],
          end_date: endDate,
          metrics: ["spend"],
          page: 1,
          page_size: 1,
          report_type: "BASIC",
          start_date: endDate,
        }),
      );
      yield* unwrapTikTokEnvelope(raw, Schema.Unknown);
    }, Effect.tapError(recordAdAdapterErrorMetric)),

    readCampaignBudget: Effect.fn(function* ({ credentials, targetRef }) {
      const currency = yield* requireAdCurrency("tiktok", credentials.currency);
      const { campaign } = yield* requireCampaign(credentials, targetRef);
      const targetName = campaign.campaign_name?.slice(0, maxAdCampaignNameLength) ?? "";

      return {
        active: campaign.operation_status === "ENABLE",
        budgetLevel:
          campaign.budget_mode === "BUDGET_MODE_INFINITE"
            ? ("adset" as const)
            : ("campaign" as const),
        budgetRef: campaign.campaign_id,
        dailyBudgetCents: tiktokDailyBudgetCents(campaign, currency),
        ...(targetName.length > 0 ? { targetName } : {}),
      };
    }, Effect.tapError(recordAdAdapterErrorMetric)),

    rollbackChange: Effect.fn(function* (input) {
      const { credentials, previousValueSnapshot } = input;
      if (previousValueSnapshot.startsWith("delete:")) {
        return yield* removeCreatedCampaign(
          credentials,
          previousValueSnapshot.slice("delete:".length),
        );
      }

      if (/^\d+$/u.test(previousValueSnapshot)) {
        return yield* restoreBudget(input);
      }

      if (previousValueSnapshot === "ENABLE" || previousValueSnapshot === "DISABLE") {
        return yield* restoreStatus(input, previousValueSnapshot);
      }

      return yield* new AdAdapterError({
        kind: "invalid_request",
        network: "tiktok",
        nothingWritten: true,
        reason: `Unsupported TikTok Ads rollback snapshot "${previousValueSnapshot}"`,
      });
    }, Effect.tapError(recordAdAdapterErrorMetric)),
  };
};
