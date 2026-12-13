import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Account } from "./Account.aggregate.ts";
import { AccountIndex } from "./AccountIndex.ts";
import { AccountConnected } from "./AdmitAccount.command.ts";
import { AccountRequested } from "./ConnectAccount.command.ts";
import { AccountDisconnected } from "./DisconnectAccount.command.ts";
import { AccountMovedIn } from "./MoveAccount.command.ts";
import { AccountRefused } from "./RefuseAccount.command.ts";

/** Every workspace's accounts, one row each, in the index outside the model. */
export class AccountLedger extends Domain.Projection(
  "AccountLedger",
  {
    from: [Account],
    key: Account,
    on: [AccountRequested, AccountConnected, AccountMovedIn, AccountRefused, AccountDisconnected],
  },
  {
    description:
      "Every workspace's accounts and whether each holds its place, for counts across workspaces.",
  },
) {}

/**
 * Writes each account's latest standing: a replay writes the same rows in
 * the same order, since one account's events arrive in order. An account
 * refused or disconnected leaves the index.
 */
export const AccountLedgerLive = AccountLedger.toLayer(
  Effect.gen(function* () {
    const index = yield* AccountIndex;

    return {
      write: Effect.fn(function* (batch) {
        for (const { key, event } of batch) {
          const accountId = key.id;
          switch (event._tag) {
            case "AccountRequested":
              yield* index.put({
                accountId,
                workspaceId: event.workspaceId,
                platform: event.platform,
                held: "pending",
                platformAccountId: event.platformAccountId,
              });
              break;
            case "AccountConnected":
              yield* index.put({
                accountId,
                workspaceId: event.workspaceId,
                platform: event.platform,
                held: "connected",
              });
              break;
            case "AccountMovedIn":
              yield* index.put({
                accountId,
                workspaceId: event.workspaceId,
                platform: event.platform,
                held: "connected",
                platformAccountId: event.platformAccountId,
              });
              break;
            case "AccountRefused":
            case "AccountDisconnected":
              yield* index.remove(accountId);
              break;
          }
        }
      }),
      // `DropAccount` forgets an account a day after it left, by when its row is gone already.
      rewrite: Effect.fn(function* (batch) {
        for (const { key, after } of batch) if (after === undefined) yield* index.remove(key.id);
      }),
    };
  }),
  { batch: { size: 100, wait: "1 second" } },
);
