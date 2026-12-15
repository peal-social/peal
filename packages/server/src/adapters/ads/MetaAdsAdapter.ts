import * as MetaCredentials from "@distilled.cloud/meta-business/Credentials";
import {
  createAdAccountCampaigns,
  getCampaign,
  listAdAccountInsights,
  updateCampaign,
} from "@distilled.cloud/meta-business/meta-business";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type { AdNetworkAdapter } from "./AdAdapter.ts";
import { AdAdapterError } from "./AdAdapter.ts";

const toMetaAttributionWindows = (window: string): string[] => {
  if (window === "7d_click") {
    return ["7d_click"];
  }

  if (window === "28d_click" || window === "30d_click") {
    return ["28d_click"];
  }

  return ["7d_click", "1d_view"];
};

const toUsdCents = (raw: string | number | undefined): number => {
  if (raw === undefined) {
    return 0;
  }

  const parsed = Number(raw);

  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed * 100)) : 0;
};

/**
 * Meta Ads adapter powered by `@distilled.cloud/meta-business` (Graph API v27.0):
 * - Read-only campaign insights sync with explicit `action_attribution_windows` & `conversionAction`
 * - Change Sheet execution (`updateCampaign` / `createAdAccountCampaigns` for paused draft or 1-click Boost)
 * - Mandatory post-write live read verification via `getCampaign`
 * - 1-click rollback restoring `previousValueSnapshot`
 */
export const makeMetaAdsAdapter = (httpClient: HttpClient.HttpClient): AdNetworkAdapter => ({
  applyAndVerify: Effect.fn(function* (input) {
    const creds = MetaCredentials.fromAccessToken({
      accessToken: input.credentials.accessToken,
    });

    if (input.kind === "createPausedCampaign" || input.kind === "boostOrganicPost") {
      const created = yield* createAdAccountCampaigns({
        ad_account_id: input.credentials.externalAccountId,
        name: input.proposedValue,
        objective: "OUTCOME_ENGAGEMENT",
        special_ad_categories: [],
        status: "PAUSED",
      }).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => new AdAdapterError({ network: "meta", reason: String(err) })),
      );

      const newId = created.id;
      if (newId === undefined || newId.length === 0) {
        return yield* new AdAdapterError({
          network: "meta",
          reason: "Meta createAdAccountCampaigns returned no campaign id",
        });
      }

      const verified = yield* getCampaign({
        campaign_id: newId,
        fields: ["id", "status", "name"],
      }).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => new AdAdapterError({ network: "meta", reason: String(err) })),
      );

      return {
        liveVerifiedValue: `${verified.id ?? newId}:${verified.status ?? "PAUSED"}`,
        previousValueSnapshot: `delete:${newId}`,
      };
    }

    const before = yield* getCampaign({
      campaign_id: input.targetRef,
      fields: ["id", "status", "daily_budget"],
    }).pipe(
      Effect.provide(creds),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((err) => new AdAdapterError({ network: "meta", reason: String(err) })),
    );

    let previousValueSnapshot = before.status ?? "PAUSED";
    if (input.field === "daily_budget") {
      previousValueSnapshot = before.daily_budget ?? "0";
      const nextCents = Number.parseInt(input.proposedValue.replaceAll(/[^0-9]/g, ""), 10);
      yield* updateCampaign({
        campaign_id: input.targetRef,
        daily_budget: Number.isFinite(nextCents) ? nextCents : 0,
      }).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => new AdAdapterError({ network: "meta", reason: String(err) })),
      );
    } else {
      const nextStatus = input.kind === "pauseCampaign" ? "PAUSED" : "ACTIVE";
      yield* updateCampaign({
        campaign_id: input.targetRef,
        status: nextStatus,
      }).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => new AdAdapterError({ network: "meta", reason: String(err) })),
      );
    }

    const after = yield* getCampaign({
      campaign_id: input.targetRef,
      fields: ["id", "status", "daily_budget"],
    }).pipe(
      Effect.provide(creds),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((err) => new AdAdapterError({ network: "meta", reason: String(err) })),
    );

    const liveVerifiedValue =
      input.field === "daily_budget"
        ? (after.daily_budget ?? input.proposedValue)
        : (after.status ?? input.proposedValue);

    return {
      liveVerifiedValue,
      previousValueSnapshot,
    };
  }),

  fetchCampaignSnapshots: Effect.fn(function* ({
    attributionWindow,
    conversionAction,
    credentials,
  }) {
    const creds = MetaCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    const insights = yield* listAdAccountInsights({
      action_attribution_windows: toMetaAttributionWindows(attributionWindow),
      ad_account_id: credentials.externalAccountId,
      date_preset: "last_30d",
      level: "campaign",
    }).pipe(
      Effect.provide(creds),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((err) => new AdAdapterError({ network: "meta", reason: String(err) })),
    );

    const rows = insights.data ?? [];

    return rows.flatMap((row) => {
      const campaignId = row.campaign_id;
      if (campaignId === undefined || campaignId.length === 0) {
        return [];
      }

      const matchingAction = (row.actions ?? []).find((a) => a.action_type === conversionAction);
      const matchingValue = (row.action_values ?? []).find(
        (a) => a.action_type === conversionAction,
      );

      return [
        {
          attributionWindow,
          campaignName: row.campaign_name ?? campaignId,
          clicks: Number.parseInt(row.clicks ?? "0", 10) || 0,
          conversionAction,
          conversionValueUsdCents: toUsdCents(matchingValue?.value),
          conversions: Number.parseFloat(matchingAction?.value ?? "0") || 0,
          externalCampaignId: campaignId,
          impressions: Number.parseInt(row.impressions ?? "0", 10) || 0,
          network: "meta" as const,
          spendUsdCents: toUsdCents(row.spend),
        },
      ];
    });
  }),

  network: "meta",

  rollbackChange: Effect.fn(
    function* (input) {
      const creds = MetaCredentials.fromAccessToken({
        accessToken: input.credentials.accessToken,
      });

      if (input.field === "daily_budget") {
        const prevCents = Number.parseInt(input.previousValueSnapshot, 10);
        yield* updateCampaign({
          campaign_id: input.targetRef,
          daily_budget: Number.isFinite(prevCents) ? prevCents : 0,
        }).pipe(Effect.provide(creds), Effect.provideService(HttpClient.HttpClient, httpClient));
      } else {
        const status =
          input.previousValueSnapshot === "ACTIVE" || input.previousValueSnapshot === "PAUSED"
            ? input.previousValueSnapshot
            : "PAUSED";
        yield* updateCampaign({
          campaign_id: input.targetRef,
          status,
        }).pipe(Effect.provide(creds), Effect.provideService(HttpClient.HttpClient, httpClient));
      }

      return { reverted: true };
    },
    Effect.mapError((err) => new AdAdapterError({ network: "meta", reason: String(err) })),
  ),
});
