import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { AdAccount } from "../AdAccount/AdAccount.aggregate.ts";
import { AdAccountId } from "../AdAccount/AdAccount.id.ts";
import { AdAccountNotFound } from "../AdAccount/AdAccountNotFound.rejection.ts";
import { readAds } from "../Permissions.ts";
import { Campaign, Insights } from "./Insights.ts";

/** One connected ad account's campaigns, as last read from its network, a page at a time. */
export class Campaigns extends Domain.Query(
  "Campaigns",
  {
    input: { adAccountId: AdAccountId },
    success: Campaign,
    paged: true,
    middleware: [Session],
    rejects: [MissingPermission, AdAccountNotFound],
  },
  { description: "An ad account's campaigns, as last read from its network. Needs ads:read." },
) {}

/** A member with ads:read of the workspace that connected the account; any other is told it is not found. */
export const CampaignsLive = Campaigns.toLayer(
  Effect.gen(function* () {
    const insights = yield* Insights;
    const accounts = yield* AdAccount;

    return Effect.fn(function* ({ adAccountId }, page) {
      const account = yield* accounts.get(adAccountId);
      if (account._tag !== "Connected") return yield* AdAccountNotFound.make({ adAccountId });
      yield* memberWith(readAds, account.workspaceId);
      return yield* insights.campaigns(adAccountId, { after: page.after ?? null, take: page.take });
    });
  }),
  { take: { default: 50, max: 200 } },
);
