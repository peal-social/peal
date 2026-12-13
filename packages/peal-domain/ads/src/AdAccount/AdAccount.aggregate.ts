import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { CurrentModes } from "../CurrentModes.context.ts";
import { reads } from "../Mode.ts";
import { Currency } from "../Money.ts";
import { networkOf } from "../Network.ts";
import { TimeZone } from "../TimeZone.ts";
import { AccountStatus } from "./AccountStatus.ts";
import { AdAccountId, networkAccountOf, workspaceOf } from "./AdAccount.id.ts";
import {
  AdAccountConnected,
  AccountName,
  AdsUnavailable,
  ConnectAdAccount,
} from "./ConnectAdAccount.command.ts";
import { ConnectionId } from "./Connection.id.ts";
import { AdAccountDisconnected } from "./DisconnectAdAccount.command.ts";
import { AccountFactsRecorded, RecordAccountFacts } from "./RecordAccountFacts.command.ts";

/**
 * An ad account as one workspace connected it: never connected, connected
 * (with what its network last said of it), or disconnected.
 */
export const AdAccountState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Connected", {
    workspaceId: WorkspaceId,
    connectionId: ConnectionId,
    connectedBy: UserId,
    name: AccountName,
    currency: Currency,
    timeZone: TimeZone,
    status: AccountStatus,
  }),
  Schema.TaggedStruct("Disconnected", { workspaceId: WorkspaceId }),
]);
export type AdAccountState = typeof AdAccountState.Type;
export type Connected = Extract<AdAccountState, { readonly _tag: "Connected" }>;

/**
 * One network's ad account connected to one workspace. It holds what the
 * workspace knows of the account; what may be spent on it is the
 * network account's `Ceiling`, and what was read of it is in the insights
 * store.
 */
export class AdAccount extends Domain.Aggregate(
  "AdAccount",
  {
    id: AdAccountId,
    state: AdAccountState,
    initial: { _tag: "Absent" },
    commands: [ConnectAdAccount, RecordAccountFacts],
    events: [AdAccountDisconnected],
    keyOf: (cmd) => cmd.adAccountId,
    decide: {
      ConnectAdAccount: Effect.fn(function* (s, cmd) {
        const network = networkOf(networkAccountOf(cmd.adAccountId));
        const modes = yield* CurrentModes;
        if (!reads(modes, network)) return yield* AdsUnavailable.make({ network });

        if (s._tag === "Connected" && s.connectionId === cmd.connectionId) return [];
        return [
          AdAccountConnected.make({
            workspaceId: workspaceOf(cmd.adAccountId),
            connectionId: cmd.connectionId,
            connectedBy: cmd.connectedBy,
            name: cmd.name,
            currency: cmd.currency,
            timeZone: cmd.timeZone,
            status: cmd.status,
          }),
        ];
      }),
      RecordAccountFacts: (s, cmd) =>
        s._tag === "Connected" && (s.name !== cmd.name || s.status !== cmd.status)
          ? [AccountFactsRecorded.make({ name: cmd.name, status: cmd.status })]
          : [],
    },
    evolve: {
      AdAccountConnected: (_, e) => ({
        _tag: "Connected" as const,
        workspaceId: e.workspaceId,
        connectionId: e.connectionId,
        connectedBy: e.connectedBy,
        name: e.name,
        currency: e.currency,
        timeZone: e.timeZone,
        status: e.status,
      }),
      AccountFactsRecorded: (s, e) =>
        s._tag === "Connected" ? { ...s, name: e.name, status: e.status } : s,
      AdAccountDisconnected: (_, e) => ({
        _tag: "Disconnected" as const,
        workspaceId: e.workspaceId,
      }),
    },
  },
  { description: "An ad account connected to one workspace, as its network last described it." },
) {}
