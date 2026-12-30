import {
  listAdAccountAdsets,
  listAdAccountCampaigns,
  listCampaignAdsets,
} from "@distilled.cloud/meta-business/meta-business";
import type { AdCampaignStatus } from "@peal/shared/Ads";
import { metaAmountToMinorUnits } from "@peal/shared/Ads";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { pipe } from "effect/Function";
import * as Stream from "effect/Stream";
import type { AdCampaignMetricRow } from "./AdAdapter.ts";
import type { MetaAdsConnection, MetaCampaign } from "./MetaAdsConnection.ts";
import { readMeta } from "./MetaAdsConnection.ts";

const PAGE_SIZE = 200;

/** Reads a Graph API budget field. `null` when Meta reports none, as for budgets set per ad set. */
export const parseMetaDailyBudget = (raw: string | undefined, currency: string): number | null => {
  if (raw === undefined || !/^\d+$/u.test(raw)) {
    return null;
  }

  const minorUnits = metaAmountToMinorUnits(Number.parseInt(raw, 10), currency);

  return minorUnits > 0 ? minorUnits : null;
};

interface BudgetedAdSet {
  readonly campaign_id?: string | undefined;
  readonly daily_budget?: string | undefined;
  readonly status?: string | undefined;
}

/**
 * What a campaign's ad sets spend a day together once it runs. Meta keeps the status of an ad set on
 * `ACTIVE` while only its campaign is paused, so those start with it. `null` when one of them has no
 * daily budget: nothing limits what that one spends a day.
 */
const dailyBudgetOfAdSets = (adSets: readonly BudgetedAdSet[], currency: string): number | null => {
  const budgets = pipe(
    adSets,
    Array.filter(({ status }) => status === "ACTIVE"),
    Array.map((adSet) => parseMetaDailyBudget(adSet.daily_budget, currency)),
  );

  return Array.isReadonlyArrayEmpty(budgets) || budgets.includes(null)
    ? null
    : budgets.reduce<number>((total, budget) => total + (budget ?? 0), 0);
};

interface MetaDailyBudget {
  readonly budgetLevel: "adset" | "campaign";
  readonly dailyBudgetCents: number | null;
}

/** The daily budget set on a campaign itself, or `undefined` when its ad sets have the budgets. */
const ownBudgetOf = (
  campaign: Pick<MetaCampaign, "daily_budget" | "lifetime_budget">,
  currency: string,
): MetaDailyBudget | undefined => {
  const dailyBudgetCents = parseMetaDailyBudget(campaign.daily_budget, currency);

  return dailyBudgetCents !== null ||
    parseMetaDailyBudget(campaign.lifetime_budget, currency) !== null
    ? { budgetLevel: "campaign", dailyBudgetCents }
    : undefined;
};

/** What a campaign spends a day once it runs, whether the budget is its own or its ad sets'. */
export const readMetaDailyBudget = Effect.fnUntraced(function* (
  connection: MetaAdsConnection,
  {
    campaign,
    campaignId,
    currency,
  }: {
    readonly campaign: MetaCampaign;
    readonly campaignId: string;
    readonly currency: string;
  },
) {
  const ownBudget = ownBudgetOf(campaign, currency);
  if (ownBudget !== undefined) {
    return ownBudget;
  }

  const pages = yield* readMeta(
    connection,
    Stream.runCollect(
      listCampaignAdsets.pages({
        campaign_id: campaignId,
        fields: ["id", "status", "daily_budget"],
        limit: PAGE_SIZE,
      }),
    ),
  );
  const adSets = pages.flatMap((page) => page.data ?? []);

  const adSetBudget: MetaDailyBudget = {
    budgetLevel: "adset",
    dailyBudgetCents: dailyBudgetOfAdSets(adSets, currency),
  };

  return adSetBudget;
});

const CAMPAIGN_STATUSES: ReadonlyMap<string, AdCampaignStatus> = new Map([
  ["ACTIVE", "active"],
  ["ARCHIVED", "archived"],
  ["DELETED", "archived"],
  ["PAUSED", "paused"],
]);

type MetaCampaignMetadata = Pick<
  AdCampaignMetricRow,
  "budgetLevel" | "campaignStatus" | "dailyBudgetCents"
>;

/** Whether each campaign runs and what its budget is, by campaign id. */
export const readMetaCampaignMetadata = Effect.fnUntraced(function* (
  connection: MetaAdsConnection,
  currency: string,
) {
  const request = { ad_account_id: connection.accountNodeId, limit: PAGE_SIZE };
  const campaignPages = yield* readMeta(
    connection,
    Stream.runCollect(
      listAdAccountCampaigns.pages({
        ...request,
        fields: ["id", "effective_status", "daily_budget", "lifetime_budget"],
      }),
    ),
  );
  const campaigns = campaignPages.flatMap((page) => page.data ?? []);
  const adSetPages = campaigns.every((campaign) => ownBudgetOf(campaign, currency) !== undefined)
    ? []
    : yield* readMeta(
        connection,
        Stream.runCollect(
          listAdAccountAdsets.pages({
            ...request,
            fields: ["id", "campaign_id", "status", "daily_budget"],
          }),
        ),
      );
  const adSetsByCampaign = Array.groupBy(
    adSetPages.flatMap((page) => page.data ?? []),
    (adSet) => adSet.campaign_id ?? "",
  );

  return new Map<string, MetaCampaignMetadata>(
    campaigns.map((campaign) => {
      const id = campaign.id ?? "";

      return [
        id,
        {
          campaignStatus: CAMPAIGN_STATUSES.get(campaign.effective_status ?? "") ?? "unknown",
          ...(ownBudgetOf(campaign, currency) ?? {
            budgetLevel: "adset",
            dailyBudgetCents: dailyBudgetOfAdSets(adSetsByCampaign[id] ?? [], currency),
          }),
        },
      ];
    }),
  );
});
