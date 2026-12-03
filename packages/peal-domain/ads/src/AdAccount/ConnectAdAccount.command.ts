import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Currency } from "../Money.ts";
import { Network } from "../Network.ts";
import { Operator } from "../Operator.middleware.ts";
import { TimeZone } from "../TimeZone.ts";
import { AccountStatus } from "./AccountStatus.ts";
import { AdAccountId } from "./AdAccount.id.ts";
import { ConnectionId } from "./Connection.id.ts";

/** The server reads nothing of this network: its operator left it off. */
export class AdsUnavailable extends Domain.Rejection(
  "AdsUnavailable",
  { network: Network },
  { httpApiStatus: 409, description: "This server does not offer this ad network." },
) {}

/** An ad account's name, as its network gives it. */
export const AccountName = Schema.String.check(Schema.isMaxLength(512));

/**
 * The ad account is connected to the workspace, as the network listed it to
 * the person who picked it: its name, currency, time zone and status. Sent
 * again by a reconnection, with the connection it is now reached through.
 */
export class AdAccountConnected extends Domain.Event("AdAccountConnected", {
  workspaceId: WorkspaceId,
  connectionId: ConnectionId,
  connectedBy: UserId,
  name: AccountName,
  currency: Currency,
  timeZone: TimeZone,
  status: AccountStatus,
}) {}

/**
 * Connect an ad account the network listed to the person's own connection
 * just now, never from what a client sent. The server sends it, in process,
 * once a member with `ads:manage`, in their own session, picked the account
 * from their sign-in's listing: so it is on the internal Api only.
 * Connecting it again, through the same connection, records nothing.
 */
export class ConnectAdAccount extends Domain.Command(
  "ConnectAdAccount",
  {
    middleware: [Operator],
    input: {
      adAccountId: AdAccountId,
      connectionId: ConnectionId,
      connectedBy: UserId,
      name: AccountName,
      currency: Currency,
      timeZone: TimeZone,
      status: AccountStatus,
    },
    events: [AdAccountConnected],
    rejects: [AdsUnavailable],
  },
  {
    description:
      "Connects an ad account a member picked from their connection's listing, as the network described it.",
  },
) {}
