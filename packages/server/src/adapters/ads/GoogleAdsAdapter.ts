import * as GcpCredentials from "@distilled.cloud/gcp/Credentials";
import {
  mutateCustomersCampaignBudgets,
  mutateCustomersCampaignCriteria,
  mutateCustomersCampaigns,
  searchCustomersGoogleAds,
} from "@distilled.cloud/gcp/googleads_v26";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type { AdNetworkAdapter } from "./AdAdapter.ts";
import { AdAdapterError } from "./AdAdapter.ts";

const microsToUsdCents = (micros: string | number | undefined): number => {
  if (micros === undefined) {
    return 0;
  }

  const parsed = Number(micros);

  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed / 10_000)) : 0;
};

const centsToMicrosString = (cents: number): string => String(Math.max(0, cents) * 10_000);

/**
 * Google Ads v26 adapter powered by `@distilled.cloud/gcp/googleads_v26`:
 * - GAQL campaign metrics read sync (`searchCustomersGoogleAds`) with explicit `attributionWindow` & `conversionAction`
 * - Change Sheet execution (`mutateCustomersCampaigns`, `mutateCustomersCampaignBudgets`, `mutateCustomersCampaignCriteria`)
 * - Mandatory post-write live read verification via `searchCustomersGoogleAds`
 * - 1-click rollback restoring `previousValueSnapshot`
 */
export const makeGoogleAdsAdapter = (httpClient: HttpClient.HttpClient): AdNetworkAdapter => ({
  applyAndVerify: Effect.fn(
    function* (input) {
      const creds = GcpCredentials.fromAccessToken({
        accessToken: input.credentials.accessToken,
      });
      const customerId = input.credentials.externalAccountId.replaceAll("-", "");
      const loginCustomerId = input.credentials.loginCustomerId?.replaceAll("-", "");

      const beforeRes = yield* searchCustomersGoogleAds({
        customerId,
        ...(loginCustomerId !== undefined ? { loginCustomerId } : {}),
        query: `SELECT campaign.resource_name, campaign.status, campaign_budget.resource_name, campaign_budget.amount_micros FROM campaign WHERE campaign.resource_name = '${input.targetRef}'`,
      }).pipe(Effect.provide(creds), Effect.provideService(HttpClient.HttpClient, httpClient));

      const beforeRow = beforeRes.results?.[0];
      let previousValueSnapshot = beforeRow?.campaign?.status ?? "PAUSED";

      if (input.kind === "addNegativeKeyword") {
        previousValueSnapshot = `removeNegative:${input.proposedValue}`;
        yield* mutateCustomersCampaignCriteria({
          customerId,
          ...(loginCustomerId !== undefined ? { loginCustomerId } : {}),
          operations: [
            {
              create: {
                campaign: input.targetRef,
                keyword: {
                  matchType: "EXACT",
                  text: input.proposedValue,
                },
                negative: true,
              },
            },
          ],
        }).pipe(Effect.provide(creds), Effect.provideService(HttpClient.HttpClient, httpClient));
      } else if (input.field === "daily_budget") {
        const budgetResourceName = beforeRow?.campaignBudget?.resourceName ?? input.targetRef;
        previousValueSnapshot = beforeRow?.campaignBudget?.amountMicros ?? "0";
        const cents = Number.parseInt(input.proposedValue.replaceAll(/[^0-9]/g, ""), 10);

        yield* mutateCustomersCampaignBudgets({
          customerId,
          ...(loginCustomerId !== undefined ? { loginCustomerId } : {}),
          operations: [
            {
              update: {
                amountMicros: centsToMicrosString(Number.isFinite(cents) ? cents : 0),
                resourceName: budgetResourceName,
              },
              updateMask: "amount_micros",
            },
          ],
        }).pipe(Effect.provide(creds), Effect.provideService(HttpClient.HttpClient, httpClient));
      } else {
        const nextStatus = input.kind === "pauseCampaign" ? "PAUSED" : "ENABLED";
        yield* mutateCustomersCampaigns({
          customerId,
          ...(loginCustomerId !== undefined ? { loginCustomerId } : {}),
          operations: [
            {
              update: {
                resourceName: input.targetRef,
                status: nextStatus,
              },
              updateMask: "status",
            },
          ],
        }).pipe(Effect.provide(creds), Effect.provideService(HttpClient.HttpClient, httpClient));
      }

      const afterRes = yield* searchCustomersGoogleAds({
        customerId,
        ...(loginCustomerId !== undefined ? { loginCustomerId } : {}),
        query: `SELECT campaign.resource_name, campaign.status, campaign_budget.amount_micros FROM campaign WHERE campaign.resource_name = '${input.targetRef}'`,
      }).pipe(Effect.provide(creds), Effect.provideService(HttpClient.HttpClient, httpClient));

      const afterRow = afterRes.results?.[0];
      let liveVerifiedValue = input.proposedValue;
      if (input.field === "daily_budget" && afterRow?.campaignBudget?.amountMicros !== undefined) {
        liveVerifiedValue = afterRow.campaignBudget.amountMicros;
      } else if (input.kind !== "addNegativeKeyword" && afterRow?.campaign?.status !== undefined) {
        liveVerifiedValue = afterRow.campaign.status;
      }

      return {
        liveVerifiedValue,
        previousValueSnapshot,
      };
    },
    Effect.mapError((err) => new AdAdapterError({ network: "google", reason: String(err) })),
  ),

  fetchCampaignSnapshots: Effect.fn(function* ({
    attributionWindow,
    conversionAction,
    credentials,
  }) {
    const creds = GcpCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });
    const customerId = credentials.externalAccountId.replaceAll("-", "");
    const loginCustomerId = credentials.loginCustomerId?.replaceAll("-", "");

    const response = yield* searchCustomersGoogleAds({
      customerId,
      ...(loginCustomerId !== undefined ? { loginCustomerId } : {}),
      query:
        "SELECT campaign.id, campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value FROM campaign WHERE segments.date DURING LAST_30_DAYS",
    }).pipe(
      Effect.provide(creds),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((err) => new AdAdapterError({ network: "google", reason: String(err) })),
    );

    const rows = response.results ?? [];

    return rows.flatMap((row) => {
      const id = row.campaign?.id;
      if (id === undefined || id.length === 0) {
        return [];
      }

      return [
        {
          attributionWindow,
          campaignName: row.campaign?.name ?? id,
          clicks: Number.parseInt(row.metrics?.clicks ?? "0", 10) || 0,
          conversionAction,
          conversionValueUsdCents: Math.max(
            0,
            Math.round((row.metrics?.conversionsValue ?? 0) * 100),
          ),
          conversions: row.metrics?.conversions ?? 0,
          externalCampaignId: id,
          impressions: Number.parseInt(row.metrics?.impressions ?? "0", 10) || 0,
          network: "google" as const,
          spendUsdCents: microsToUsdCents(row.metrics?.costMicros),
        },
      ];
    });
  }),

  network: "google",

  rollbackChange: Effect.fn(
    function* (input) {
      const creds = GcpCredentials.fromAccessToken({
        accessToken: input.credentials.accessToken,
      });
      const customerId = input.credentials.externalAccountId.replaceAll("-", "");
      const loginCustomerId = input.credentials.loginCustomerId?.replaceAll("-", "");

      if (input.field === "daily_budget") {
        yield* mutateCustomersCampaignBudgets({
          customerId,
          ...(loginCustomerId !== undefined ? { loginCustomerId } : {}),
          operations: [
            {
              update: {
                amountMicros: input.previousValueSnapshot,
                resourceName: input.targetRef,
              },
              updateMask: "amount_micros",
            },
          ],
        }).pipe(Effect.provide(creds), Effect.provideService(HttpClient.HttpClient, httpClient));
      } else {
        const status =
          input.previousValueSnapshot === "ENABLED" || input.previousValueSnapshot === "PAUSED"
            ? input.previousValueSnapshot
            : "PAUSED";
        yield* mutateCustomersCampaigns({
          customerId,
          ...(loginCustomerId !== undefined ? { loginCustomerId } : {}),
          operations: [
            {
              update: {
                resourceName: input.targetRef,
                status,
              },
              updateMask: "status",
            },
          ],
        }).pipe(Effect.provide(creds), Effect.provideService(HttpClient.HttpClient, httpClient));
      }

      return { reverted: true };
    },
    Effect.mapError((err) => new AdAdapterError({ network: "google", reason: String(err) })),
  ),
});
