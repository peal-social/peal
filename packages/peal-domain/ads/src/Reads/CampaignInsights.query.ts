import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { AdAccount } from "../AdAccount/AdAccount.aggregate.ts";
import { AdAccountId } from "../AdAccount/AdAccount.id.ts";
import { AdAccountNotFound } from "../AdAccount/AdAccountNotFound.rejection.ts";
import { Currency } from "../Money.ts";
import { readAds } from "../Permissions.ts";
import { type Campaign, type CampaignPage, Insights, ObjectStatus } from "./Insights.ts";
import { checkRange, InvalidRange } from "./InvalidRange.rejection.ts";
import { Day, InsightTotals, totalsOf } from "./Totals.ts";

/** A campaign with what it added up to over the range. */
export const CampaignTotals = Schema.Struct({
  campaignId: Schema.String,
  name: Schema.String,
  status: ObjectStatus,
  ...InsightTotals.fields,
});
export type CampaignTotals = typeof CampaignTotals.Type;

/** The most campaigns one answer names: those that spent most first. */
export const maxCampaigns = 500;

/** One connected ad account's campaigns with their numbers over a range, those that spent most first. */
export class CampaignInsights extends Domain.Query(
  "CampaignInsights",
  {
    input: { adAccountId: AdAccountId, since: Day, until: Day },
    success: Schema.Struct({ currency: Currency, campaigns: Schema.Array(CampaignTotals) }),
    middleware: [Session],
    rejects: [MissingPermission, AdAccountNotFound, InvalidRange],
  },
  {
    description: `An ad account's campaigns that have numbers from \`since\` to \`until\` (days of the account's calendar, both included), each with its name, status, spend in minor units of the account's currency, impressions, clicks and results over the range, those that spent most first, ${maxCampaigns} at most. Needs ads:read.`,
  },
) {}

/** A member with ads:read of the workspace that connected the account; any other is told it is not found. */
export const CampaignInsightsLive = CampaignInsights.toLayer(
  Effect.gen(function* () {
    const insights = yield* Insights;
    const accounts = yield* AdAccount;

    return Effect.fn(function* ({ adAccountId, since, until }) {
      const account = yield* accounts.get(adAccountId);
      if (account._tag !== "Connected") return yield* AdAccountNotFound.make({ adAccountId });
      yield* memberWith(readAds, account.workspaceId);
      const invalid = checkRange({ since, until });
      if (invalid !== undefined) return yield* invalid;
      const days = yield* insights.days(adAccountId, { since, until }, { _tag: "Campaigns" });
      const named = new Map<string, Campaign>();
      let after: string | null = null;
      do {
        const page: CampaignPage = yield* insights.campaigns(adAccountId, { after, take: 200 });
        for (const each of page.entries) named.set(each.campaignId, each);
        after = page.cursor;
      } while (after !== null);

      const ofCampaign = new Map<string, Array<(typeof days)[number]>>();
      for (const day of days)
        ofCampaign.set(day.objectId, [...(ofCampaign.get(day.objectId) ?? []), day]);
      const campaigns = [...ofCampaign.entries()]
        .flatMap(([campaignId, own]) => {
          const campaign = named.get(campaignId);
          return campaign === undefined ? [] : [{ ...campaign, ...totalsOf(own) }];
        })
        .sort((a, b) => b.spend - a.spend || a.campaignId.localeCompare(b.campaignId))
        .slice(0, maxCampaigns);
      return { currency: account.currency, campaigns };
    });
  }),
);
