import * as Domain from "@alchemy.run/domain";
import { Ads } from "./Ads.model.ts";

/** What a workspace's members reach: their ad accounts, what each may spend, and their boosts. */
export class MemberApi extends Domain.Api(
  "ads",
  {
    model: Ads,
    commands: [
      "RequestBoost",
      "ReserveSpend",
      "StopBoost",
      "PauseBoost",
      "ResumeBoost",
      "AllowSpending",
      "StopSpending",
      "DisconnectAdAccount",
      "RemoveSignIn",
    ],
    views: ["Account", "Spending", "Details", "SignIns"],
    streams: [],
    queries: [
      "Campaigns",
      "Accounts",
      "Boosts",
      "AccountInsights",
      "CampaignInsights",
      "PostInsights",
      "Networks",
      "Signer",
    ],
  },
  {
    description:
      "A workspace's ad accounts: boost a published post within the monthly ceiling an owner allowed, allow or stop an account's spending, disconnect an account, and read accounts, ceilings and boosts.",
  },
) {}
