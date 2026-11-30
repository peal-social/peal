import * as Domain from "@alchemy.run/domain";
import { Ads } from "./Ads.model.ts";

/** What a workspace's members reach: their ad accounts, what each may spend, and their boosts. */
export class MemberApi extends Domain.Api(
  "ads",
  {
    model: Ads,
    commands: ["RequestBoost", "StopBoost", "AllowSpending", "StopSpending", "DisconnectAdAccount"],
    views: ["Account", "Spending", "Details"],
    streams: [],
    queries: ["Campaigns", "Accounts", "Boosts"],
  },
  {
    description:
      "A workspace's ad accounts: boost a published post within the monthly ceiling an owner allowed, allow or stop an account's spending, disconnect an account, and read accounts, ceilings and boosts.",
  },
) {}
