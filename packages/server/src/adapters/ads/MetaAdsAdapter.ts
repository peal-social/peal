import {
  createAdAccountCampaigns,
  getAdAccount,
  listAdAccountAdsets,
  listAdAccountCampaigns,
  listAdAccountInsights,
  updateCampaign,
} from "@distilled.cloud/meta-business/meta-business";
import {
  majorDecimalToMinorUnits,
  maxAdCampaignNameLength,
  metaAmountToMinorUnits,
  minorUnitsToMetaAmount,
} from "@peal/shared/Ads";
import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { withAdvisoryLock } from "../../auth/AdvisoryLock.ts";
import type {
  AdNetworkAdapter,
  ApplyAdChangeInput,
  LiveCampaignBudget,
  RollbackAdChangeInput,
} from "./AdAdapter.ts";
import {
  AdAdapterError,
  beforeWriting,
  classifyAdAdapterError,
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
} from "./AdAdapter.ts";
import type { MetaAdsConnection, MetaCampaign } from "./MetaAdsConnection.ts";
import {
  connectMetaAds,
  normalizeMetaAccountId,
  readMeta,
  readOwnMetaCampaign,
  writeMeta,
} from "./MetaAdsConnection.ts";
import { createMetaBoost, verifyPausedMetaCampaign } from "./MetaBoost.ts";
import {
  parseMetaDailyBudget,
  readMetaCampaignMetadata,
  readMetaDailyBudget,
} from "./MetaCampaignBudget.ts";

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

type MetaInsightsRow = NonNullable<
  Effect.Success<ReturnType<typeof listAdAccountInsights>>["data"]
>[number];

const collectMetaInsightRows = (
  connection: MetaAdsConnection,
  request: Omit<Parameters<typeof listAdAccountInsights.pages>[0], "ad_account_id">,
): Effect.Effect<readonly MetaInsightsRow[], AdAdapterError> =>
  readMeta(
    connection,
    Stream.runCollect(
      listAdAccountInsights.pages({ ...request, ad_account_id: connection.accountNodeId }),
    ),
  ).pipe(Effect.map((pages) => pages.flatMap((page) => page.data ?? [])));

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

/** The campaign's own daily budget, or Meta's required answer about ad set budgets without one. */
const newCampaignBudget = Effect.fnUntraced(function* ({
  credentials,
  proposedDailyBudgetCents = 0,
}: ApplyAdChangeInput) {
  if (proposedDailyBudgetCents <= 0) {
    return { is_adset_budget_sharing_enabled: false };
  }

  const currency = yield* requireAdCurrency("meta", credentials.currency);

  return { daily_budget: minorUnitsToMetaAmount(proposedDailyBudgetCents, currency) };
});

const createPausedMetaCampaign = Effect.fnUntraced(function* (
  connection: MetaAdsConnection,
  input: ApplyAdChangeInput,
) {
  const budget = yield* beforeWriting(newCampaignBudget(input));
  const created = yield* writeMeta(
    connection,
    createAdAccountCampaigns({
      ...budget,
      ad_account_id: connection.accountNodeId,
      buying_type: "AUCTION",
      name: input.proposedValue,
      objective: "OUTCOME_ENGAGEMENT",
      special_ad_categories: [],
      status: "PAUSED",
    }),
  );

  if (created.id === undefined || created.id.length === 0) {
    return yield* new AdAdapterError({
      kind: "unknown",
      network: "meta",
      reason: "Meta createAdAccountCampaigns returned no campaign id",
    });
  }

  return yield* verifyPausedMetaCampaign(connection, created.id);
});

interface MetaCampaignUpdate {
  readonly expectedValue: string;
  readonly previousValueSnapshot: string;
  readonly request: Omit<Parameters<typeof updateCampaign>[0], "campaign_id">;
}

/** Works out a budget change, from the budget the owner approved it from. */
const planBudgetUpdate = Effect.fnUntraced(function* (
  input: ApplyAdChangeInput,
  { daily_budget: dailyBudget }: MetaCampaign,
) {
  const currency = yield* requireAdCurrency("meta", input.credentials.currency);
  if (dailyBudget === undefined || !/^\d+$/u.test(dailyBudget)) {
    return yield* new AdAdapterError({
      kind: "invalid_request",
      network: "meta",
      reason: `Meta campaign "${input.targetRef}" has no daily budget of its own to change. Its ad sets may have one each.`,
    });
  }

  const liveCents = metaAmountToMinorUnits(Number.parseInt(dailyBudget, 10), currency);
  const startCents = yield* requireApprovedCurrentBudget("meta", liveCents, input, currency);
  const nextCents = yield* parseProposedDailyBudgetCents(
    "meta",
    input.proposedDailyBudgetCents,
    input.proposedValue,
  );
  const metaAmount = minorUnitsToMetaAmount(nextCents, currency);

  return {
    expectedValue: String(metaAmount),
    previousValueSnapshot:
      startCents === liveCents ? dailyBudget : String(minorUnitsToMetaAmount(startCents, currency)),
    request: { daily_budget: metaAmount },
  };
});

/**
 * Refuses to start a campaign that would spend more a day than the owner approved, or an amount
 * Peal can't tell: a lifetime budget, or an ad set without a daily one.
 */
const requireResumableBudget = Effect.fnUntraced(function* (
  connection: MetaAdsConnection,
  { credentials, proposedDailyBudgetCents, targetRef }: ApplyAdChangeInput,
  campaign: MetaCampaign,
) {
  if (proposedDailyBudgetCents === undefined) {
    return;
  }

  const currency = yield* requireAdCurrency("meta", credentials.currency);
  const { dailyBudgetCents } = yield* readMetaDailyBudget(connection, {
    campaign,
    campaignId: targetRef,
    currency,
  });

  if (dailyBudgetCents === null) {
    return yield* new AdAdapterError({
      kind: "invalid_request",
      network: "meta",
      reason: `Refusing to resume Meta campaign "${targetRef}": could not verify a positive live daily budget against the approved one. The campaign, or every ad set that starts with it, needs a daily budget.`,
    });
  }

  if (dailyBudgetCents > proposedDailyBudgetCents) {
    return yield* new AdAdapterError({
      kind: "invalid_request",
      network: "meta",
      reason: `Refusing to resume Meta campaign: live daily budget (${formatAdMinorUnits(dailyBudgetCents, currency)}) exceeds approved budget (${formatAdMinorUnits(proposedDailyBudgetCents, currency)})`,
    });
  }
});

/** Reads the campaign and settles what to send, before anything is written. */
const planMetaCampaignUpdate = Effect.fnUntraced(function* (
  connection: MetaAdsConnection,
  input: ApplyAdChangeInput,
) {
  const campaign = yield* readOwnMetaCampaign(connection, input.targetRef);
  if (input.kind === "updateBudget") {
    return (yield* planBudgetUpdate(input, campaign)) satisfies MetaCampaignUpdate;
  }

  if (input.kind === "resumeCampaign") {
    yield* requireResumableBudget(connection, input, campaign);
  }

  const status = input.kind === "pauseCampaign" ? "PAUSED" : "ACTIVE";

  return {
    expectedValue: status,
    previousValueSnapshot: campaign.status ?? "PAUSED",
    request: { status },
  };
});

const updateExistingMetaCampaign = Effect.fnUntraced(function* (
  connection: MetaAdsConnection,
  input: ApplyAdChangeInput,
) {
  const plan: MetaCampaignUpdate = yield* beforeWriting(planMetaCampaignUpdate(connection, input));
  yield* writeMeta(connection, updateCampaign({ ...plan.request, campaign_id: input.targetRef }));

  const after = yield* readOwnMetaCampaign(connection, input.targetRef);
  const liveVerifiedValue =
    (input.kind === "updateBudget" ? after.daily_budget : after.status) ?? "";
  if (liveVerifiedValue !== plan.expectedValue) {
    return yield* new AdAdapterError({
      kind: "unknown",
      network: "meta",
      reason: `Post-write live verification mismatch: expected "${plan.expectedValue}", got "${liveVerifiedValue}"`,
    });
  }

  return { liveVerifiedValue, previousValueSnapshot: plan.previousValueSnapshot };
});

const isRemoved = (status: string | undefined): boolean =>
  status === "DELETED" || status === "ARCHIVED";

/** Removes the campaign a change created. */
const removeCreatedCampaign = Effect.fnUntraced(function* (
  connection: MetaAdsConnection,
  campaignId: string,
) {
  if (campaignId.length === 0) {
    return yield* new AdAdapterError({
      kind: "invalid_request",
      network: "meta",
      nothingWritten: true,
      reason: "Missing created campaign id in delete rollback snapshot",
    });
  }

  // An earlier attempt may have removed it already, and Meta refuses to remove it twice.
  const before = yield* beforeWriting(readOwnMetaCampaign(connection, campaignId));
  if (!isRemoved(before.status)) {
    yield* writeMeta(connection, updateCampaign({ campaign_id: campaignId, status: "DELETED" }));
  }

  const { status } = yield* readOwnMetaCampaign(connection, campaignId);

  return yield* requireRolledBack("meta", {
    expectedValue: "DELETED",
    isRestored: isRemoved(status),
    liveValue: status ?? "",
  });
});

/** Puts back the daily budget a change replaced. */
const restoreMetaBudget = Effect.fnUntraced(function* (
  connection: MetaAdsConnection,
  { credentials, maxDailyBudgetCents, previousValueSnapshot, targetRef }: RollbackAdChangeInput,
) {
  const metaAmount = Number.parseInt(previousValueSnapshot, 10);
  if (maxDailyBudgetCents !== undefined) {
    const currency = yield* beforeWriting(requireAdCurrency("meta", credentials.currency));
    yield* beforeWriting(
      requireRollbackWithinLimit("meta", {
        currency,
        maxDailyBudgetCents,
        restoredDailyBudgetCents: metaAmountToMinorUnits(metaAmount, currency),
      }),
    );
  }

  yield* writeMeta(
    connection,
    updateCampaign({ campaign_id: targetRef, daily_budget: metaAmount }),
  );

  const { daily_budget: liveValue = "" } = yield* readOwnMetaCampaign(connection, targetRef);

  return yield* requireRolledBack("meta", {
    expectedValue: String(metaAmount),
    isRestored: liveValue === String(metaAmount),
    liveValue,
  });
});

/** Starts or stops a campaign again, as it was before a change. */
const restoreMetaStatus = Effect.fnUntraced(function* (
  connection: MetaAdsConnection,
  { credentials, maxDailyBudgetCents, targetRef }: RollbackAdChangeInput,
  { campaign, status }: { readonly campaign: MetaCampaign; readonly status: "ACTIVE" | "PAUSED" },
) {
  if (status === "ACTIVE" && maxDailyBudgetCents !== undefined) {
    const currency = yield* beforeWriting(requireAdCurrency("meta", credentials.currency));
    const { dailyBudgetCents } = yield* beforeWriting(
      readMetaDailyBudget(connection, { campaign, campaignId: targetRef, currency }),
    );
    yield* beforeWriting(
      requireRollbackWithinLimit("meta", {
        currency,
        maxDailyBudgetCents,
        restoredDailyBudgetCents: dailyBudgetCents,
      }),
    );
  }

  yield* writeMeta(connection, updateCampaign({ campaign_id: targetRef, status }));

  const { status: liveValue = "" } = yield* readOwnMetaCampaign(connection, targetRef);

  return yield* requireRolledBack("meta", {
    expectedValue: status,
    isRestored: liveValue === status,
    liveValue,
  });
});

const rollBackMetaChange = Effect.fnUntraced(function* (
  connection: MetaAdsConnection,
  input: RollbackAdChangeInput,
) {
  const { previousValueSnapshot, targetRef } = input;
  if (previousValueSnapshot.startsWith("delete:")) {
    return yield* removeCreatedCampaign(connection, previousValueSnapshot.slice("delete:".length));
  }

  const campaign = yield* beforeWriting(readOwnMetaCampaign(connection, targetRef));
  if (/^\d+$/u.test(previousValueSnapshot)) {
    return yield* restoreMetaBudget(connection, input);
  }

  if (previousValueSnapshot === "ACTIVE" || previousValueSnapshot === "PAUSED") {
    return yield* restoreMetaStatus(connection, input, {
      campaign,
      status: previousValueSnapshot,
    });
  }

  return yield* new AdAdapterError({
    kind: "invalid_request",
    network: "meta",
    nothingWritten: true,
    reason: `Unsupported rollback snapshot "${previousValueSnapshot}"`,
  });
});

/** Lets one write at a time through to an ad account, across every server. */
const withMetaWriteLock = <A, E extends AdAdapterError, R>(
  { externalAccountId }: MetaAdsConnection,
  write: Effect.Effect<A, E, R>,
) =>
  withAdvisoryLock(`meta_ads_write:${normalizeMetaAccountId(externalAccountId)}`, write).pipe(
    Effect.mapError((error) =>
      Schema.is(AdAdapterError)(error) ? error : classifyAdAdapterError("meta", error),
    ),
    Effect.tapError(recordAdAdapterErrorMetric),
  );

/**
 * Meta Ads adapter powered by `@distilled.cloud/meta-business` (Graph API v27.0):
 * - Month-to-date (`this_month`) campaign insights sync with explicit `action_attribution_windows` & `conversionAction`
 * - Cross-account ownership verification (`account_id` check) preventing Business Manager IDORs
 * - Boosts of published posts, budgets set on ad sets included (`MetaBoost.ts`, `MetaCampaignBudget.ts`)
 * - A live read after every write and every rollback
 */
export const makeMetaAdsAdapter = (httpClient: HttpClient.HttpClient): AdNetworkAdapter => ({
  applyAndVerify: (input) => {
    const connection = connectMetaAds(httpClient, input.credentials);
    const apply = Effect.gen(function* () {
      if (input.kind === "boostOrganicPost") {
        return yield* createMetaBoost(connection, input);
      }

      if (input.kind === "createPausedCampaign") {
        return yield* createPausedMetaCampaign(connection, input);
      }

      if (input.kind === "addNegativeKeyword") {
        return yield* new AdAdapterError({
          kind: "invalid_request",
          network: "meta",
          nothingWritten: true,
          reason: 'Meta Ads adapter does not support kind "addNegativeKeyword"',
        });
      }

      return yield* updateExistingMetaCampaign(connection, input);
    });

    return withMetaWriteLock(connection, apply);
  },

  fetchRunningBudgets: Effect.fn(function* (credentials) {
    const currency = yield* requireAdCurrency("meta", credentials.currency);
    const connection = connectMetaAds(httpClient, credentials);
    const request = {
      ad_account_id: connection.accountNodeId,
      effective_status: ["ACTIVE"],
      limit: 200,
    };

    // A campaign has its budget on the campaign or on its ad sets, never on both.
    const [campaignPages, adSetPages] = yield* Effect.all(
      [
        readMeta(
          connection,
          Stream.runCollect(
            listAdAccountCampaigns.pages({ ...request, fields: ["id", "daily_budget"] }),
          ),
        ),
        readMeta(
          connection,
          Stream.runCollect(
            listAdAccountAdsets.pages({
              ...request,
              fields: ["id", "campaign_id", "daily_budget"],
            }),
          ),
        ),
      ],
      { concurrency: 2 },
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
    const connection = connectMetaAds(httpClient, credentials);
    const account = yield* readMeta(
      connection,
      getAdAccount({ ad_account_id: connection.accountNodeId, fields: ["currency"] }),
    );

    return normalizeAdCurrency(account.currency) ?? null;
  }, Effect.tapError(recordAdAdapterErrorMetric)),

  fetchMonthSpend: Effect.fn(function* (credentials) {
    const currency = yield* requireAdCurrency("meta", credentials.currency);
    // Meta leaves archived and deleted campaigns out of a list it breaks down by `level`, and
    // counts them in the account's own total.
    const rows = yield* collectMetaInsightRows(connectMetaAds(httpClient, credentials), {
      date_preset: "this_month",
      fields: ["spend"],
    });

    return rows.reduce((total, row) => total + toMetaMinorUnits(row.spend, currency), 0);
  }, Effect.tapError(recordAdAdapterErrorMetric)),

  fetchCampaignSnapshots: Effect.fn(function* ({
    attributionWindow,
    conversionAction,
    credentials,
  }) {
    const currency = yield* requireAdCurrency("meta", credentials.currency);
    const connection = connectMetaAds(httpClient, credentials);

    // Archived and deleted campaigns are never in this list: `fetchMonthSpend` counts them.
    const rows = yield* collectMetaInsightRows(connection, {
      action_attribution_windows: toMetaAttributionWindows(attributionWindow),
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

    const maybeMetadata = yield* readMetaCampaignMetadata(connection, currency).pipe(
      Effect.tapError((error) =>
        Effect.logWarning("Meta campaign statuses and budgets could not be read").pipe(
          Effect.annotateLogs({ kind: error.kind, reason: error.reason }),
        ),
      ),
      Effect.option,
    );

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
          ...Option.getOrUndefined(maybeMetadata)?.get(campaignId),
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
    const connection = connectMetaAds(httpClient, credentials);

    const rows = yield* collectMetaInsightRows(connection, {
      action_attribution_windows: toMetaAttributionWindows(attributionWindow),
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
    const connection = connectMetaAds(httpClient, credentials);
    const campaign = yield* readOwnMetaCampaign(connection, targetRef);
    const budget = yield* readMetaDailyBudget(connection, {
      campaign,
      campaignId: targetRef,
      currency,
    });
    const targetName = campaign.name?.slice(0, maxAdCampaignNameLength) ?? "";

    return {
      ...budget,
      active: campaign.status === "ACTIVE",
      budgetRef: campaign.id ?? targetRef,
      ...(targetName.length > 0 ? { targetName } : {}),
    } satisfies LiveCampaignBudget;
  }, Effect.tapError(recordAdAdapterErrorMetric)),

  rollbackChange: (input) => {
    const connection = connectMetaAds(httpClient, input.credentials);

    return withMetaWriteLock(connection, rollBackMetaChange(connection, input));
  },
});
