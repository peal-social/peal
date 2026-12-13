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
import { Insights } from "./Insights.ts";
import { checkRange, InvalidRange } from "./InvalidRange.rejection.ts";
import { byDay, Day, DayTotals, InsightTotals, totalsOf } from "./Totals.ts";

/**
 * One connected ad account's numbers per day over a range of its own
 * calendar, as last read from its network: what its campaigns spent,
 * showed and were clicked, and the results counted. "Insights", the word
 * of the three APIs compared that read ads.
 */
export class AccountInsights extends Domain.Query(
  "AccountInsights",
  {
    input: { adAccountId: AdAccountId, since: Day, until: Day },
    success: Schema.Struct({
      currency: Currency,
      days: Schema.Array(DayTotals),
      totals: InsightTotals,
    }),
    middleware: [Session],
    rejects: [MissingPermission, AdAccountNotFound, InvalidRange],
  },
  {
    description:
      "An ad account's numbers per day from `since` to `until` (days of the account's calendar, both included): spend in minor units of its currency, impressions, clicks and results, as last read from its network, with their totals. Days nothing was read of are left out. Needs ads:read.",
  },
) {}

/** A member with ads:read of the workspace that connected the account; any other is told it is not found. */
export const AccountInsightsLive = AccountInsights.toLayer(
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

      return { currency: account.currency, days: byDay(days), totals: totalsOf(days) };
    });
  }),
);
