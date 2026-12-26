import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { AccountWebhooks, AccountWebhooksLive } from "./AccountWebhooks.policy.ts";
import { ConnectLink } from "./ConnectLink.aggregate.ts";
import { ScrubDisconnectedSocialAccount, SocialAccount } from "./SocialAccount.aggregate.ts";
import { TokenExpiryAlerting, TokenExpiryAlertingLive } from "./TokenExpiryAlerting.policy.ts";
import { WorkspaceConnections, WorkspaceConnectionsLive } from "./WorkspaceConnections.view.ts";

/** Connections across 8 social platforms, zero-password client connect links, and token health alerts. */
export class Accounts extends Domain.Model("Accounts", {
  aggregates: [SocialAccount, ConnectLink],
  policies: [TokenExpiryAlerting, AccountWebhooks],
  rewrites: [ScrubDisconnectedSocialAccount],
  views: [WorkspaceConnections],
}) {}

export const AccountsHandlers = Layer.mergeAll(
  WorkspaceConnectionsLive,
  TokenExpiryAlertingLive,
  AccountWebhooksLive,
);
