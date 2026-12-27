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
import { majorDecimalToMinorUnits, minorUnitsToMajorDecimal } from "@peal/shared/Ads";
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
import type { AdCredentials, AdNetworkAdapter, DistilledAdErrorInput } from "./AdAdapter.ts";
import {
  AdAdapterError,
  classifyAdAdapterError,
  formatAdMinorUnits,
  isValidIsoDay,
  normalizeAdCurrency,
  parseProposedDailyBudgetCents,
  recordAdAdapterErrorMetric,
  requireAdCurrency,
  requireApprovedCurrentBudget,
  requireRollbackWithinLimit,
  runningBudgetsOf,
  validateDailyMetricRange,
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
});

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
  (httpClient: HttpClient.HttpClient) =>
  <A, E extends DistilledAdErrorInput, C, CE extends DistilledAdErrorInput = never>(
    credentials: Layer.Layer<C, CE>,
    effect: Effect.Effect<A, E, C | HttpClient.HttpClient>,
  ): Effect.Effect<A, AdAdapterError> =>
    effect.pipe(
      Effect.provide(credentials),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError(classifyTikTokSdkError),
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
 * - Major-unit decimal budget conversion via `minorUnitsToMajorDecimal` / `majorDecimalToMinorUnits`
 * - Paused-by-default (`operation_status: "DISABLE"`) campaign creation
 * - Inspects TikTok's HTTP-200 JSON `code` field (`0` vs `40100/40102/40105`)
 * - Mandatory post-write live read verification via `getSmartPlusCampaign`
 */
export const makeTikTokAdsAdapter = (httpClient: HttpClient.HttpClient): AdNetworkAdapter => {
  const runTikTokDistilled = runTikTokDistilledWith(httpClient);

  const fetchCampaign = (
    accessToken: Redacted.Redacted<string>,
    { advertiserId, campaignId }: { readonly advertiserId: string; readonly campaignId: string },
  ) =>
    Effect.gen(function* () {
      const credentials = TikTokBusinessCredentials.fromAccessToken({ accessToken });
      const response = yield* runTikTokDistilled(
        credentials,
        getSmartPlusCampaign({
          advertiser_id: advertiserId,
          filtering: { campaign_ids: [campaignId] },
        }),
      );
      const data = yield* unwrapTikTokEnvelope(response, TikTokCampaignListDataSchema);

      return data.list?.[0];
    });

  const createPausedCampaign = (
    credentials: ReturnType<typeof TikTokBusinessCredentials.fromAccessToken>,
    {
      input,
      advertiserId,
      currency,
    }: {
      readonly input: Parameters<AdNetworkAdapter["applyAndVerify"]>[0];
      readonly advertiserId: string;
      readonly currency: string;
    },
  ) =>
    Effect.gen(function* () {
      const budgetMinor = yield* parseProposedDailyBudgetCents(
        "tiktok",
        input.proposedDailyBudgetCents,
        input.proposedValue,
      );
      const budgetDecimal = minorUnitsToMajorDecimal(budgetMinor, currency);
      const raw = yield* runTikTokDistilled(
        credentials,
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
      const live = yield* fetchCampaign(input.credentials.accessToken, {
        advertiserId,
        campaignId: created.campaign_id,
      });

      return {
        liveVerifiedValue: `${created.campaign_id}:${live?.operation_status ?? "DISABLE"}`,
        previousValueSnapshot: `delete:${created.campaign_id}`,
      };
    });

  const updateCampaignBudget = (
    credentials: ReturnType<typeof TikTokBusinessCredentials.fromAccessToken>,
    {
      input,
      beforeBudget,
      advertiserId,
      currency,
    }: {
      readonly input: Parameters<AdNetworkAdapter["applyAndVerify"]>[0];
      readonly beforeBudget: number | null | undefined;
      readonly advertiserId: string;
      readonly currency: string;
    },
  ) =>
    Effect.gen(function* () {
      const prevMinor = yield* requireApprovedCurrentBudget(
        "tiktok",
        majorDecimalToMinorUnits(beforeBudget ?? 0, currency),
        input,
        currency,
      );
      const nextMinor = yield* parseProposedDailyBudgetCents(
        "tiktok",
        input.proposedDailyBudgetCents,
        input.proposedValue,
      );
      const nextDecimal = minorUnitsToMajorDecimal(nextMinor, currency);
      const raw = yield* runTikTokDistilled(
        credentials,
        updateSmartPlusCampaign({
          advertiser_id: advertiserId,
          budget: nextDecimal,
          campaign_id: input.targetRef,
        }).pipe(TikTokBusinessRetry.none),
      );
      yield* unwrapTikTokEnvelope(raw, Schema.Unknown);

      const after = yield* fetchCampaign(input.credentials.accessToken, {
        advertiserId,
        campaignId: input.targetRef,
      });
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
    credentials: ReturnType<typeof TikTokBusinessCredentials.fromAccessToken>,
    {
      input,
      beforeBudget,
      beforeBudgetMode,
      beforeStatus,
      advertiserId,
    }: {
      readonly input: Parameters<AdNetworkAdapter["applyAndVerify"]>[0];
      readonly beforeBudget: number | null | undefined;
      readonly beforeBudgetMode: string | null | undefined;
      readonly beforeStatus: string | undefined;
      readonly advertiserId: string;
    },
  ) =>
    Effect.gen(function* () {
      // Verify live daily budget and budget_mode before resuming so infinite, lifetime, or hidden
      // high-budget campaigns cannot bypass approved caps.
      if (input.kind === "resumeCampaign" && input.proposedDailyBudgetCents !== undefined) {
        const currency = yield* requireAdCurrency("tiktok", input.credentials.currency);
        if (
          beforeBudgetMode === undefined ||
          beforeBudgetMode === null ||
          !TIKTOK_DAILY_BUDGET_MODES.has(beforeBudgetMode) ||
          beforeBudget === undefined ||
          beforeBudget === null ||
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
      const raw = yield* runTikTokDistilled(
        credentials,
        updateSmartPlusCampaignStatus({
          advertiser_id: advertiserId,
          campaign_ids: [input.targetRef],
          operation_status: nextStatus,
        }).pipe(TikTokBusinessRetry.none),
      );
      yield* unwrapTikTokEnvelope(raw, Schema.Unknown);

      const after = yield* fetchCampaign(input.credentials.accessToken, {
        advertiserId,
        campaignId: input.targetRef,
      });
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

  /**
   * TikTok's standard listings (`/campaign/get/`, `/adgroup/get/`), which
   * `@distilled.cloud/tiktok-business` has no operation for.
   */
  const getStandardList = (
    credentials: AdCredentials,
    path: "/adgroup/get/" | "/campaign/get/",
    page: number,
  ) =>
    httpClient
      .execute(
        HttpClientRequest.get(`${TikTokBusinessCredentials.DEFAULT_API_BASE_URL}${path}`).pipe(
          HttpClientRequest.setUrlParams({
            advertiser_id: credentials.externalAccountId,
            page: String(page),
            page_size: String(TIKTOK_LIST_PAGE_SIZE),
          }),
          HttpClientRequest.setHeader("access-token", Redacted.value(credentials.accessToken)),
          HttpClientRequest.acceptJson,
        ),
      )
      .pipe(
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.flatMap(HttpClientResponse.schemaBodyJson(TikTokEnvelopeSchema)),
        Effect.mapError((error) => classifyAdAdapterError("tiktok", error)),
      );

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
      const credentials = TikTokBusinessCredentials.fromAccessToken({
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
        return yield* createPausedCampaign(credentials, { input, advertiserId, currency });
      }

      const before = yield* fetchCampaign(input.credentials.accessToken, {
        advertiserId,
        campaignId: input.targetRef,
      });
      if (before === undefined) {
        return yield* new AdAdapterError({
          kind: "permission_denied",
          network: "tiktok",
          reason: `Cross-account or missing campaign: "${input.targetRef}" not found in TikTok advertiser "${advertiserId}"`,
        });
      }

      if (input.kind === "updateBudget") {
        const currency = yield* requireAdCurrency("tiktok", input.credentials.currency);
        return yield* updateCampaignBudget(credentials, {
          input,
          beforeBudget: before.budget,
          advertiserId,
          currency,
        });
      }

      return yield* updateCampaignStatus(credentials, {
        input,
        beforeBudget: before.budget,
        beforeBudgetMode: before.budget_mode,
        beforeStatus: before.operation_status,
        advertiserId,
      });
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
            getStandardList(credentials, "/campaign/get/", page).pipe(
              Effect.flatMap((raw) => unwrapTikTokEnvelope(raw, TikTokCampaignListDataSchema)),
            ),
          ),
          collectList((page) =>
            runTikTokDistilled(credentialsLayer, getSmartPlusCampaign(smartPlusPage(page))).pipe(
              Effect.flatMap((raw) => unwrapTikTokEnvelope(raw, TikTokCampaignListDataSchema)),
            ),
          ),
          collectList((page) =>
            getStandardList(credentials, "/adgroup/get/", page).pipe(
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
      const campaign = yield* fetchCampaign(credentials.accessToken, {
        advertiserId: credentials.externalAccountId,
        campaignId: targetRef,
      });
      if (campaign === undefined) {
        return yield* new AdAdapterError({
          kind: "permission_denied",
          network: "tiktok",
          reason: `Cross-account or missing campaign: "${targetRef}" not found in TikTok advertiser "${credentials.externalAccountId}"`,
        });
      }

      return {
        active: campaign.operation_status === "ENABLE",
        budgetRef: campaign.campaign_id,
        dailyBudgetCents: tiktokDailyBudgetCents(campaign, currency),
      };
    }, Effect.tapError(recordAdAdapterErrorMetric)),

    rollbackChange: Effect.fn(function* (input) {
      const credentials = TikTokBusinessCredentials.fromAccessToken({
        accessToken: input.credentials.accessToken,
      });
      const advertiserId = input.credentials.externalAccountId;

      if (input.previousValueSnapshot.startsWith("delete:")) {
        const createdId = input.previousValueSnapshot.slice("delete:".length);
        const raw = yield* runTikTokDistilled(
          credentials,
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
        yield* requireRollbackWithinLimit("tiktok", {
          restoredDailyBudgetCents: prevMinor,
          maxDailyBudgetCents: input.maxDailyBudgetCents,
          currency,
        });
        const raw = yield* runTikTokDistilled(
          credentials,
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
        if (input.previousValueSnapshot === "ENABLE" && input.maxDailyBudgetCents !== undefined) {
          const currency = yield* requireAdCurrency("tiktok", input.credentials.currency);
          const campaign = yield* fetchCampaign(input.credentials.accessToken, {
            advertiserId,
            campaignId: input.targetRef,
          });
          yield* requireRollbackWithinLimit("tiktok", {
            restoredDailyBudgetCents: tiktokDailyBudgetCents(campaign, currency),
            maxDailyBudgetCents: input.maxDailyBudgetCents,
            currency,
          });
        }
        const raw = yield* runTikTokDistilled(
          credentials,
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
