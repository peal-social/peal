import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Snapshots } from "../Snapshots.ts";
import { Account } from "./Account.aggregate.ts";
import { AccountTracked } from "./TrackAccount.command.ts";
import { AccountUntracked } from "./UntrackAccount.command.ts";

/** Every tracked account, one row each, in the store the reports read. */
export class AccountLedger extends Domain.Projection(
  "AccountLedger",
  { from: [Account], key: Account, on: [AccountTracked, AccountUntracked] },
  { description: "Every tracked account, for the reports across a workspace's accounts." },
) {}

/**
 * Writes each account once, and marks it as left, after which the reports
 * leave it out and nothing more is saved for it. Its removal
 * (`DropAccount`) is the store's work already, done by the policy that
 * removed it (`AccountRemoval`, `Return`, `Erasure`), so the rewrite
 * handler has nothing left to delete.
 */
export const AccountLedgerLive = AccountLedger.toLayer(
  Effect.gen(function* () {
    const snapshots = yield* Snapshots;
    return {
      write: Effect.fn(function* (batch) {
        for (const { key, event } of batch) {
          if (event._tag === "AccountTracked") {
            yield* snapshots.putAccount({ accountId: key.id, workspaceId: event.workspaceId, platform: event.platform });
          } else {
            yield* snapshots.leaveAccount(key.id);
          }
        }
      }),
      rewrite: () => Effect.void,
    };
  }),
  { batch: { size: 100, wait: "1 second" } },
);
