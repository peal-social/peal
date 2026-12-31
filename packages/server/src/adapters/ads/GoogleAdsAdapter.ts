import * as GcpCredentials from "@distilled.cloud/gcp/Credentials";
import {
  mutateCustomersCampaignBudgets,
  mutateCustomersCampaignCriteria,
  mutateCustomersCampaigns,
  searchCustomersGoogleAds,
} from "@distilled.cloud/gcp/googleads_v26";
import * as GcpRetry from "@distilled.cloud/gcp/Retry";
import type { RunningDailyBudget } from "@peal/domain";
import type { AdBudgetLevel, AdCampaignStatus } from "@peal/shared/Ads";
import {
  majorDecimalToMinorUnits,
  microsToMinorUnits,
  minorUnitsToMicros,
  normalizeGoogleCampaignTargetRef,
} from "@peal/shared/Ads";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type {
  AdCredentials,
  AdNetworkAdapter,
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

const GOOGLE_BUDGET_RESOURCE_RE = /^customers\/(\d+)\/campaignBudgets\/\d+$/u;
const GOOGLE_CRITERION_RESOURCE_RE = /^customers\/(\d+)\/campaignCriteria\/\d+~\d+$/u;
const DIGITS_ONLY_RE = /^\d+$/u;
const SAFE_CONVERSION_ACTION_RE = /^[^\p{Cc}]{1,256}$/u;

type GoogleAdsResultRow = NonNullable<
  Effect.Success<ReturnType<typeof searchCustomersGoogleAds>>["results"]
>[number];

type GcpCredsLayer = ReturnType<typeof GcpCredentials.fromAccessToken>;

interface GoogleConversionTotals {
  readonly conversions: number;
  readonly conversionsValue: number;
}

const mapGoogleCampaignStatus = (status: string | undefined): AdCampaignStatus => {
  if (status === "ENABLED") {
    return "active";
  }
  if (status === "PAUSED") {
    return "paused";
  }
  if (status === "REMOVED") {
    return "archived";
  }

  return "unknown";
};

const mapGoogleBudgetLevel = (explicitlyShared: boolean | undefined): AdBudgetLevel =>
  explicitlyShared === true ? "shared" : "campaign";

const parseGoogleConversionFilter = (
  conversionAction: string,
): Effect.Effect<string | null, AdAdapterError> => {
  const trimmed = conversionAction.trim();
  if (trimmed.length === 0 || trimmed.toLowerCase() === "all") {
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
      const response = yield* searchCustomersGoogleAds({
        customerId: input.customerId,
        ...(input.loginCustomerId !== undefined ? { loginCustomerId: input.loginCustomerId } : {}),
        ...(pageToken !== undefined ? { pageToken } : {}),
        query: input.query,
      }).pipe(
        Effect.provide(input.creds),
        Effect.provideService(HttpClient.HttpClient, input.httpClient),
        Effect.mapError((error) => classifyAdAdapterError("google", error)),
      );
      for (const row of response.results ?? []) {
        allRows.push(row);
      }
      const nextToken = response.nextPageToken?.trim();
      if (nextToken === undefined || nextToken.length === 0 || nextToken === pageToken) {
        break;
      }
      pageToken = nextToken;
    }

    return allRows;
  });

const matchesGoogleConversionAction = (
  row: GoogleAdsResultRow,
  expectedAction: string | null,
): boolean =>
  expectedAction === null ||
  row.segments?.conversionActionName?.trim().toLowerCase() === expectedAction;

const indexGoogleConversions = ({
  convRows,
  filterAction,
  keyOf,
}: {
  readonly convRows: readonly GoogleAdsResultRow[] | null;
  readonly filterAction: string | null;
  readonly keyOf: (row: GoogleAdsResultRow) => string | null;
}): ReadonlyMap<string, GoogleConversionTotals> => {
  const totals = new Map<string, GoogleConversionTotals>();
  if (convRows === null) {
    return totals;
  }
  const expectedAction = filterAction?.trim().toLowerCase() ?? null;

  for (const row of convRows) {
    if (!matchesGoogleConversionAction(row, expectedAction)) {
      continue;
    }
    const key = keyOf(row);
    if (key === null) {
      continue;
    }
    const existing = totals.get(key);
    totals.set(key, {
      conversions:
        (existing?.conversions ?? 0) +
        (row.metrics?.allConversions ?? row.metrics?.conversions ?? 0),
      conversionsValue:
        (existing?.conversionsValue ?? 0) +
        (row.metrics?.allConversionsValue ?? row.metrics?.conversionsValue ?? 0),
    });
  }

  return totals;
};

const parseNonNegGoogleCount = (raw: string | undefined): number =>
  Math.max(0, Number.parseInt(raw ?? "0", 10) || 0);

const clampNonNegGoogleFloat = (raw: number | undefined): number =>
  raw !== undefined && Number.isFinite(raw) ? Math.max(0, raw) : 0;

const resolveGoogleConversionPair = ({
  conversionsByKey,
  hasFilter,
  key,
  row,
}: {
  readonly conversionsByKey: ReadonlyMap<string, GoogleConversionTotals>;
  readonly hasFilter: boolean;
  readonly key: string;
  readonly row: GoogleAdsResultRow;
}): GoogleConversionTotals => {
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
  const campaignId = row.campaign?.id;
  const day = row.segments?.date;

  return campaignId !== undefined &&
    campaignId.length > 0 &&
    day !== undefined &&
    isValidIsoDay(day)
    ? `${campaignId}\0${day}`
    : null;
};

const resolveGoogleDailyBudgetCents = (
  rawAmountMicros: string | undefined,
  currency: string,
): number | null =>
  rawAmountMicros !== undefined && DIGITS_ONLY_RE.test(rawAmountMicros)
    ? microsToMinor(rawAmountMicros, currency)
    : null;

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

  const { conversions, conversionsValue } = resolveGoogleConversionPair({
    conversionsByKey: input.conversionsByKey,
    hasFilter: input.hasFilter,
    key: `${id}\0${day}`,
    row: input.row,
  });

  return [
    {
      allConversions: clampNonNegGoogleFloat(input.row.metrics?.allConversions),
      attributionWindow: input.attributionWindow,
      attributionWindowSource: "network_default" as const,
      budgetLevel: mapGoogleBudgetLevel(input.row.campaignBudget?.explicitlyShared),
      campaignName: input.row.campaign?.name ?? id,
      campaignStatus: mapGoogleCampaignStatus(input.row.campaign?.status),
      clicks: parseNonNegGoogleCount(input.row.metrics?.clicks),
      conversionAction: input.conversionAction,
      conversionValueMinorUnits: Math.max(
        0,
        majorDecimalToMinorUnits(conversionsValue, input.currency),
      ),
      conversions,
      currency: input.currency,
      dailyBudgetCents: resolveGoogleDailyBudgetCents(
        input.row.campaignBudget?.amountMicros,
        input.currency,
      ),
      day,
      externalCampaignId: id,
      impressions: parseNonNegGoogleCount(input.row.metrics?.impressions),
      network: "google" as const,
      reach: null,
      spendMinorUnits: microsToMinor(input.row.metrics?.costMicros, input.currency),
    },
  ];
};

const resolveGoogleCampaignRef = ({
  expectedCustomerId,
  targetRef,
}: {
  readonly expectedCustomerId: string;
  readonly targetRef: string;
}): Effect.Effect<string, AdAdapterError> => {
  const normalized = normalizeGoogleCampaignTargetRef(targetRef, expectedCustomerId);

  return normalized.ok
    ? Effect.succeed(normalized.canonical)
    : Effect.fail(
        new AdAdapterError({
          kind: normalized.kind === "cross_account" ? "permission_denied" : "invalid_request",
          network: "google",
          nothingWritten: true,
          reason: normalized.reason,
        }),
      );
};

const validateOwnedResource = ({
  pattern,
  resourceName,
  expectedCustomerId,
  label,
}: {
  readonly pattern: RegExp;
  readonly resourceName: string;
  readonly expectedCustomerId: string;
  readonly label: string;
}): Effect.Effect<string, AdAdapterError> => {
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

/** The customer account a call reads or changes, and how to reach it. */
interface GoogleAdsConnection {
  readonly creds: ReturnType<typeof GcpCredentials.fromAccessToken>;
  readonly customerId: string;
  readonly httpClient: HttpClient.HttpClient;
  readonly loginCustomerId: string | undefined;
}

/** Sends a Google Ads write once and preserves `nothingWritten` only on clear upstream refusals. */
const writeGoogle = <A, E extends DistilledAdErrorInput>(
  { creds, httpClient }: GoogleAdsConnection,
  write: Effect.Effect<A, E, GcpCredentials.Credentials | HttpClient.HttpClient>,
): Effect.Effect<A, AdAdapterError> =>
  write.pipe(
    GcpRetry.none,
    Effect.provide(creds),
    Effect.provideService(HttpClient.HttpClient, httpClient),
    Effect.mapError((error) => classifyAdWriteError("google", error)),
  );

/** Removes the negative keyword a change added and verifies live via GAQL that it is gone. */
const removeCreatedCriterion = Effect.fnUntraced(function* (
  connection: GoogleAdsConnection,
  input: RollbackAdChangeInput,
) {
  const { customerId, loginCustomerId } = connection;
  const criterionResourceName = yield* beforeWriting(
    validateOwnedResource({
      expectedCustomerId: customerId,
      label: "criterion",
      pattern: GOOGLE_CRITERION_RESOURCE_RE,
      resourceName: input.previousValueSnapshot.slice("removeCriterion:".length),
    }),
  );

  const criterionQuery = `SELECT campaign_criterion.resource_name, campaign_criterion.status FROM campaign_criterion WHERE campaign_criterion.resource_name = '${criterionResourceName}'`;
  const beforeRows = yield* beforeWriting(
    searchGoogleAdsAllPages({ ...connection, query: criterionQuery }),
  );
  const beforeStatus = beforeRows[0]?.campaignCriterion?.status;
  if (beforeRows.length === 0 || beforeStatus === "REMOVED") {
    return { liveVerifiedValue: "REMOVED", reverted: true } as const;
  }

  yield* writeGoogle(
    connection,
    mutateCustomersCampaignCriteria({
      customerId,
      ...(loginCustomerId !== undefined ? { loginCustomerId } : {}),
      operations: [{ remove: criterionResourceName }],
    }),
  );

  const afterRows = yield* searchGoogleAdsAllPages({
    ...connection,
    query: criterionQuery,
  });
  const afterStatus = afterRows[0]?.campaignCriterion?.status;
  const isRemoved = afterRows.length === 0 || afterStatus === "REMOVED";

  return yield* requireRolledBack("google", {
    expectedValue: "REMOVED",
    isRestored: isRemoved,
    liveValue: afterRows.length === 0 ? "REMOVED" : (afterStatus ?? "PRESENT"),
  });
});

/** Puts back the daily budget a change replaced and verifies live via GAQL that it matches. */
const restoreCampaignBudget = Effect.fnUntraced(function* (
  connection: GoogleAdsConnection,
  input: RollbackAdChangeInput,
) {
  const { customerId, loginCustomerId } = connection;
  const { amountMicros, budgetResourceName } = yield* beforeWriting(
    Effect.gen(function* () {
      const [parsedBudgetRef, parsedMicros] = input.previousValueSnapshot.split("|");
      if (
        parsedBudgetRef === undefined ||
        parsedMicros === undefined ||
        !DIGITS_ONLY_RE.test(parsedMicros)
      ) {
        return yield* new AdAdapterError({
          kind: "invalid_request",
          network: "google",
          reason: `Invalid Google Ads budget snapshot: ${input.previousValueSnapshot}`,
        });
      }

      const verifiedBudgetRef = yield* validateOwnedResource({
        expectedCustomerId: customerId,
        label: "campaignBudget",
        pattern: GOOGLE_BUDGET_RESOURCE_RE,
        resourceName: parsedBudgetRef,
      });
      if (input.maxDailyBudgetCents !== undefined) {
        const currency = yield* requireAdCurrency("google", input.credentials.currency);
        yield* requireRollbackWithinLimit("google", {
          currency,
          maxDailyBudgetCents: input.maxDailyBudgetCents,
          restoredDailyBudgetCents: microsToMinor(parsedMicros, currency),
        });
      }

      return { amountMicros: parsedMicros, budgetResourceName: verifiedBudgetRef };
    }),
  );

  yield* writeGoogle(
    connection,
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
    }),
  );

  const [afterRow] = yield* searchGoogleAdsAllPages({
    ...connection,
    query: `SELECT campaign_budget.resource_name, campaign_budget.amount_micros FROM campaign_budget WHERE campaign_budget.resource_name = '${budgetResourceName}'`,
  });
  const liveMicros = afterRow?.campaignBudget?.amountMicros ?? "";

  return yield* requireRolledBack("google", {
    expectedValue: amountMicros,
    isRestored: liveMicros === amountMicros,
    liveValue: liveMicros,
  });
});

/** Starts or stops a campaign again and verifies live via GAQL that the status matches. */
const restoreCampaignStatus = Effect.fnUntraced(function* (
  connection: GoogleAdsConnection,
  input: RollbackAdChangeInput,
  status: "ENABLED" | "PAUSED",
) {
  const { customerId, loginCustomerId } = connection;
  const campaignRef = yield* beforeWriting(
    Effect.gen(function* () {
      const normalizedCampaignRef = yield* resolveGoogleCampaignRef({
        expectedCustomerId: customerId,
        targetRef: input.targetRef,
      });
      if (status === "ENABLED" && input.maxDailyBudgetCents !== undefined) {
        const currency = yield* requireAdCurrency("google", input.credentials.currency);
        const [row] = yield* searchGoogleAdsAllPages({
          ...connection,
          query: `SELECT campaign.resource_name, campaign_budget.amount_micros FROM campaign WHERE campaign.resource_name = '${normalizedCampaignRef}'`,
        });
        const amountMicros = row?.campaignBudget?.amountMicros;
        yield* requireRollbackWithinLimit("google", {
          currency,
          maxDailyBudgetCents: input.maxDailyBudgetCents,
          restoredDailyBudgetCents:
            amountMicros === undefined ? null : microsToMinor(amountMicros, currency),
        });
      }

      return normalizedCampaignRef;
    }),
  );

  yield* writeGoogle(
    connection,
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
    }),
  );

  const [afterRow] = yield* searchGoogleAdsAllPages({
    ...connection,
    query: `SELECT campaign.resource_name, campaign.status FROM campaign WHERE campaign.resource_name = '${campaignRef}'`,
  });
  const liveStatus = afterRow?.campaign?.status ?? "";

  return yield* requireRolledBack("google", {
    expectedValue: status,
    isRestored: liveStatus === status,
    liveValue: liveStatus,
  });
});

/**
 * Google Ads v26 adapter powered by `@distilled.cloud/gcp/googleads_v26`:
 * - Injects optional legacy `developer-token` header when configured (Google Ads API access levels are managed per Google Cloud project since September 2026)
 * - Forwards `login-customer-id` header whenever `credentials.loginCustomerId` is set (MCC accounts)
 * - Normalizes bare numeric campaign IDs and blocks MCC cross-account IDOR
 * - GAQL month-to-date (`THIS_MONTH`) & daily campaign metrics with case-insensitive `conversionAction` filtering and campaign metadata
 * - Change Sheet execution with pre-write `nothingWritten` classification, post-write live read verification, and post-rollback live GAQL read-back verification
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

  const connectTo = (
    credentials: AdCredentials,
  ): Effect.Effect<GoogleAdsConnection, AdAdapterError> => {
    const normalizedLoginCustomerId = credentials.loginCustomerId?.replaceAll("-", "").trim();

    return Effect.map(resolveHttpClient(), (httpClient) => ({
      creds: GcpCredentials.fromAccessToken({ accessToken: credentials.accessToken }),
      customerId: credentials.externalAccountId.replaceAll("-", "").trim(),
      httpClient,
      loginCustomerId:
        normalizedLoginCustomerId !== undefined && normalizedLoginCustomerId.length > 0
          ? normalizedLoginCustomerId
          : undefined,
    }));
  };

  return {
    applyAndVerify: Effect.fn(
      function* (input) {
        if (input.kind === "boostOrganicPost" || input.kind === "createPausedCampaign") {
          return yield* new AdAdapterError({
            kind: "invalid_request",
            network: "google",
            nothingWritten: true,
            reason: `Google Ads adapter does not support kind "${input.kind}" via Change Sheet`,
          });
        }

        const { beforeRow, campaignRef, connection } = yield* beforeWriting(
          Effect.gen(function* () {
            const resolvedConnection = yield* connectTo(input.credentials);
            const resolvedCampaignRef = yield* resolveGoogleCampaignRef({
              expectedCustomerId: resolvedConnection.customerId,
              targetRef: input.targetRef,
            });
            const [row] = yield* searchGoogleAdsAllPages({
              ...resolvedConnection,
              query: `SELECT campaign.resource_name, campaign.status, campaign_budget.resource_name, campaign_budget.amount_micros FROM campaign WHERE campaign.resource_name = '${resolvedCampaignRef}'`,
            });

            return {
              beforeRow: row,
              campaignRef: resolvedCampaignRef,
              connection: resolvedConnection,
            };
          }),
        );

        const { customerId, loginCustomerId } = connection;
        let previousValueSnapshot = beforeRow?.campaign?.status ?? "PAUSED";
        let expectedValue: string | undefined;
        let createdCriterionResourceName: string | undefined;

        if (input.kind === "addNegativeKeyword") {
          const created = yield* writeGoogle(
            connection,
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
            }),
          );

          const criterionResourceName = created.results?.[0]?.resourceName;
          if (criterionResourceName === undefined) {
            return yield* new AdAdapterError({
              kind: "unknown",
              network: "google",
              reason: `Google Ads mutateCustomersCampaignCriteria did not return a criterion resource name for "${input.proposedValue}"`,
            });
          }

          yield* validateOwnedResource({
            expectedCustomerId: customerId,
            label: "criterion",
            pattern: GOOGLE_CRITERION_RESOURCE_RE,
            resourceName: criterionResourceName,
          });
          createdCriterionResourceName = criterionResourceName;
          previousValueSnapshot = `removeCriterion:${criterionResourceName}`;
        } else if (input.kind === "updateBudget") {
          const { budgetResourceName, startSnapshot, targetMicros } = yield* beforeWriting(
            Effect.gen(function* () {
              const currency = yield* requireAdCurrency("google", input.credentials.currency);
              const rawBudgetResourceName = beforeRow?.campaignBudget?.resourceName;
              if (rawBudgetResourceName === undefined) {
                return yield* new AdAdapterError({
                  kind: "invalid_request",
                  network: "google",
                  reason: `Could not resolve Google Ads campaign_budget resource name for ${campaignRef}`,
                });
              }

              const verifiedBudgetRef = yield* validateOwnedResource({
                expectedCustomerId: customerId,
                label: "campaignBudget",
                pattern: GOOGLE_BUDGET_RESOURCE_RE,
                resourceName: rawBudgetResourceName,
              });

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
              const cents = yield* parseProposedDailyBudgetCents(
                "google",
                input.proposedDailyBudgetCents,
                input.proposedValue,
              );

              return {
                budgetResourceName: verifiedBudgetRef,
                startSnapshot: `${verifiedBudgetRef}|${startMicros}`,
                targetMicros: minorToMicrosString(cents, currency),
              };
            }),
          );

          previousValueSnapshot = startSnapshot;
          expectedValue = targetMicros;

          yield* writeGoogle(
            connection,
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
            }),
          );
        } else {
          // Verify live daily budget before resuming a paused campaign so a hidden high-budget
          // or missing-budget campaign cannot bypass approved spend caps.
          if (input.kind === "resumeCampaign" && input.proposedDailyBudgetCents !== undefined) {
            const approvedBudgetCents = input.proposedDailyBudgetCents;
            yield* beforeWriting(
              Effect.gen(function* () {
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
                if (liveBudgetCents > approvedBudgetCents) {
                  return yield* new AdAdapterError({
                    kind: "invalid_request",
                    network: "google",
                    reason: `Refusing to resume campaign: live daily budget (${formatAdMinorUnits(liveBudgetCents, currency)}) exceeds approved budget (${formatAdMinorUnits(approvedBudgetCents, currency)})`,
                  });
                }
              }),
            );
          }

          const nextStatus = input.kind === "pauseCampaign" ? "PAUSED" : "ENABLED";
          expectedValue = nextStatus;

          yield* writeGoogle(
            connection,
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
            }),
          );
        }

        if (input.kind === "addNegativeKeyword" && createdCriterionResourceName !== undefined) {
          const [afterCriterionRow] = yield* searchGoogleAdsAllPages({
            ...connection,
            query: `SELECT campaign_criterion.resource_name, campaign_criterion.keyword.text, campaign_criterion.negative FROM campaign_criterion WHERE campaign_criterion.resource_name = '${createdCriterionResourceName}'`,
          });

          const criterionRow = afterCriterionRow?.campaignCriterion;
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

        const [afterRow] = yield* searchGoogleAdsAllPages({
          ...connection,
          query: `SELECT campaign.resource_name, campaign.status, campaign_budget.amount_micros FROM campaign WHERE campaign.resource_name = '${campaignRef}'`,
        });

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
      Effect.mapError((error) => classifyAdAdapterError("google", error)),
      Effect.tapError(recordAdAdapterErrorMetric),
    ),

    fetchRunningBudgets: Effect.fn(function* (credentials) {
      const currency = yield* requireAdCurrency("google", credentials.currency);
      const connection = yield* connectTo(credentials);
      const rows = yield* searchGoogleAdsAllPages({
        ...connection,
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
      const { creds, customerId, httpClient, loginCustomerId } = yield* connectTo(credentials);
      const response = yield* searchCustomersGoogleAds({
        customerId,
        ...(loginCustomerId !== undefined ? { loginCustomerId } : {}),
        query: "SELECT customer.currency_code FROM customer LIMIT 1",
      }).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((error) => classifyAdAdapterError("google", error)),
      );

      return normalizeAdCurrency(response.results?.[0]?.customer?.currencyCode) ?? null;
    }, Effect.tapError(recordAdAdapterErrorMetric)),

    fetchCampaignSnapshots: Effect.fn(function* ({
      attributionWindow,
      conversionAction,
      credentials,
    }) {
      const currency = yield* requireAdCurrency("google", credentials.currency);
      const connection = yield* connectTo(credentials);
      const filteredAction = yield* parseGoogleConversionFilter(conversionAction);

      // Run true month-to-date (`THIS_MONTH`) traffic/cost query and optional conversion-action
      // query concurrently (GAQL prohibits combining both in one SELECT).
      const mainQuery = searchGoogleAdsAllPages({
        ...connection,
        query:
          "SELECT campaign.id, campaign.name, campaign.status, campaign_budget.amount_micros, campaign_budget.explicitly_shared, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value, metrics.all_conversions, metrics.all_conversions_value FROM campaign WHERE segments.date DURING THIS_MONTH",
      });

      const convQuery =
        filteredAction !== null
          ? searchGoogleAdsAllPages({
              ...connection,
              query:
                "SELECT campaign.id, segments.conversion_action_name, metrics.all_conversions, metrics.all_conversions_value, metrics.conversions, metrics.conversions_value FROM campaign WHERE segments.date DURING THIS_MONTH",
            }).pipe(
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
      const conversionsByCampaign = indexGoogleConversions({
        convRows,
        filterAction: filteredAction,
        keyOf: (row) => {
          const campaignId = row.campaign?.id;

          return campaignId !== undefined && campaignId.length > 0 ? campaignId : null;
        },
      });

      return rows.flatMap((row) => {
        const id = row.campaign?.id;
        if (id === undefined || id.length === 0) {
          return [];
        }

        const { conversions, conversionsValue } = resolveGoogleConversionPair({
          conversionsByKey: conversionsByCampaign,
          hasFilter: appliedConversionFilter,
          key: id,
          row,
        });

        return [
          {
            allConversions: clampNonNegGoogleFloat(row.metrics?.allConversions),
            attributionWindow,
            attributionWindowSource: "network_default" as const,
            budgetLevel: mapGoogleBudgetLevel(row.campaignBudget?.explicitlyShared),
            campaignName: row.campaign?.name ?? id,
            campaignStatus: mapGoogleCampaignStatus(row.campaign?.status),
            clicks: parseNonNegGoogleCount(row.metrics?.clicks),
            conversionAction,
            conversionValueUsdCents: Math.max(
              0,
              majorDecimalToMinorUnits(conversionsValue, currency),
            ),
            conversions,
            currency,
            dailyBudgetCents: resolveGoogleDailyBudgetCents(
              row.campaignBudget?.amountMicros,
              currency,
            ),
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
      const range = yield* validateDailyMetricRange("google", { since, until });
      const currency = yield* requireAdCurrency("google", credentials.currency);
      const connection = yield* connectTo(credentials);
      const filteredAction = yield* parseGoogleConversionFilter(conversionAction);

      const mainQuery = searchGoogleAdsAllPages({
        ...connection,
        query: `SELECT campaign.id, campaign.name, campaign.status, campaign_budget.amount_micros, campaign_budget.explicitly_shared, segments.date, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value, metrics.all_conversions, metrics.all_conversions_value FROM campaign WHERE segments.date BETWEEN '${range.since}' AND '${range.until}'`,
      });

      const convQuery =
        filteredAction !== null
          ? searchGoogleAdsAllPages({
              ...connection,
              query: `SELECT campaign.id, segments.date, segments.conversion_action_name, metrics.all_conversions, metrics.all_conversions_value, metrics.conversions, metrics.conversions_value FROM campaign WHERE segments.date BETWEEN '${range.since}' AND '${range.until}'`,
            }).pipe(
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

      const conversionsByCampaignDay = indexGoogleConversions({
        convRows,
        filterAction: filteredAction,
        keyOf: extractGoogleDailyKey,
      });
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
        const connection = yield* connectTo(credentials);
        const campaignRef = yield* resolveGoogleCampaignRef({
          expectedCustomerId: connection.customerId,
          targetRef,
        });
        const [row] = yield* searchGoogleAdsAllPages({
          ...connection,
          query: `SELECT campaign.resource_name, campaign.name, campaign.status, campaign_budget.resource_name, campaign_budget.amount_micros, campaign_budget.explicitly_shared FROM campaign WHERE campaign.resource_name = '${campaignRef}'`,
        });
        if (row === undefined) {
          return yield* new AdAdapterError({
            kind: "invalid_request",
            network: "google",
            nothingWritten: true,
            reason: `Google Ads campaign ${campaignRef} was not found`,
          });
        }
        const dailyBudgetCents = microsToMinor(row.campaignBudget?.amountMicros, currency);
        const targetName = row.campaign?.name?.trim();

        return {
          active: row.campaign?.status === "ENABLED",
          budgetLevel: mapGoogleBudgetLevel(row.campaignBudget?.explicitlyShared),
          budgetRef: row.campaignBudget?.resourceName ?? campaignRef,
          canonicalTargetRef: campaignRef,
          dailyBudgetCents: dailyBudgetCents > 0 ? dailyBudgetCents : null,
          ...(targetName !== undefined && targetName.length > 0 ? { targetName } : {}),
        };
      },
      Effect.mapError((error) => classifyAdAdapterError("google", error)),
      Effect.tapError(recordAdAdapterErrorMetric),
    ),

    rollbackChange: Effect.fn(
      function* (input) {
        const connection = yield* beforeWriting(connectTo(input.credentials));
        const { previousValueSnapshot } = input;

        if (previousValueSnapshot.startsWith("removeCriterion:")) {
          return yield* removeCreatedCriterion(connection, input);
        }
        if (previousValueSnapshot.includes("|")) {
          return yield* restoreCampaignBudget(connection, input);
        }
        if (previousValueSnapshot === "ENABLED" || previousValueSnapshot === "PAUSED") {
          return yield* restoreCampaignStatus(connection, input, previousValueSnapshot);
        }

        return yield* new AdAdapterError({
          kind: "invalid_request",
          network: "google",
          nothingWritten: true,
          reason: `Unsupported rollback snapshot "${previousValueSnapshot}"`,
        });
      },
      Effect.mapError((error) => classifyAdAdapterError("google", error)),
      Effect.tapError(recordAdAdapterErrorMetric),
    ),
  };
};
