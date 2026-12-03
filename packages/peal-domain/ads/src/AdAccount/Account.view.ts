import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readAds } from "../Permissions.ts";
import { AdAccount, AdAccountState } from "./AdAccount.aggregate.ts";
import { AdAccountNotFound } from "./AdAccountNotFound.rejection.ts";

/** An ad account as the workspace's members see it: its name, currency, time zone and status at its network. */
export class Account extends Domain.View(
  "Account",
  {
    from: [AdAccount],
    key: AdAccount,
    middleware: [Session],
    rejects: [MissingPermission, AdAccountNotFound],
    state: AdAccountState,
    initial: { _tag: "Absent" },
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
  {
    description:
      "An ad account connected to the workspace, as its network last described it. Needs ads:read.",
  },
) {}

/** A member of the account's workspace with ads:read; an account not connected is not found. */
export const AccountLive = Account.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state._tag !== "Connected") {
        return yield* AdAccountNotFound.make({ adAccountId: request.key.id });
      }
      yield* memberWith(readAds, state.workspaceId);
    }),
  ),
);
