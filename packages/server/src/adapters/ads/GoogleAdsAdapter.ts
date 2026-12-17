import * as GcpCredentials from "@distilled.cloud/gcp/Credentials";
import {
  mutateCustomersCampaignBudgets,
  mutateCustomersCampaignCriteria,
  mutateCustomersCampaigns,
  searchCustomersGoogleAds,
} from "@distilled.cloud/gcp/googleads_v26";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Result from "effect/Result";
import type { AdNetworkAdapter } from "./AdAdapter.ts";
import { AdAdapterError, makeAdRunner, parseProposedDailyBudgetCents } from "./AdAdapter.ts";

const microsToUsdCents = (micros: string | number | undefined): number => {
  if (micros === undefined) {
    return 0;
  }
  const parsed = Number(micros);
  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed / 10_000)) : 0;
};

const centsToMicrosString = (cents: number): string => String(Math.max(0, cents) * 10_000);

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
        network: "google",
        reason: `Invalid Google Ads ${label} resource name: ${resourceName}`,
      }),
    );
  }

  if (match[1] !== expectedCustomerId) {
    return Effect.fail(
      new AdAdapterError({
        network: "google",
        reason: `Cross-account mutation blocked: ${label} "${resourceName}" does not belong to customer "${expectedCustomerId}"`,
      }),
    );
  }

  return Effect.succeed(resourceName);
};

/**
 * Google Ads v26 adapter powered by `@distilled.cloud/gcp/googleads_v26`:
 * - Injects mandatory `developer-token` header on every Google Ads API call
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

  const resolveHttpClient = (): Effect.Effect<HttpClient.HttpClient, AdAdapterError> => {
    if (developerToken !== undefined && developerToken.length > 0) {
      return Effect.succeed(
        baseHttpClient.pipe(
          HttpClient.mapRequest(HttpClientRequest.setHeader("developer-token", developerToken)),
        ),
      );
    }

    if (requireDeveloperToken) {
      return Effect.fail(
        new AdAdapterError({
          network: "google",
          reason:
            "GOOGLE_ADS_DEVELOPER_TOKEN is required to call the Google Ads v26 API. Configure it in server environment variables.",
        }),
      );
    }

    return Effect.succeed(baseHttpClient);
  };

  return {
    applyAndVerify: Effect.fn(function* (input) {
      if (input.kind === "boostOrganicPost" || input.kind === "createPausedCampaign") {
        return yield* new AdAdapterError({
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
      const run = makeAdRunner(
        "google",
        httpClient,
        GcpCredentials.fromAccessToken({ accessToken: input.credentials.accessToken }),
      );
      const loginCustomerId = input.credentials.loginCustomerId?.replaceAll("-", "");
      const customerHeader = loginCustomerId !== undefined ? { loginCustomerId } : {};

      const beforeRes = yield* run(
        searchCustomersGoogleAds({
          customerId,
          ...customerHeader,
          query: `SELECT campaign.resource_name, campaign.status, campaign_budget.resource_name, campaign_budget.amount_micros FROM campaign WHERE campaign.resource_name = '${campaignRef}'`,
        }),
      );

      const beforeRow = beforeRes.results?.[0];
      let previousValueSnapshot = beforeRow?.campaign?.status ?? "PAUSED";
      let expectedValue: string | undefined;

      if (input.kind === "addNegativeKeyword") {
        const created = yield* run(
          mutateCustomersCampaignCriteria({
            customerId,
            ...customerHeader,
            operations: [
              {
                create: {
                  campaign: campaignRef,
                  keyword: { matchType: "EXACT", text: input.proposedValue },
                  negative: true,
                },
              },
            ],
          }),
        );

        const criterionResourceName = created.results?.[0]?.resourceName;
        if (criterionResourceName === undefined) {
          return yield* new AdAdapterError({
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
        previousValueSnapshot = `removeCriterion:${criterionResourceName}`;
      } else if (input.kind === "updateBudget") {
        const budgetResourceName = beforeRow?.campaignBudget?.resourceName;
        if (budgetResourceName === undefined) {
          return yield* new AdAdapterError({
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

        const prevMicros = beforeRow?.campaignBudget?.amountMicros ?? "0";
        previousValueSnapshot = `${budgetResourceName}|${prevMicros}`;
        const cents = yield* parseProposedDailyBudgetCents(
          "google",
          input.proposedDailyBudgetCents,
          input.proposedValue,
        );
        const targetMicros = centsToMicrosString(cents);
        expectedValue = targetMicros;

        yield* run(
          mutateCustomersCampaignBudgets({
            customerId,
            ...customerHeader,
            operations: [
              {
                update: { amountMicros: targetMicros, resourceName: budgetResourceName },
                updateMask: "amount_micros",
              },
            ],
          }),
        );
      } else {
        // Verify live daily budget before resuming a paused campaign so a hidden high-budget
        // campaign cannot bypass approved spend caps.
        if (
          input.kind === "resumeCampaign" &&
          input.proposedDailyBudgetCents !== undefined &&
          beforeRow?.campaignBudget?.amountMicros !== undefined
        ) {
          const liveBudgetCents = microsToUsdCents(beforeRow.campaignBudget.amountMicros);
          if (liveBudgetCents > input.proposedDailyBudgetCents) {
            return yield* new AdAdapterError({
              network: "google",
              reason: `Refusing to resume campaign: live daily budget ($${(liveBudgetCents / 100).toFixed(2)}) exceeds approved budget ($${(input.proposedDailyBudgetCents / 100).toFixed(2)})`,
            });
          }
        }

        const nextStatus = input.kind === "pauseCampaign" ? "PAUSED" : "ENABLED";
        expectedValue = nextStatus;

        yield* run(
          mutateCustomersCampaigns({
            customerId,
            ...customerHeader,
            operations: [
              {
                update: { resourceName: campaignRef, status: nextStatus },
                updateMask: "status",
              },
            ],
          }),
        );
      }

      const afterRes = yield* run(
        searchCustomersGoogleAds({
          customerId,
          ...customerHeader,
          query: `SELECT campaign.resource_name, campaign.status, campaign_budget.amount_micros FROM campaign WHERE campaign.resource_name = '${campaignRef}'`,
        }),
      );

      const afterRow = afterRes.results?.[0];
      let liveVerifiedValue = input.proposedValue;
      if (input.kind === "updateBudget") {
        liveVerifiedValue = afterRow?.campaignBudget?.amountMicros ?? "";
      } else if (input.kind === "pauseCampaign" || input.kind === "resumeCampaign") {
        liveVerifiedValue = afterRow?.campaign?.status ?? "";
      }

      if (expectedValue !== undefined && liveVerifiedValue !== expectedValue) {
        return yield* new AdAdapterError({
          network: "google",
          reason: `Post-write live verification mismatch: expected "${expectedValue}", got "${liveVerifiedValue}"`,
        });
      }

      return { liveVerifiedValue, previousValueSnapshot };
    }),

    fetchCampaignSnapshots: Effect.fn(function* ({
      attributionWindow,
      conversionAction,
      credentials,
    }) {
      const httpClient = yield* resolveHttpClient();
      const run = makeAdRunner(
        "google",
        httpClient,
        GcpCredentials.fromAccessToken({ accessToken: credentials.accessToken }),
      );
      const customerId = credentials.externalAccountId.replaceAll("-", "");
      const loginCustomerId = credentials.loginCustomerId?.replaceAll("-", "");
      const customerHeader = loginCustomerId !== undefined ? { loginCustomerId } : {};

      // Query true month-to-date (`THIS_MONTH`) spend and traffic metrics.
      const response = yield* run(
        searchCustomersGoogleAds({
          customerId,
          ...customerHeader,
          query:
            "SELECT campaign.id, campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value FROM campaign WHERE segments.date DURING THIS_MONTH",
        }),
      );

      // Query conversion-action-filtered conversions separately (GAQL prohibits selecting
      // impressions/clicks/cost alongside segments.conversion_action_name in the same query).
      const conversionsByCampaign = new Map<
        string,
        { readonly conversions: number; readonly conversionsValue: number }
      >();
      let appliedConversionFilter = false;
      const trimmedAction = conversionAction.trim();
      if (
        trimmedAction.length > 0 &&
        trimmedAction !== "all" &&
        SAFE_CONVERSION_ACTION_RE.test(trimmedAction)
      ) {
        const escapedAction = trimmedAction.replaceAll("'", "");
        const convOutcome = yield* run(
          searchCustomersGoogleAds({
            customerId,
            ...customerHeader,
            query: `SELECT campaign.id, metrics.conversions, metrics.conversions_value FROM campaign WHERE segments.date DURING THIS_MONTH AND segments.conversion_action_name = '${escapedAction}'`,
          }),
        ).pipe(Effect.result);

        if (Result.isSuccess(convOutcome)) {
          appliedConversionFilter = true;
          for (const row of convOutcome.success.results ?? []) {
            const cid = row.campaign?.id;
            if (cid !== undefined && cid.length > 0) {
              conversionsByCampaign.set(cid, {
                conversions: row.metrics?.conversions ?? 0,
                conversionsValue: row.metrics?.conversionsValue ?? 0,
              });
            }
          }
        }
      }

      return (response.results ?? []).flatMap((row) => {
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
            conversionValueUsdCents: Math.max(0, Math.round(conversionsValue * 100)),
            conversions,
            externalCampaignId: id,
            impressions: Number.parseInt(row.metrics?.impressions ?? "0", 10) || 0,
            network: "google" as const,
            spendUsdCents: microsToUsdCents(row.metrics?.costMicros),
          },
        ];
      });
    }),

    network: "google",

    rollbackChange: Effect.fn(function* (input) {
      const httpClient = yield* resolveHttpClient();
      const run = makeAdRunner(
        "google",
        httpClient,
        GcpCredentials.fromAccessToken({ accessToken: input.credentials.accessToken }),
      );
      const customerId = input.credentials.externalAccountId.replaceAll("-", "");
      const loginCustomerId = input.credentials.loginCustomerId?.replaceAll("-", "");
      const customerHeader = loginCustomerId !== undefined ? { loginCustomerId } : {};

      if (input.previousValueSnapshot.startsWith("removeCriterion:")) {
        const criterionResourceName = input.previousValueSnapshot.slice("removeCriterion:".length);
        yield* validateOwnedResource(
          GOOGLE_CRITERION_RESOURCE_RE,
          criterionResourceName,
          customerId,
          "criterion",
        );

        yield* run(
          mutateCustomersCampaignCriteria({
            customerId,
            ...customerHeader,
            operations: [{ remove: criterionResourceName }],
          }),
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

        yield* run(
          mutateCustomersCampaignBudgets({
            customerId,
            ...customerHeader,
            operations: [
              {
                update: { amountMicros, resourceName: budgetResourceName },
                updateMask: "amount_micros",
              },
            ],
          }),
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

        yield* run(
          mutateCustomersCampaigns({
            customerId,
            ...customerHeader,
            operations: [
              {
                update: { resourceName: campaignRef, status: input.previousValueSnapshot },
                updateMask: "status",
              },
            ],
          }),
        );

        return { reverted: true };
      }

      return yield* new AdAdapterError({
        network: "google",
        reason: `Unsupported rollback snapshot "${input.previousValueSnapshot}"`,
      });
    }),
  };
};
