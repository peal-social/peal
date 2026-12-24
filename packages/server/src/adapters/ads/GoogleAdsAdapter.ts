import * as GcpCredentials from "@distilled.cloud/gcp/Credentials";
import {
  mutateCustomersCampaignBudgets,
  mutateCustomersCampaignCriteria,
  mutateCustomersCampaigns,
  searchCustomersGoogleAds,
} from "@distilled.cloud/gcp/googleads_v26";
import * as GcpRetry from "@distilled.cloud/gcp/Retry";
import type { RunningDailyBudget } from "@peal/domain";
import { majorDecimalToMinorUnits, microsToMinorUnits, minorUnitsToMicros } from "@peal/shared/Ads";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type { AdNetworkAdapter, RollbackAdChangeInput } from "./AdAdapter.ts";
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
} from "./AdAdapter.ts";

/** Google Ads v26+ default EU political advertising declaration enum. */
export const GOOGLE_ADS_V26_POLITICAL_ENUM = "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING" as const;

export type GoogleAdsErrorKind =
  | "gcp_tier_not_approved"
  | "auth_expired"
  | "rate_limited"
  | "validation_error";

/** Classifies Google Ads v26+ errors including post-Sept-2026 GCP tier production approval blocks. */
export const classifyGoogleAdsError = (message: string): GoogleAdsErrorKind => {
  if (message.includes("CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION")) {
    return "gcp_tier_not_approved";
  }
  const lower = message.toLowerCase();
  if (
    lower.includes("unauthenticated") ||
    lower.includes("invalid_grant") ||
    lower.includes("401")
  ) {
    return "auth_expired";
  }
  if (lower.includes("resource_exhausted") || lower.includes("429") || lower.includes("quota")) {
    return "rate_limited";
  }
  return "validation_error";
};

const microsToMinor = (micros: string | number | undefined, currency: string): number => {
  if (micros === undefined) {
    return 0;
  }

  const parsed = Number(micros);

  return Number.isFinite(parsed) ? Math.max(0, microsToMinorUnits(parsed, currency)) : 0;
};

const minorToMicrosString = (minorUnits: number, currency: string): string =>
  String(minorUnitsToMicros(Math.max(0, minorUnits), currency));

const GOOGLE_CAMPAIGN_RESOURCE_RE = /^customers\/(\d+)\/campaigns\/\d+$/u;
const GOOGLE_BUDGET_RESOURCE_RE = /^customers\/(\d+)\/campaignBudgets\/\d+$/u;
const GOOGLE_CRITERION_RESOURCE_RE = /^customers\/(\d+)\/campaignCriteria\/\d+~\d+$/u;
const DIGITS_ONLY_RE = /^\d+$/u;
const SAFE_CONVERSION_ACTION_RE = /^[A-Za-z0-9_.\s-]{1,120}$/u;

type GoogleAdsResultRow = NonNullable<
  Effect.Success<ReturnType<typeof searchCustomersGoogleAds>>["results"]
>[number];

type GcpCredsLayer = ReturnType<typeof GcpCredentials.fromAccessToken>;

interface GoogleConversionTotals {
  readonly conversions: number;
  readonly conversionsValue: number;
}

const parseGoogleConversionFilter = (
  conversionAction: string,
): Effect.Effect<string | null, AdAdapterError> => {
  const trimmed = conversionAction.trim();
  if (trimmed.length === 0 || trimmed === "all") {
    return Effect.succeed(null);
  }
  if (!SAFE_CONVERSION_ACTION_RE.test(trimmed)) {
    return Effect.fail(
      new AdAdapterError({
        kind: "invalid_request",
        network: "google",
        reason: `Invalid Google Ads conversionAction filter "${conversionAction}"`,
      }),
    );
  }

  return Effect.succeed(trimmed);
};

const searchGoogleAdsAllPages = (input: {
  readonly creds: GcpCredsLayer;
  readonly customerId: string;
  readonly httpClient: HttpClient.HttpClient;
  readonly loginCustomerId: string | undefined;
  readonly query: string;
}): Effect.Effect<readonly GoogleAdsResultRow[], AdAdapterError> =>
  Effect.gen(function* () {
    const allRows: GoogleAdsResultRow[] = [];
    let pageToken: string | undefined;

    for (let page = 0; page < 100; page += 1) {
      const res = yield* searchCustomersGoogleAds({
        customerId: input.customerId,
        ...(input.loginCustomerId !== undefined ? { loginCustomerId: input.loginCustomerId } : {}),
        ...(pageToken !== undefined ? { pageToken } : {}),
        query: input.query,
      }).pipe(
        Effect.provide(input.creds),
        Effect.provideService(HttpClient.HttpClient, input.httpClient),
        Effect.mapError((err) => classifyAdAdapterError("google", err)),
      );
      for (const row of res.results ?? []) {
        allRows.push(row);
      }
      const nextToken = res.nextPageToken?.trim();
      if (nextToken === undefined || nextToken.length === 0 || nextToken === pageToken) {
        break;
      }
      pageToken = nextToken;
    }

    return allRows;
  });

const indexGoogleConversions = (
  convRows: readonly GoogleAdsResultRow[] | null,
  keyOf: (row: GoogleAdsResultRow) => string | null,
): ReadonlyMap<string, GoogleConversionTotals> => {
  const totals = new Map<string, GoogleConversionTotals>();
  if (convRows === null) {
    return totals;
  }

  for (const row of convRows) {
    const key = keyOf(row);
    if (key === null) {
      continue;
    }
    const existing = totals.get(key);
    totals.set(key, {
      conversions: (existing?.conversions ?? 0) + (row.metrics?.conversions ?? 0),
      conversionsValue: (existing?.conversionsValue ?? 0) + (row.metrics?.conversionsValue ?? 0),
    });
  }

  return totals;
};

const parseNonNegGoogleCount = (raw: string | undefined): number =>
  Math.max(0, Number.parseInt(raw ?? "0", 10) || 0);

const clampNonNegGoogleFloat = (raw: number | undefined): number =>
  raw !== undefined && Number.isFinite(raw) ? Math.max(0, raw) : 0;

const resolveGoogleConversionPair = (
  row: GoogleAdsResultRow,
  key: string,
  hasFilter: boolean,
  conversionsByKey: ReadonlyMap<string, GoogleConversionTotals>,
): GoogleConversionTotals => {
  if (!hasFilter) {
    return {
      conversions: clampNonNegGoogleFloat(row.metrics?.conversions),
      conversionsValue: clampNonNegGoogleFloat(row.metrics?.conversionsValue),
    };
  }
  const filtered = conversionsByKey.get(key);

  return {
    conversions: clampNonNegGoogleFloat(filtered?.conversions),
    conversionsValue: clampNonNegGoogleFloat(filtered?.conversionsValue),
  };
};

const extractGoogleDailyKey = (row: GoogleAdsResultRow): string | null => {
  const cid = row.campaign?.id;
  const day = row.segments?.date;

  return cid !== undefined && cid.length > 0 && day !== undefined && isValidIsoDay(day)
    ? `${cid}\0${day}`
    : null;
};

const buildGoogleDailyRow = (input: {
  readonly attributionWindow: Parameters<
    NonNullable<AdNetworkAdapter["fetchDailyCampaignMetrics"]>
  >[0]["attributionWindow"];
  readonly conversionAction: string;
  readonly conversionsByKey: ReadonlyMap<string, GoogleConversionTotals>;
  readonly currency: NonNullable<ReturnType<typeof normalizeAdCurrency>>;
  readonly hasFilter: boolean;
  readonly row: GoogleAdsResultRow;
}) => {
  const id = input.row.campaign?.id;
  const day = input.row.segments?.date;
  if (id === undefined || id.length === 0 || day === undefined || !isValidIsoDay(day)) {
    return [];
  }

  const { conversions, conversionsValue } = resolveGoogleConversionPair(
    input.row,
    `${id}\0${day}`,
    input.hasFilter,
    input.conversionsByKey,
  );

  return [
    {
      attributionWindow: input.attributionWindow,
      campaignName: input.row.campaign?.name ?? id,
      clicks: parseNonNegGoogleCount(input.row.metrics?.clicks),
      conversionAction: input.conversionAction,
      conversionValueMinorUnits: Math.max(
        0,
        majorDecimalToMinorUnits(conversionsValue, input.currency),
      ),
      conversions,
      currency: input.currency,
      day,
      externalCampaignId: id,
      impressions: parseNonNegGoogleCount(input.row.metrics?.impressions),
      network: "google" as const,
      reach: null,
      spendMinorUnits: microsToMinor(input.row.metrics?.costMicros, input.currency),
    },
  ];
};

const validateOwnedResource = (
  pattern: RegExp,
  resourceName: string,
  expectedCustomerId: string,
  label: string,
): Effect.Effect<string, AdAdapterError> => {
  const match = pattern.exec(resourceName);
  if (match === null) {
    return Effect.fail(
      new AdAdapterError({
        kind: "invalid_request",
        network: "google",
        reason: `Invalid Google Ads ${label} resource name: ${resourceName}`,
      }),
    );
  }

  if (match[1] !== expectedCustomerId) {
    return Effect.fail(
      new AdAdapterError({
        kind: "permission_denied",
        network: "google",
        reason: `Cross-account mutation blocked: ${label} "${resourceName}" does not belong to customer "${expectedCustomerId}"`,
      }),
    );
  }

  return Effect.succeed(resourceName);
};

/** The customer account a change is written to, and how to reach it. */
interface GoogleAdsConnection {
  readonly creds: ReturnType<typeof GcpCredentials.fromAccessToken>;
  readonly customerId: string;
  readonly httpClient: HttpClient.HttpClient;
  readonly loginCustomerId: string | undefined;
}

/** Removes the negative keyword a change added. */
const removeCreatedCriterion = Effect.fnUntraced(function* (
  connection: GoogleAdsConnection,
  input: RollbackAdChangeInput,
) {
  const { creds, customerId, httpClient, loginCustomerId } = connection;
  const criterionResourceName = input.previousValueSnapshot.slice("removeCriterion:".length);
  yield* validateOwnedResource(
    GOOGLE_CRITERION_RESOURCE_RE,
    criterionResourceName,
    customerId,
    "criterion",
  );

  yield* runAdDistilled(
    "google",
    creds,
    httpClient,
    mutateCustomersCampaignCriteria({
      customerId,
      ...(loginCustomerId !== undefined ? { loginCustomerId } : {}),
      operations: [{ remove: criterionResourceName }],
    }).pipe(GcpRetry.none),
  );
});

/** Puts back the daily budget a change replaced. */
const restoreCampaignBudget = Effect.fnUntraced(function* (
  connection: GoogleAdsConnection,
  input: RollbackAdChangeInput,
) {
  const { creds, customerId, httpClient, loginCustomerId } = connection;
  const [budgetResourceName, amountMicros] = input.previousValueSnapshot.split("|");
  if (
    budgetResourceName === undefined ||
    amountMicros === undefined ||
    !DIGITS_ONLY_RE.test(amountMicros)
  ) {
    return yield* new AdAdapterError({
      kind: "invalid_request",
      network: "google",
      reason: `Invalid Google Ads budget snapshot: ${input.previousValueSnapshot}`,
    });
  }

  yield* validateOwnedResource(
    GOOGLE_BUDGET_RESOURCE_RE,
    budgetResourceName,
    customerId,
    "campaignBudget",
  );
  if (input.maxDailyBudgetCents !== undefined) {
    const currency = yield* requireAdCurrency("google", input.credentials.currency);
    yield* requireRollbackWithinLimit(
      "google",
      microsToMinor(amountMicros, currency),
      input.maxDailyBudgetCents,
      currency,
    );
  }

  yield* runAdDistilled(
    "google",
    creds,
    httpClient,
    mutateCustomersCampaignBudgets({
      customerId,
      ...(loginCustomerId !== undefined ? { loginCustomerId } : {}),
      operations: [
        {
          update: {
            amountMicros,
            resourceName: budgetResourceName,
          },
          updateMask: "amount_micros",
        },
      ],
    }).pipe(GcpRetry.none),
  );
});

/** Starts or stops a campaign again, as it was before a change. */
const restoreCampaignStatus = Effect.fnUntraced(function* (
  connection: GoogleAdsConnection,
  input: RollbackAdChangeInput,
  status: "ENABLED" | "PAUSED",
) {
  const { creds, customerId, httpClient, loginCustomerId } = connection;
  const campaignRef = yield* validateOwnedResource(
    GOOGLE_CAMPAIGN_RESOURCE_RE,
    input.targetRef,
    customerId,
    "campaign",
  );
  if (status === "ENABLED" && input.maxDailyBudgetCents !== undefined) {
    const currency = yield* requireAdCurrency("google", input.credentials.currency);
    const [row] = yield* searchGoogleAdsAllPages({
      creds,
      customerId,
      httpClient,
      loginCustomerId,
      query: `SELECT campaign.resource_name, campaign_budget.amount_micros FROM campaign WHERE campaign.resource_name = '${campaignRef}'`,
    });
    const amountMicros = row?.campaignBudget?.amountMicros;
    yield* requireRollbackWithinLimit(
      "google",
      amountMicros === undefined ? null : microsToMinor(amountMicros, currency),
      input.maxDailyBudgetCents,
      currency,
    );
  }

  yield* runAdDistilled(
    "google",
    creds,
    httpClient,
    mutateCustomersCampaigns({
      customerId,
      ...(loginCustomerId !== undefined ? { loginCustomerId } : {}),
      operations: [
        {
          update: {
            resourceName: campaignRef,
            status,
          },
          updateMask: "status",
        },
      ],
    }).pipe(GcpRetry.none),
  );
});

/**
 * Google Ads v26 adapter powered by `@distilled.cloud/gcp/googleads_v26`:
 * - Injects optional legacy `developer-token` header when configured (Google Ads API access levels are managed per Google Cloud project since September 2026)
 * - Verifies `targetRef` customer ID matches `credentials.externalAccountId` (blocks MCC cross-account IDOR)
 * - GAQL month-to-date (`THIS_MONTH`) campaign metrics sync with `conversionAction` filtering
 * - Change Sheet execution (`mutateCustomersCampaigns`, `mutateCustomersCampaignBudgets`, `mutateCustomersCampaignCriteria`)
 * - Mandatory post-write live read verification via `searchCustomersGoogleAds`
 * - 1-click rollback restoring `previousValueSnapshot`
 */
export const makeGoogleAdsAdapter = (
  baseHttpClient: HttpClient.HttpClient,
  options?: {
    readonly developerToken?: string;
    readonly requireDeveloperToken?: boolean;
  },
): AdNetworkAdapter => {
  const developerToken = options?.developerToken?.trim();
  const requireDeveloperToken = options?.requireDeveloperToken === true;
  let cachedHttpClient: HttpClient.HttpClient | null = null;
  if (developerToken !== undefined && developerToken.length > 0) {
    cachedHttpClient = baseHttpClient.pipe(
      HttpClient.mapRequest(HttpClientRequest.setHeader("developer-token", developerToken)),
    );
  } else if (!requireDeveloperToken) {
    cachedHttpClient = baseHttpClient;
  }

  const resolveHttpClient = (): Effect.Effect<HttpClient.HttpClient, AdAdapterError> =>
    cachedHttpClient !== null
      ? Effect.succeed(cachedHttpClient)
      : Effect.fail(
          new AdAdapterError({
            kind: "permission_denied",
            network: "google",
            reason:
              "GOOGLE_ADS_DEVELOPER_TOKEN is required to call the Google Ads v26 API. Configure it in server environment variables.",
          }),
        );

  return {
    applyAndVerify: Effect.fn(
      function* (input) {
        if (input.kind === "boostOrganicPost" || input.kind === "createPausedCampaign") {
          return yield* new AdAdapterError({
            kind: "invalid_request",
            network: "google",
            reason: `Google Ads adapter does not support kind "${input.kind}" via Change Sheet`,
          });
        }

        const httpClient = yield* resolveHttpClient();
        const customerId = input.credentials.externalAccountId.replaceAll("-", "");
        const campaignRef = yield* validateOwnedResource(
          GOOGLE_CAMPAIGN_RESOURCE_RE,
          input.targetRef,
          customerId,
          "campaign",
        );
        const creds = GcpCredentials.fromAccessToken({
          accessToken: input.credentials.accessToken,
        });
        const loginCustomerId = input.credentials.loginCustomerId?.replaceAll("-", "");

        const beforeRes = yield* searchCustomersGoogleAds({
          customerId,
          ...(loginCustomerId !== undefined ? { loginCustomerId } : {}),
          query: `SELECT campaign.resource_name, campaign.status, campaign_budget.resource_name, campaign_budget.amount_micros FROM campaign WHERE campaign.resource_name = '${campaignRef}'`,
        }).pipe(Effect.provide(creds), Effect.provideService(HttpClient.HttpClient, httpClient));

        const beforeRow = beforeRes.results?.[0];
        let previousValueSnapshot = beforeRow?.campaign?.status ?? "PAUSED";
        let expectedValue: string | undefined;
        let createdCriterionResourceName: string | undefined;

        if (input.kind === "addNegativeKeyword") {
          const created = yield* runAdDistilled(
            "google",
            creds,
            httpClient,
            mutateCustomersCampaignCriteria({
              customerId,
              ...(loginCustomerId !== undefined ? { loginCustomerId } : {}),
              operations: [
                {
                  create: {
                    campaign: campaignRef,
                    keyword: {
                      matchType: "EXACT",
                      text: input.proposedValue,
                    },
                    negative: true,
                  },
                },
              ],
            }).pipe(GcpRetry.none),
          );

          const criterionResourceName = created.results?.[0]?.resourceName;
          if (criterionResourceName === undefined) {
            return yield* new AdAdapterError({
              kind: "unknown",
              network: "google",
              reason: `Google Ads mutateCustomersCampaignCriteria did not return a criterion resource name for "${input.proposedValue}"`,
            });
          }

          yield* validateOwnedResource(
            GOOGLE_CRITERION_RESOURCE_RE,
            criterionResourceName,
            customerId,
            "criterion",
          );
          createdCriterionResourceName = criterionResourceName;
          previousValueSnapshot = `removeCriterion:${criterionResourceName}`;
        } else if (input.kind === "updateBudget") {
          const currency = yield* requireAdCurrency("google", input.credentials.currency);
          const budgetResourceName = beforeRow?.campaignBudget?.resourceName;
          if (budgetResourceName === undefined) {
            return yield* new AdAdapterError({
              kind: "invalid_request",
              network: "google",
              reason: `Could not resolve Google Ads campaign_budget resource name for ${campaignRef}`,
            });
          }

          yield* validateOwnedResource(
            GOOGLE_BUDGET_RESOURCE_RE,
            budgetResourceName,
            customerId,
            "campaignBudget",
          );

          const prevMicros = beforeRow?.campaignBudget?.amountMicros;
          if (prevMicros === undefined || !DIGITS_ONLY_RE.test(prevMicros)) {
            return yield* new AdAdapterError({
              kind: "invalid_request",
              network: "google",
              reason: `Could not resolve live Google Ads campaign_budget amountMicros for ${campaignRef}`,
            });
          }
          const liveCents = microsToMinor(prevMicros, currency);
          const startCents = yield* requireApprovedCurrentBudget(
            "google",
            liveCents,
            input,
            currency,
          );
          const startMicros =
            startCents === liveCents ? prevMicros : minorToMicrosString(startCents, currency);
          previousValueSnapshot = `${budgetResourceName}|${startMicros}`;
          const cents = yield* parseProposedDailyBudgetCents(
            "google",
            input.proposedDailyBudgetCents,
            input.proposedValue,
          );
          const targetMicros = minorToMicrosString(cents, currency);
          expectedValue = targetMicros;

          yield* runAdDistilled(
            "google",
            creds,
            httpClient,
            mutateCustomersCampaignBudgets({
              customerId,
              ...(loginCustomerId !== undefined ? { loginCustomerId } : {}),
              operations: [
                {
                  update: {
                    amountMicros: targetMicros,
                    resourceName: budgetResourceName,
                  },
                  updateMask: "amount_micros",
                },
              ],
            }).pipe(GcpRetry.none),
          );
        } else {
          // Verify live daily budget before resuming a paused campaign so a hidden high-budget
          // or missing-budget campaign cannot bypass approved spend caps.
          if (input.kind === "resumeCampaign" && input.proposedDailyBudgetCents !== undefined) {
            const currency = yield* requireAdCurrency("google", input.credentials.currency);
            const rawMicros = beforeRow?.campaignBudget?.amountMicros;
            if (
              rawMicros === undefined ||
              !DIGITS_ONLY_RE.test(rawMicros) ||
              Number.parseInt(rawMicros, 10) <= 0
            ) {
              return yield* new AdAdapterError({
                kind: "invalid_request",
                network: "google",
                reason: `Refusing to resume Google campaign "${campaignRef}": could not verify a positive live campaign_budget.amount_micros against approved cap`,
              });
            }
            const liveBudgetCents = microsToMinor(rawMicros, currency);
            if (liveBudgetCents > input.proposedDailyBudgetCents) {
              return yield* new AdAdapterError({
                kind: "invalid_request",
                network: "google",
                reason: `Refusing to resume campaign: live daily budget (${formatAdMinorUnits(liveBudgetCents, currency)}) exceeds approved budget (${formatAdMinorUnits(input.proposedDailyBudgetCents, currency)})`,
              });
            }
          }

          const nextStatus = input.kind === "pauseCampaign" ? "PAUSED" : "ENABLED";
          expectedValue = nextStatus;

          yield* runAdDistilled(
            "google",
            creds,
            httpClient,
            mutateCustomersCampaigns({
              customerId,
              ...(loginCustomerId !== undefined ? { loginCustomerId } : {}),
              operations: [
                {
                  update: {
                    resourceName: campaignRef,
                    status: nextStatus,
                  },
                  updateMask: "status",
                },
              ],
            }).pipe(GcpRetry.none),
          );
        }

        if (input.kind === "addNegativeKeyword" && createdCriterionResourceName !== undefined) {
          const afterCriterionRes = yield* searchCustomersGoogleAds({
            customerId,
            ...(loginCustomerId !== undefined ? { loginCustomerId } : {}),
            query: `SELECT campaign_criterion.resource_name, campaign_criterion.keyword.text, campaign_criterion.negative FROM campaign_criterion WHERE campaign_criterion.resource_name = '${createdCriterionResourceName}'`,
          }).pipe(Effect.provide(creds), Effect.provideService(HttpClient.HttpClient, httpClient));

          const criterionRow = afterCriterionRes.results?.[0]?.campaignCriterion;
          const verifiedText = criterionRow?.keyword?.text;
          const isNegative = criterionRow?.negative === true;
          if (
            criterionRow?.resourceName !== createdCriterionResourceName ||
            !isNegative ||
            verifiedText !== input.proposedValue
          ) {
            return yield* new AdAdapterError({
              kind: "unknown",
              network: "google",
              reason: `Post-write live verification mismatch for negative keyword: expected negative="${input.proposedValue}", got resource="${criterionRow?.resourceName ?? ""}" negative=${String(criterionRow?.negative)} text="${verifiedText ?? ""}"`,
            });
          }

          return {
            liveVerifiedValue: verifiedText,
            previousValueSnapshot,
          };
        }

        const afterRes = yield* searchCustomersGoogleAds({
          customerId,
          ...(loginCustomerId !== undefined ? { loginCustomerId } : {}),
          query: `SELECT campaign.resource_name, campaign.status, campaign_budget.amount_micros FROM campaign WHERE campaign.resource_name = '${campaignRef}'`,
        }).pipe(Effect.provide(creds), Effect.provideService(HttpClient.HttpClient, httpClient));

        const afterRow = afterRes.results?.[0];
        let liveVerifiedValue = "";
        if (input.kind === "updateBudget") {
          liveVerifiedValue = afterRow?.campaignBudget?.amountMicros ?? "";
        } else if (input.kind === "pauseCampaign" || input.kind === "resumeCampaign") {
          liveVerifiedValue = afterRow?.campaign?.status ?? "";
        }

        if (expectedValue !== undefined && liveVerifiedValue !== expectedValue) {
          return yield* new AdAdapterError({
            kind: "unknown",
            network: "google",
            reason: `Post-write live verification mismatch: expected "${expectedValue}", got "${liveVerifiedValue}"`,
          });
        }

        return {
          liveVerifiedValue,
          previousValueSnapshot,
        };
      },
      Effect.mapError((err) => classifyAdAdapterError("google", err)),
      Effect.tapError(recordAdAdapterErrorMetric),
    ),

    fetchRunningBudgets: Effect.fn(function* (credentials) {
      const currency = yield* requireAdCurrency("google", credentials.currency);
      const httpClient = yield* resolveHttpClient();
      const rows = yield* searchGoogleAdsAllPages({
        creds: GcpCredentials.fromAccessToken({ accessToken: credentials.accessToken }),
        customerId: credentials.externalAccountId.replaceAll("-", ""),
        httpClient,
        loginCustomerId: credentials.loginCustomerId?.replaceAll("-", ""),
        query:
          "SELECT campaign.resource_name, campaign_budget.resource_name, campaign_budget.amount_micros FROM campaign WHERE campaign.status = 'ENABLED' AND campaign.serving_status != 'ENDED'",
      });

      // Campaigns can share one budget, which Google spends once.
      const budgets = new Map<string, RunningDailyBudget>();
      for (const row of rows) {
        const budgetRef = row.campaignBudget?.resourceName;
        const dailyBudgetCents = microsToMinor(row.campaignBudget?.amountMicros, currency);
        if (budgetRef !== undefined && dailyBudgetCents > 0) {
          budgets.set(budgetRef, {
            dailyBudgetCents,
            targetRef: budgets.has(budgetRef)
              ? budgetRef
              : (row.campaign?.resourceName ?? budgetRef),
          });
        }
      }

      return [...budgets.values()];
    }, Effect.tapError(recordAdAdapterErrorMetric)),

    fetchAccountCurrency: Effect.fn(function* (credentials) {
      const httpClient = yield* resolveHttpClient();
      const creds = GcpCredentials.fromAccessToken({
        accessToken: credentials.accessToken,
      });
      const customerId = credentials.externalAccountId.replaceAll("-", "");
      const loginCustomerId = credentials.loginCustomerId?.replaceAll("-", "");

      const res = yield* searchCustomersGoogleAds({
        customerId,
        ...(loginCustomerId !== undefined ? { loginCustomerId } : {}),
        query: "SELECT customer.currency_code FROM customer LIMIT 1",
      }).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyAdAdapterError("google", err)),
      );

      return normalizeAdCurrency(res.results?.[0]?.customer?.currencyCode) ?? null;
    }, Effect.tapError(recordAdAdapterErrorMetric)),

    fetchCampaignSnapshots: Effect.fn(function* ({
      attributionWindow,
      conversionAction,
      credentials,
    }) {
      const currency = yield* requireAdCurrency("google", credentials.currency);
      const httpClient = yield* resolveHttpClient();
      const creds = GcpCredentials.fromAccessToken({
        accessToken: credentials.accessToken,
      });
      const customerId = credentials.externalAccountId.replaceAll("-", "");
      const loginCustomerId = credentials.loginCustomerId?.replaceAll("-", "");
      const filteredAction = yield* parseGoogleConversionFilter(conversionAction);

      const searchPages = (query: string) =>
        searchGoogleAdsAllPages({ creds, customerId, httpClient, loginCustomerId, query });

      // Run true month-to-date (`THIS_MONTH`) traffic/cost query and optional conversion-action
      // query concurrently (GAQL prohibits combining both in one SELECT).
      const mainQuery = searchPages(
        "SELECT campaign.id, campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value, metrics.all_conversions FROM campaign WHERE segments.date DURING THIS_MONTH",
      );

      const convQuery =
        filteredAction !== null
          ? searchPages(
              `SELECT campaign.id, metrics.conversions, metrics.conversions_value FROM campaign WHERE segments.date DURING THIS_MONTH AND segments.conversion_action_name = '${filteredAction}'`,
            ).pipe(
              Effect.mapError(
                (classified) =>
                  new AdAdapterError({
                    kind: classified.kind,
                    network: "google",
                    reason: `Google Ads conversion_action filter query failed for "${filteredAction}": ${classified.reason}`,
                  }),
              ),
            )
          : Effect.succeed(null);

      const [rows, convRows] = yield* Effect.all([mainQuery, convQuery], {
        concurrency: 2,
      });

      const appliedConversionFilter = filteredAction !== null;
      const conversionsByCampaign = indexGoogleConversions(convRows, (row) => {
        const cid = row.campaign?.id;

        return cid !== undefined && cid.length > 0 ? cid : null;
      });

      return rows.flatMap((row) => {
        const id = row.campaign?.id;
        if (id === undefined || id.length === 0) {
          return [];
        }

        const { conversions, conversionsValue } = resolveGoogleConversionPair(
          row,
          id,
          appliedConversionFilter,
          conversionsByCampaign,
        );

        return [
          {
            attributionWindow,
            campaignName: row.campaign?.name ?? id,
            clicks: parseNonNegGoogleCount(row.metrics?.clicks),
            conversionAction,
            conversionValueUsdCents: Math.max(
              0,
              majorDecimalToMinorUnits(conversionsValue, currency),
            ),
            conversions,
            currency,
            externalCampaignId: id,
            impressions: parseNonNegGoogleCount(row.metrics?.impressions),
            network: "google" as const,
            spendUsdCents: microsToMinor(row.metrics?.costMicros, currency),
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
      const range = yield* validateDailyMetricRange("google", since, until);
      const currency = yield* requireAdCurrency("google", credentials.currency);
      const httpClient = yield* resolveHttpClient();
      const creds = GcpCredentials.fromAccessToken({
        accessToken: credentials.accessToken,
      });
      const customerId = credentials.externalAccountId.replaceAll("-", "");
      const loginCustomerId = credentials.loginCustomerId?.replaceAll("-", "");
      const filteredAction = yield* parseGoogleConversionFilter(conversionAction);

      const searchPages = (query: string) =>
        searchGoogleAdsAllPages({ creds, customerId, httpClient, loginCustomerId, query });

      const mainQuery = searchPages(
        `SELECT campaign.id, campaign.name, segments.date, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value, metrics.all_conversions FROM campaign WHERE segments.date BETWEEN '${range.since}' AND '${range.until}'`,
      );

      const convQuery =
        filteredAction !== null
          ? searchPages(
              `SELECT campaign.id, segments.date, metrics.conversions, metrics.conversions_value FROM campaign WHERE segments.date BETWEEN '${range.since}' AND '${range.until}' AND segments.conversion_action_name = '${filteredAction}'`,
            ).pipe(
              Effect.mapError(
                (classified) =>
                  new AdAdapterError({
                    kind: classified.kind,
                    network: "google",
                    reason: `Google Ads daily conversion_action filter query failed for "${filteredAction}": ${classified.reason}`,
                  }),
              ),
            )
          : Effect.succeed(null);

      const [rows, convRows] = yield* Effect.all([mainQuery, convQuery], {
        concurrency: 2,
      });

      const conversionsByCampaignDay = indexGoogleConversions(convRows, extractGoogleDailyKey);
      const hasFilter = filteredAction !== null;

      return rows.flatMap((row) =>
        buildGoogleDailyRow({
          attributionWindow,
          conversionAction,
          conversionsByKey: conversionsByCampaignDay,
          currency,
          hasFilter,
          row,
        }),
      );
    }, Effect.tapError(recordAdAdapterErrorMetric)),

    network: "google",

    readCampaignBudget: Effect.fn(
      function* ({ credentials, targetRef }) {
        const currency = yield* requireAdCurrency("google", credentials.currency);
        const httpClient = yield* resolveHttpClient();
        const customerId = credentials.externalAccountId.replaceAll("-", "");
        const campaignRef = yield* validateOwnedResource(
          GOOGLE_CAMPAIGN_RESOURCE_RE,
          targetRef,
          customerId,
          "campaign",
        );
        const [row] = yield* searchGoogleAdsAllPages({
          creds: GcpCredentials.fromAccessToken({ accessToken: credentials.accessToken }),
          customerId,
          httpClient,
          loginCustomerId: credentials.loginCustomerId?.replaceAll("-", ""),
          query: `SELECT campaign.resource_name, campaign.status, campaign_budget.resource_name, campaign_budget.amount_micros FROM campaign WHERE campaign.resource_name = '${campaignRef}'`,
        });
        if (row === undefined) {
          return yield* new AdAdapterError({
            kind: "invalid_request",
            network: "google",
            reason: `Google Ads campaign ${campaignRef} was not found`,
          });
        }
        const dailyBudgetCents = microsToMinor(row.campaignBudget?.amountMicros, currency);

        return {
          active: row.campaign?.status === "ENABLED",
          budgetRef: row.campaignBudget?.resourceName ?? campaignRef,
          dailyBudgetCents: dailyBudgetCents > 0 ? dailyBudgetCents : null,
        };
      },
      Effect.mapError((err) => classifyAdAdapterError("google", err)),
      Effect.tapError(recordAdAdapterErrorMetric),
    ),

    rollbackChange: Effect.fn(
      function* (input) {
        const httpClient = yield* resolveHttpClient();
        const creds = GcpCredentials.fromAccessToken({
          accessToken: input.credentials.accessToken,
        });
        const customerId = input.credentials.externalAccountId.replaceAll("-", "");
        const loginCustomerId = input.credentials.loginCustomerId?.replaceAll("-", "");

        const connection = { creds, customerId, httpClient, loginCustomerId };
        const { previousValueSnapshot } = input;

        if (previousValueSnapshot.startsWith("removeCriterion:")) {
          yield* removeCreatedCriterion(connection, input);
        } else if (previousValueSnapshot.includes("|")) {
          yield* restoreCampaignBudget(connection, input);
        } else if (previousValueSnapshot === "ENABLED" || previousValueSnapshot === "PAUSED") {
          yield* restoreCampaignStatus(connection, input, previousValueSnapshot);
        } else {
          return yield* new AdAdapterError({
            kind: "invalid_request",
            network: "google",
            reason: `Unsupported rollback snapshot "${previousValueSnapshot}"`,
          });
        }

        return { reverted: true };
      },
      Effect.mapError((err) => classifyAdAdapterError("google", err)),
      Effect.tapError(recordAdAdapterErrorMetric),
    ),
  };
};
