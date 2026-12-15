import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { ConnectLink } from "./ConnectLink.aggregate.ts";
import { SocialAccount } from "./SocialAccount.aggregate.ts";
import { TokenExpiryAlerting, TokenExpiryAlertingLive } from "./TokenExpiryAlerting.policy.ts";
import { WorkspaceChannels, WorkspaceChannelsLive } from "./WorkspaceChannels.view.ts";

/** Connected channels across 8 social platforms, zero-password client connect links, and token health alerts. */
export class Accounts extends Domain.Model("Accounts", {
  aggregates: [SocialAccount, ConnectLink],
  policies: [TokenExpiryAlerting],
  views: [WorkspaceChannels],
}) {}

export const AccountsHandlers = Layer.mergeAll(WorkspaceChannelsLive, TokenExpiryAlertingLive);
