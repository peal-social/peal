import * as GcpCredentials from "@distilled.cloud/gcp/Credentials";
import {
  mutateCustomersCampaignBudgets,
  mutateCustomersCampaignCriteria,
  mutateCustomersCampaigns,
  searchCustomersGoogleAds,
} from "@distilled.cloud/gcp/googleads_v26";
import * as GcpRetry from "@distilled.cloud/gcp/Retry";
import { majorDecimalToMinorUnits, microsToMinorUnits, minorUnitsToMicros } from "@peal/shared/Ads";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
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
          previousValueSnapshot = `${budgetResourceName}|${prevMicros}`;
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

      const trimmedAction = conversionAction.trim();
      const shouldQueryConversionFilter = trimmedAction.length > 0 && trimmedAction !== "all";
      if (shouldQueryConversionFilter && !SAFE_CONVERSION_ACTION_RE.test(trimmedAction)) {
        return yield* new AdAdapterError({
          kind: "invalid_request",
          network: "google",
          reason: `Invalid Google Ads conversionAction filter "${conversionAction}"`,
        });
      }

      const searchAllPages = (query: string) =>
        Effect.gen(function* () {
          const allRows: NonNullable<
            Effect.Success<ReturnType<typeof searchCustomersGoogleAds>>["results"]
          > = [];
          let pageToken: string | undefined;
          for (let page = 0; page < 100; page += 1) {
            const res = yield* searchCustomersGoogleAds({
              customerId,
              ...(loginCustomerId !== undefined ? { loginCustomerId } : {}),
              ...(pageToken !== undefined ? { pageToken } : {}),
              query,
            }).pipe(
              Effect.provide(creds),
              Effect.provideService(HttpClient.HttpClient, httpClient),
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

      // Run true month-to-date (`THIS_MONTH`) traffic/cost query and optional conversion-action
      // query concurrently (GAQL prohibits combining both in one SELECT).
      const mainQuery = searchAllPages(
        "SELECT campaign.id, campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value FROM campaign WHERE segments.date DURING THIS_MONTH",
      );

      const convQuery = shouldQueryConversionFilter
        ? searchAllPages(
            `SELECT campaign.id, metrics.conversions, metrics.conversions_value FROM campaign WHERE segments.date DURING THIS_MONTH AND segments.conversion_action_name = '${trimmedAction}'`,
          ).pipe(
            Effect.mapError(
              (classified) =>
                new AdAdapterError({
                  kind: classified.kind,
                  network: "google",
                  reason: `Google Ads conversion_action filter query failed for "${trimmedAction}": ${classified.reason}`,
                }),
            ),
          )
        : Effect.succeed(null);

      const [rows, convRows] = yield* Effect.all([mainQuery, convQuery], {
        concurrency: 2,
      });

      const conversionsByCampaign = new Map<
        string,
        { readonly conversions: number; readonly conversionsValue: number }
      >();
      const appliedConversionFilter = shouldQueryConversionFilter;
      if (convRows !== null) {
        for (const row of convRows) {
          const cid = row.campaign?.id;
          if (cid !== undefined && cid.length > 0) {
            const existing = conversionsByCampaign.get(cid);
            conversionsByCampaign.set(cid, {
              conversions: (existing?.conversions ?? 0) + (row.metrics?.conversions ?? 0),
              conversionsValue:
                (existing?.conversionsValue ?? 0) + (row.metrics?.conversionsValue ?? 0),
            });
          }
        }
      }

      return rows.flatMap((row) => {
        const id = row.campaign?.id;
        if (id === undefined || id.length === 0) {
          return [];
        }

        const filteredConv = conversionsByCampaign.get(id);
        const conversions = appliedConversionFilter
          ? (filteredConv?.conversions ?? 0)
          : (row.metrics?.conversions ?? 0);
        const conversionsValue = appliedConversionFilter
          ? (filteredConv?.conversionsValue ?? 0)
          : (row.metrics?.conversionsValue ?? 0);

        return [
          {
            attributionWindow,
            campaignName: row.campaign?.name ?? id,
            clicks: Number.parseInt(row.metrics?.clicks ?? "0", 10) || 0,
            conversionAction,
            conversionValueUsdCents: Math.max(
              0,
              majorDecimalToMinorUnits(conversionsValue, currency),
            ),
            conversions,
            currency,
            externalCampaignId: id,
            impressions: Number.parseInt(row.metrics?.impressions ?? "0", 10) || 0,
            network: "google" as const,
            spendUsdCents: microsToMinor(row.metrics?.costMicros, currency),
          },
        ];
      });
    }, Effect.tapError(recordAdAdapterErrorMetric)),

    network: "google",

    rollbackChange: Effect.fn(
      function* (input) {
        const httpClient = yield* resolveHttpClient();
        const creds = GcpCredentials.fromAccessToken({
          accessToken: input.credentials.accessToken,
        });
        const customerId = input.credentials.externalAccountId.replaceAll("-", "");
        const loginCustomerId = input.credentials.loginCustomerId?.replaceAll("-", "");

        if (input.previousValueSnapshot.startsWith("removeCriterion:")) {
          const criterionResourceName = input.previousValueSnapshot.slice(
            "removeCriterion:".length,
          );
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

          return { reverted: true };
        }

        if (input.previousValueSnapshot.includes("|")) {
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

          return { reverted: true };
        }

        if (input.previousValueSnapshot === "ENABLED" || input.previousValueSnapshot === "PAUSED") {
          const campaignRef = yield* validateOwnedResource(
            GOOGLE_CAMPAIGN_RESOURCE_RE,
            input.targetRef,
            customerId,
            "campaign",
          );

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
                    status: input.previousValueSnapshot,
                  },
                  updateMask: "status",
                },
              ],
            }).pipe(GcpRetry.none),
          );

          return { reverted: true };
        }

        return yield* new AdAdapterError({
          kind: "invalid_request",
          network: "google",
          reason: `Unsupported rollback snapshot "${input.previousValueSnapshot}"`,
        });
      },
      Effect.mapError((err) => classifyAdAdapterError("google", err)),
      Effect.tapError(recordAdAdapterErrorMetric),
    ),
  };
};
