import * as MetaCredentials from "@distilled.cloud/meta-business/Credentials";
import {
  createAdAccountAdcreatives,
  createAdAccountAds,
  createAdAccountAdsets,
  createAdAccountCampaigns,
  getAdAccount,
  getCampaign,
  listAdAccountAdsets,
  listAdAccountCampaigns,
  listAdAccountInsights,
  updateCampaign,
} from "@distilled.cloud/meta-business/meta-business";
import * as MetaRetry from "@distilled.cloud/meta-business/Retry";
import {
  majorDecimalToMinorUnits,
  metaAmountToMinorUnits,
  minorUnitsToMetaAmount,
} from "@peal/shared/Ads";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { withAdvisoryLock } from "../../auth/AdvisoryLock.ts";
import type { AdNetworkAdapter } from "./AdAdapter.ts";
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
  runAdDistilled,
  validateDailyMetricRange,
  runningBudgetsOf,
} from "./AdAdapter.ts";

/**
 * Valid Meta Graph API v27+ Special Ad Categories (`FINANCIAL_PRODUCTS_SERVICES` replaced legacy `CREDIT`).
 */
export const META_SPECIAL_AD_CATEGORIES = [
  "HOUSING",
  "EMPLOYMENT",
  "FINANCIAL_PRODUCTS_SERVICES",
  "ISSUES_ELECTIONS_POLITICS",
] as const;

export const normalizeMetaSpecialAdCategory = (category: string): string =>
  category.trim().toUpperCase() === "CREDIT"
    ? "FINANCIAL_PRODUCTS_SERVICES"
    : category.trim().toUpperCase();

const MetaBucuEntrySchema = Schema.Struct({
  call_count: Schema.optionalKey(Schema.Finite),
  estimated_time_to_regain_access: Schema.optionalKey(Schema.Finite),
  total_cputime: Schema.optionalKey(Schema.Finite),
  total_time: Schema.optionalKey(Schema.Finite),
});

const MetaBucuHeaderSchema = Schema.fromJsonString(
  Schema.Record(Schema.String, Schema.Array(MetaBucuEntrySchema)),
);

export interface MetaAdUsageStatus {
  readonly maxPct: number;
  readonly regainAccessMinutes: number;
  readonly throttle: boolean;
}

/**
 * Evaluates Meta `X-Business-Use-Case-Usage` header (`estimated_time_to_regain_access` is in MINUTES).
 */
export const parseMetaAdAccountUsage = (
  rawHeader: string | null | undefined,
): MetaAdUsageStatus => {
  if (rawHeader === null || rawHeader === undefined || rawHeader.trim().length === 0) {
    return { maxPct: 0, regainAccessMinutes: 0, throttle: false };
  }
  const maybeUsageByAccount = Schema.decodeOption(MetaBucuHeaderSchema)(rawHeader);
  if (maybeUsageByAccount._tag === "None") {
    return { maxPct: 0, regainAccessMinutes: 0, throttle: false };
  }
  let maxPct = 0;
  let regainAccessMinutes = 0;
  for (const entries of Object.values(maybeUsageByAccount.value)) {
    for (const entry of entries) {
      maxPct = Math.max(
        maxPct,
        entry.call_count ?? 0,
        entry.total_cputime ?? 0,
        entry.total_time ?? 0,
      );
      regainAccessMinutes = Math.max(
        regainAccessMinutes,
        entry.estimated_time_to_regain_access ?? 0,
      );
    }
  }
  return { maxPct, regainAccessMinutes, throttle: maxPct >= 75 || regainAccessMinutes > 0 };
};

const toMetaAttributionWindows = (window: string): string[] => {
  if (window === "7d_click") {
    return ["7d_click"];
  }

  if (window === "28d_click" || window === "30d_click") {
    return ["28d_click"];
  }

  return ["7d_click", "1d_view"];
};

const toMetaMinorUnits = (raw: string | number | undefined, currency: string): number => {
  if (raw === undefined) {
    return 0;
  }

  const parsed = Number(raw);

  // Meta Insights returns `spend` and `action_values` in MAJOR currency units (e.g. "50000" HUF),
  // so convert using canonical ISO-4217 minor units (never Meta's integer budget offset).
  return Number.isFinite(parsed) ? Math.max(0, majorDecimalToMinorUnits(parsed, currency)) : 0;
};

const parseOptionalNonNegInt = (raw: string | undefined): number | null => {
  if (raw === undefined || raw.trim().length === 0) {
    return null;
  }

  const parsed = Number(raw);

  return Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : null;
};

const parseNonNegFloat = (raw: string | undefined): number => {
  if (raw === undefined || raw.trim().length === 0) {
    return 0;
  }

  const parsed = Number.parseFloat(raw);

  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
};

/** Reads a Graph API budget field. `null` when Meta reports none, as for budgets set per ad set. */
const parseMetaDailyBudget = (raw: string | undefined, currency: string): number | null => {
  if (raw === undefined || !/^\d+$/u.test(raw)) {
    return null;
  }

  const minorUnits = metaAmountToMinorUnits(Number.parseInt(raw, 10), currency);

  return minorUnits > 0 ? minorUnits : null;
};

const normalizeMetaAccountId = (raw: string): string => raw.trim().replace(/^act_/u, "");

/** Peal stores the bare account number. The Graph API only knows the ad account as `act_<number>`. */
const toMetaAdAccountNodeId = (externalAccountId: string): string =>
  `act_${normalizeMetaAccountId(externalAccountId)}`;

const verifyMetaCampaignOwnership = ({
  campaignAccountId,
  expectedAccountId,
  campaignId,
}: {
  readonly campaignAccountId: string | undefined;
  readonly expectedAccountId: string;
  readonly campaignId: string;
}): Effect.Effect<void, AdAdapterError> => {
  if (
    campaignAccountId === undefined ||
    normalizeMetaAccountId(campaignAccountId) !== normalizeMetaAccountId(expectedAccountId)
  ) {
    return Effect.fail(
      new AdAdapterError({
        kind: "permission_denied",
        network: "meta",
        reason: `Cross-account mutation blocked: campaign "${campaignId}" belongs to account "${campaignAccountId ?? "unknown"}", not "${expectedAccountId}"`,
      }),
    );
  }

  return Effect.void;
};

/**
 * Meta Ads adapter powered by `@distilled.cloud/meta-business` (Graph API v27.0):
 * - Month-to-date (`this_month`) campaign insights sync with explicit `action_attribution_windows` & `conversionAction`
 * - Cross-account ownership verification (`account_id` check) preventing Business Manager IDORs
 * - Full 1-click Boost creation (`campaign` -> `adset` with approved daily budget -> `adcreative` -> `ad`)
 * - Mandatory post-write live read verification via `getCampaign`
 * - 1-click rollback restoring `previousValueSnapshot`
 */
type MetaCredsLayer = ReturnType<typeof MetaCredentials.fromAccessToken>;

type MetaInsightsRow = NonNullable<
  Effect.Success<ReturnType<typeof listAdAccountInsights>>["data"]
>[number];

const collectMetaInsightRows = (
  httpClient: HttpClient.HttpClient,
  credentials: MetaCredsLayer,
  request: Parameters<typeof listAdAccountInsights.pages>[0],
): Effect.Effect<readonly MetaInsightsRow[], AdAdapterError> =>
  listAdAccountInsights.pages(request).pipe(
    Stream.runCollect,
    Effect.map((pages) => pages.flatMap((page) => page.data ?? [])),
    Effect.provide(credentials),
    Effect.provideService(HttpClient.HttpClient, httpClient),
    Effect.mapError((error) => classifyAdAdapterError("meta", error)),
  );

const extractMetaActionMetrics = (
  row: MetaInsightsRow,
  { conversionAction, currency }: { readonly conversionAction: string; readonly currency: string },
) => {
  const matchingAction = (row.actions ?? []).find(
    (action) => action.action_type === conversionAction,
  );
  const matchingValue = (row.action_values ?? []).find(
    (action) => action.action_type === conversionAction,
  );

  return {
    conversionValueMinorUnits: toMetaMinorUnits(matchingValue?.value, currency),
    conversions: parseNonNegFloat(matchingAction?.value),
  };
};

const buildMetaDailyRow = (input: {
  readonly attributionWindow: Parameters<
    NonNullable<AdNetworkAdapter["fetchDailyCampaignMetrics"]>
  >[0]["attributionWindow"];
  readonly conversionAction: string;
  readonly currency: NonNullable<ReturnType<typeof normalizeAdCurrency>>;
  readonly row: MetaInsightsRow;
}) => {
  const campaignId = input.row.campaign_id;
  const day = input.row.date_start;
  if (
    campaignId === undefined ||
    campaignId.length === 0 ||
    day === undefined ||
    !isValidIsoDay(day)
  ) {
    return [];
  }

  const { conversionValueMinorUnits, conversions } = extractMetaActionMetrics(input.row, {
    conversionAction: input.conversionAction,
    currency: input.currency,
  });

  return [
    {
      attributionWindow: input.attributionWindow,
      campaignName: input.row.campaign_name ?? campaignId,
      clicks: parseOptionalNonNegInt(input.row.clicks) ?? 0,
      conversionAction: input.conversionAction,
      conversionValueMinorUnits,
      conversions,
      currency: input.currency,
      day,
      externalCampaignId: campaignId,
      impressions: parseOptionalNonNegInt(input.row.impressions) ?? 0,
      network: "meta" as const,
      reach: parseOptionalNonNegInt(input.row.reach),
      spendMinorUnits: toMetaMinorUnits(input.row.spend, input.currency),
    },
  ];
};

const attachMetaBoostEntities = (
  httpClient: HttpClient.HttpClient,
  credentials: MetaCredsLayer,
  input: Parameters<AdNetworkAdapter["applyAndVerify"]>[0],
  campaignId: string,
  boostDailyBudgetCents: number,
  currency: string,
  cleanupCampaign: () => Effect.Effect<void>,
) =>
  Effect.gen(function* () {
    const adSetRes = yield* runAdDistilled(
      "meta",
      credentials,
      httpClient,
      createAdAccountAdsets({
        ad_account_id: toMetaAdAccountNodeId(input.credentials.externalAccountId),
        billing_event: "IMPRESSIONS",
        campaign_id: campaignId,
        daily_budget: minorUnitsToMetaAmount(boostDailyBudgetCents, currency),
        name: `${input.proposedValue} — Ad Set`,
        optimization_goal: "POST_ENGAGEMENT",
        status: "PAUSED",
        targeting: {
          geo_locations: { countries: ["US"] },
        },
      }).pipe(MetaRetry.none),
    ).pipe(Effect.tapError(cleanupCampaign));

    const maybeAdSetId = Schema.decodeUnknownOption(Schema.String)(adSetRes["id"]);
    const adSetId = maybeAdSetId._tag === "Some" ? maybeAdSetId.value : undefined;
    if (adSetId === undefined || adSetId.length === 0) {
      yield* cleanupCampaign();

      return yield* new AdAdapterError({
        kind: "unknown",
        network: "meta",
        reason: "Meta createAdAccountAdsets returned no adset id for boost",
      });
    }

    const creativeRes = yield* runAdDistilled(
      "meta",
      credentials,
      httpClient,
      createAdAccountAdcreatives({
        ad_account_id: toMetaAdAccountNodeId(input.credentials.externalAccountId),
        name: `${input.proposedValue} — Creative`,
        object_story_id: input.targetRef,
      }).pipe(MetaRetry.none),
    ).pipe(Effect.tapError(cleanupCampaign));

    const creativeId = creativeRes.id;
    if (creativeId === undefined || creativeId.length === 0) {
      yield* cleanupCampaign();

      return yield* new AdAdapterError({
        kind: "unknown",
        network: "meta",
        reason: "Meta createAdAccountAdcreatives returned no creative id for boost",
      });
    }

    yield* runAdDistilled(
      "meta",
      credentials,
      httpClient,
      createAdAccountAds({
        ad_account_id: toMetaAdAccountNodeId(input.credentials.externalAccountId),
        adset_id: adSetId,
        creative: { id: creativeId, object_story_id: input.targetRef },
        name: `${input.proposedValue} — Ad`,
        status: "PAUSED",
      }).pipe(MetaRetry.none),
    ).pipe(Effect.tapError(cleanupCampaign));
  });

const createPausedMetaCampaign = (
  httpClient: HttpClient.HttpClient,
  credentials: MetaCredsLayer,
  input: Parameters<AdNetworkAdapter["applyAndVerify"]>[0],
) =>
  Effect.gen(function* () {
    // Require native currency and validate daily budget BEFORE creating any Meta entities.
    const setsCampaignBudget =
      input.kind === "createPausedCampaign" && (input.proposedDailyBudgetCents ?? 0) > 0;
    const currency =
      input.kind === "boostOrganicPost" || setsCampaignBudget
        ? yield* requireAdCurrency("meta", input.credentials.currency)
        : undefined;
    const boostDailyBudgetCents =
      input.kind === "boostOrganicPost"
        ? yield* parseProposedDailyBudgetCents(
            "meta",
            input.proposedDailyBudgetCents,
            input.proposedValue,
          )
        : undefined;

    const created = yield* runAdDistilled(
      "meta",
      credentials,
      httpClient,
      createAdAccountCampaigns({
        ad_account_id: toMetaAdAccountNodeId(input.credentials.externalAccountId),
        // A boost has its budget on the ad set instead.
        ...(setsCampaignBudget && currency !== undefined
          ? { daily_budget: minorUnitsToMetaAmount(input.proposedDailyBudgetCents ?? 0, currency) }
          : {}),
        name: input.proposedValue,
        objective: "OUTCOME_ENGAGEMENT",
        special_ad_categories: [],
        status: "PAUSED",
      }).pipe(MetaRetry.none),
    );

    const newId = created.id;
    if (newId === undefined || newId.length === 0) {
      return yield* new AdAdapterError({
        kind: "unknown",
        network: "meta",
        reason: "Meta createAdAccountCampaigns returned no campaign id",
      });
    }

    const cleanupCampaign = () =>
      updateCampaign({ campaign_id: newId, status: "DELETED" }).pipe(
        MetaRetry.none,
        Effect.provide(credentials),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.ignore,
      );

    if (
      input.kind === "boostOrganicPost" &&
      boostDailyBudgetCents !== undefined &&
      currency !== undefined
    ) {
      yield* attachMetaBoostEntities(
        httpClient,
        credentials,
        input,
        newId,
        boostDailyBudgetCents,
        currency,
        cleanupCampaign,
      );
    }

    const verified = yield* runAdDistilled(
      "meta",
      credentials,
      httpClient,
      getCampaign({
        campaign_id: newId,
        fields: ["id", "account_id", "status", "name"],
      }),
    ).pipe(Effect.tapError(cleanupCampaign));

    return {
      liveVerifiedValue: `${verified.id ?? newId}:${verified.status ?? "PAUSED"}`,
      previousValueSnapshot: `delete:${newId}`,
    };
  });

const applyExistingMetaCampaignUpdate = (
  httpClient: HttpClient.HttpClient,
  credentials: MetaCredsLayer,
  input: Parameters<AdNetworkAdapter["applyAndVerify"]>[0],
  before: { readonly daily_budget?: string | undefined; readonly status?: string | undefined },
) =>
  Effect.gen(function* () {
    if (input.kind === "updateBudget") {
      const currency = yield* requireAdCurrency("meta", input.credentials.currency);
      if (before.daily_budget === undefined || !/^\d+$/u.test(before.daily_budget)) {
        return yield* new AdAdapterError({
          kind: "invalid_request",
          network: "meta",
          reason: `Could not resolve live Meta campaign daily_budget for ${input.targetRef}`,
        });
      }
      const liveCents = metaAmountToMinorUnits(Number.parseInt(before.daily_budget, 10), currency);
      const startCents = yield* requireApprovedCurrentBudget("meta", liveCents, input, currency);
      const safeCents = yield* parseProposedDailyBudgetCents(
        "meta",
        input.proposedDailyBudgetCents,
        input.proposedValue,
      );
      const metaAmount = minorUnitsToMetaAmount(safeCents, currency);

      yield* runAdDistilled(
        "meta",
        credentials,
        httpClient,
        updateCampaign({
          campaign_id: input.targetRef,
          daily_budget: metaAmount,
        }).pipe(MetaRetry.none),
      );

      return {
        expectedValue: String(metaAmount),
        previousValueSnapshot:
          startCents === liveCents
            ? before.daily_budget
            : String(minorUnitsToMetaAmount(startCents, currency)),
      };
    }

    // Verify live daily budget before resuming so hidden high-budget, lifetime, or ad-set-budget
    // campaigns cannot bypass caps. Fail closed if no positive live daily_budget can be read.
    if (input.kind === "resumeCampaign" && input.proposedDailyBudgetCents !== undefined) {
      const currency = yield* requireAdCurrency("meta", input.credentials.currency);
      const rawBudget = before.daily_budget;
      if (
        rawBudget === undefined ||
        !/^\d+$/u.test(rawBudget) ||
        Number.parseInt(rawBudget, 10) <= 0
      ) {
        return yield* new AdAdapterError({
          kind: "invalid_request",
          network: "meta",
          reason: `Refusing to resume Meta campaign "${input.targetRef}": could not verify a positive live daily_budget against approved cap`,
        });
      }
      const liveMetaAmount = Number.parseInt(rawBudget, 10);
      const liveDailyBudgetMinor = metaAmountToMinorUnits(liveMetaAmount, currency);
      if (liveDailyBudgetMinor > input.proposedDailyBudgetCents) {
        return yield* new AdAdapterError({
          kind: "invalid_request",
          network: "meta",
          reason: `Refusing to resume Meta campaign: live daily budget (${formatAdMinorUnits(liveDailyBudgetMinor, currency)}) exceeds approved budget (${formatAdMinorUnits(input.proposedDailyBudgetCents, currency)})`,
        });
      }
    }

    const nextStatus = input.kind === "pauseCampaign" ? "PAUSED" : "ACTIVE";
    yield* runAdDistilled(
      "meta",
      credentials,
      httpClient,
      updateCampaign({
        campaign_id: input.targetRef,
        status: nextStatus,
      }).pipe(MetaRetry.none),
    );

    return {
      expectedValue: nextStatus,
      previousValueSnapshot: before.status ?? "PAUSED",
    };
  });

export const makeMetaAdsAdapter = (httpClient: HttpClient.HttpClient): AdNetworkAdapter => ({
  applyAndVerify: (input) =>
    withAdvisoryLock(
      `meta_ads_write:${normalizeMetaAccountId(input.credentials.externalAccountId)}`,
      Effect.gen(function* () {
        const credentials = MetaCredentials.fromAccessToken({
          accessToken: input.credentials.accessToken,
        });

        if (input.kind === "createPausedCampaign" || input.kind === "boostOrganicPost") {
          return yield* createPausedMetaCampaign(httpClient, credentials, input);
        }

        if (input.kind === "addNegativeKeyword") {
          return yield* new AdAdapterError({
            kind: "invalid_request",
            network: "meta",
            reason: 'Meta Ads adapter does not support kind "addNegativeKeyword"',
          });
        }

        const before = yield* getCampaign({
          campaign_id: input.targetRef,
          fields: ["id", "account_id", "status", "daily_budget"],
        }).pipe(
          Effect.provide(credentials),
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.mapError((error) => classifyAdAdapterError("meta", error)),
        );

        yield* verifyMetaCampaignOwnership({
          campaignAccountId: before.account_id,
          expectedAccountId: input.credentials.externalAccountId,
          campaignId: input.targetRef,
        });

        const { expectedValue, previousValueSnapshot } = yield* applyExistingMetaCampaignUpdate(
          httpClient,
          credentials,
          input,
          before,
        );

        const after = yield* getCampaign({
          campaign_id: input.targetRef,
          fields: ["id", "account_id", "status", "daily_budget"],
        }).pipe(
          Effect.provide(credentials),
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.mapError((error) => classifyAdAdapterError("meta", error)),
        );

        const liveVerifiedValue =
          input.kind === "updateBudget" ? (after.daily_budget ?? "") : (after.status ?? "");

        if (liveVerifiedValue !== expectedValue) {
          return yield* new AdAdapterError({
            kind: "unknown",
            network: "meta",
            reason: `Post-write live verification mismatch: expected "${expectedValue}", got "${liveVerifiedValue}"`,
          });
        }

        return {
          liveVerifiedValue,
          previousValueSnapshot,
        };
      }),
    ).pipe(
      Effect.mapError((error) =>
        Schema.is(AdAdapterError)(error) ? error : classifyAdAdapterError("meta", error),
      ),
      Effect.tapError(recordAdAdapterErrorMetric),
    ),

  fetchRunningBudgets: Effect.fn(function* (credentials) {
    const currency = yield* requireAdCurrency("meta", credentials.currency);
    const credentialsLayer = MetaCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });
    const request = {
      ad_account_id: toMetaAdAccountNodeId(credentials.externalAccountId),
      effective_status: ["ACTIVE"],
      limit: 200,
    };

    // A campaign has its budget on the campaign or on its ad sets, never on both.
    const [campaignPages, adSetPages] = yield* Effect.all(
      [
        Stream.runCollect(
          listAdAccountCampaigns.pages({ ...request, fields: ["id", "daily_budget"] }),
        ),
        Stream.runCollect(
          listAdAccountAdsets.pages({
            ...request,
            fields: ["id", "campaign_id", "daily_budget"],
          }),
        ),
      ],
      { concurrency: 2 },
    ).pipe(
      Effect.provide(credentialsLayer),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((error) => classifyAdAdapterError("meta", error)),
    );
    const campaigns = campaignPages.flatMap((page) => page.data ?? []);
    const adSets = adSetPages.flatMap((page) => page.data ?? []);

    return runningBudgetsOf([
      ...campaigns.map((campaign) => ({
        dailyBudgetCents: parseMetaDailyBudget(campaign.daily_budget, currency),
        targetRef: campaign.id ?? "unknown",
      })),
      ...adSets.map((adSet) => ({
        dailyBudgetCents: parseMetaDailyBudget(adSet.daily_budget, currency),
        targetRef: adSet.campaign_id ?? adSet.id ?? "unknown",
      })),
    ]);
  }, Effect.tapError(recordAdAdapterErrorMetric)),

  fetchAccountCurrency: Effect.fn(function* (credentials) {
    const credentialsLayer = MetaCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });
    const account = yield* getAdAccount({
      ad_account_id: toMetaAdAccountNodeId(credentials.externalAccountId),
      fields: ["currency"],
    }).pipe(
      Effect.provide(credentialsLayer),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((error) => classifyAdAdapterError("meta", error)),
    );

    return normalizeAdCurrency(account.currency) ?? null;
  }, Effect.tapError(recordAdAdapterErrorMetric)),

  fetchMonthSpend: Effect.fn(function* (credentials) {
    const currency = yield* requireAdCurrency("meta", credentials.currency);
    // Meta leaves archived and deleted campaigns out of a list it breaks down by `level`, and
    // counts them in the account's own total.
    const rows = yield* collectMetaInsightRows(
      httpClient,
      MetaCredentials.fromAccessToken({ accessToken: credentials.accessToken }),
      {
        ad_account_id: toMetaAdAccountNodeId(credentials.externalAccountId),
        date_preset: "this_month",
        fields: ["spend"],
      },
    );

    return rows.reduce((total, row) => total + toMetaMinorUnits(row.spend, currency), 0);
  }, Effect.tapError(recordAdAdapterErrorMetric)),

  fetchCampaignSnapshots: Effect.fn(function* ({
    attributionWindow,
    conversionAction,
    credentials,
  }) {
    const currency = yield* requireAdCurrency("meta", credentials.currency);
    const credentialsLayer = MetaCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    // Archived and deleted campaigns are never in this list: `fetchMonthSpend` counts them.
    const rows = yield* collectMetaInsightRows(httpClient, credentialsLayer, {
      action_attribution_windows: toMetaAttributionWindows(attributionWindow),
      ad_account_id: toMetaAdAccountNodeId(credentials.externalAccountId),
      date_preset: "this_month",
      fields: [
        "campaign_id",
        "campaign_name",
        "clicks",
        "impressions",
        "spend",
        "actions",
        "action_values",
      ],
      level: "campaign",
      limit: 200,
    });

    return rows.flatMap((row) => {
      const campaignId = row.campaign_id;
      if (campaignId === undefined || campaignId.length === 0) {
        return [];
      }

      const { conversionValueMinorUnits, conversions } = extractMetaActionMetrics(row, {
        conversionAction,
        currency,
      });

      return [
        {
          attributionWindow,
          campaignName: row.campaign_name ?? campaignId,
          clicks: parseOptionalNonNegInt(row.clicks) ?? 0,
          conversionAction,
          conversionValueUsdCents: conversionValueMinorUnits,
          conversions,
          currency,
          externalCampaignId: campaignId,
          impressions: parseOptionalNonNegInt(row.impressions) ?? 0,
          network: "meta" as const,
          spendUsdCents: toMetaMinorUnits(row.spend, currency),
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
    const range = yield* validateDailyMetricRange("meta", { since, until });
    const currency = yield* requireAdCurrency("meta", credentials.currency);
    const credentialsLayer = MetaCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    const rows = yield* collectMetaInsightRows(httpClient, credentialsLayer, {
      action_attribution_windows: toMetaAttributionWindows(attributionWindow),
      ad_account_id: toMetaAdAccountNodeId(credentials.externalAccountId),
      fields: [
        "campaign_id",
        "campaign_name",
        "date_start",
        "impressions",
        "reach",
        "clicks",
        "spend",
        "actions",
        "action_values",
      ],
      level: "campaign",
      limit: 200,
      time_increment: "1",
      time_range: { since: range.since, until: range.until },
    });

    return rows.flatMap((row) =>
      buildMetaDailyRow({
        attributionWindow,
        conversionAction,
        currency,
        row,
      }),
    );
  }, Effect.tapError(recordAdAdapterErrorMetric)),

  network: "meta",

  readCampaignBudget: Effect.fn(function* ({ credentials, targetRef }) {
    const currency = yield* requireAdCurrency("meta", credentials.currency);
    const campaign = yield* runAdDistilled(
      "meta",
      MetaCredentials.fromAccessToken({ accessToken: credentials.accessToken }),
      httpClient,
      getCampaign({
        campaign_id: targetRef,
        fields: ["id", "account_id", "status", "daily_budget"],
      }),
    );
    yield* verifyMetaCampaignOwnership({
      campaignAccountId: campaign.account_id,
      expectedAccountId: credentials.externalAccountId,
      campaignId: targetRef,
    });

    return {
      active: campaign.status === "ACTIVE",
      budgetRef: campaign.id ?? targetRef,
      dailyBudgetCents: parseMetaDailyBudget(campaign.daily_budget, currency),
    };
  }, Effect.tapError(recordAdAdapterErrorMetric)),

  rollbackChange: (input) =>
    withAdvisoryLock(
      `meta_ads_write:${normalizeMetaAccountId(input.credentials.externalAccountId)}`,
      Effect.gen(function* () {
        const credentials = MetaCredentials.fromAccessToken({
          accessToken: input.credentials.accessToken,
        });

        if (input.previousValueSnapshot.startsWith("delete:")) {
          const createdCampaignId = input.previousValueSnapshot.slice("delete:".length);
          if (createdCampaignId.length === 0) {
            return yield* new AdAdapterError({
              kind: "invalid_request",
              network: "meta",
              reason: "Missing created campaign id in delete rollback snapshot",
            });
          }

          const existing = yield* getCampaign({
            campaign_id: createdCampaignId,
            fields: ["id", "account_id"],
          }).pipe(
            Effect.provide(credentials),
            Effect.provideService(HttpClient.HttpClient, httpClient),
          );

          yield* verifyMetaCampaignOwnership({
            campaignAccountId: existing.account_id,
            expectedAccountId: input.credentials.externalAccountId,
            campaignId: createdCampaignId,
          });

          yield* runAdDistilled(
            "meta",
            credentials,
            httpClient,
            updateCampaign({
              campaign_id: createdCampaignId,
              status: "DELETED",
            }).pipe(MetaRetry.none),
          );

          return { reverted: true };
        }

        const existing = yield* runAdDistilled(
          "meta",
          credentials,
          httpClient,
          getCampaign({
            campaign_id: input.targetRef,
            fields: ["id", "account_id", "daily_budget"],
          }),
        );

        yield* verifyMetaCampaignOwnership({
          campaignAccountId: existing.account_id,
          expectedAccountId: input.credentials.externalAccountId,
          campaignId: input.targetRef,
        });

        if (/^\d+$/u.test(input.previousValueSnapshot)) {
          const prevCents = Number.parseInt(input.previousValueSnapshot, 10);
          if (input.maxDailyBudgetCents !== undefined) {
            const currency = yield* requireAdCurrency("meta", input.credentials.currency);
            yield* requireRollbackWithinLimit("meta", {
              restoredDailyBudgetCents: metaAmountToMinorUnits(prevCents, currency),
              maxDailyBudgetCents: input.maxDailyBudgetCents,
              currency,
            });
          }
          yield* runAdDistilled(
            "meta",
            credentials,
            httpClient,
            updateCampaign({
              campaign_id: input.targetRef,
              daily_budget: Number.isFinite(prevCents) ? prevCents : 0,
            }).pipe(MetaRetry.none),
          );

          return { reverted: true };
        }

        if (input.previousValueSnapshot === "ACTIVE" || input.previousValueSnapshot === "PAUSED") {
          if (input.previousValueSnapshot === "ACTIVE" && input.maxDailyBudgetCents !== undefined) {
            const currency = yield* requireAdCurrency("meta", input.credentials.currency);
            yield* requireRollbackWithinLimit("meta", {
              restoredDailyBudgetCents: parseMetaDailyBudget(existing.daily_budget, currency),
              maxDailyBudgetCents: input.maxDailyBudgetCents,
              currency,
            });
          }
          yield* runAdDistilled(
            "meta",
            credentials,
            httpClient,
            updateCampaign({
              campaign_id: input.targetRef,
              status: input.previousValueSnapshot,
            }).pipe(MetaRetry.none),
          );

          return { reverted: true };
        }

        return yield* new AdAdapterError({
          kind: "invalid_request",
          network: "meta",
          reason: `Unsupported rollback snapshot "${input.previousValueSnapshot}"`,
        });
      }),
    ).pipe(
      Effect.mapError((error) =>
        Schema.is(AdAdapterError)(error) ? error : classifyAdAdapterError("meta", error),
      ),
      Effect.tapError(recordAdAdapterErrorMetric),
    ),
});
