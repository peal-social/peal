import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { AccountIndex } from "./AccountIndex.ts";
import { AdAccount } from "./AdAccount.aggregate.ts";
import { networkAccountOf } from "./AdAccount.id.ts";
import { AdAccountConnected } from "./ConnectAdAccount.command.ts";
import { AdAccountDisconnected } from "./DisconnectAdAccount.command.ts";
import { AccountFactsRecorded } from "./RecordAccountFacts.command.ts";

/** Every workspace's ad accounts, one row each, in the index outside the model. */
export class AccountLedger extends Domain.Projection(
  "AccountLedger",
  {
    from: [AdAccount],
    key: AdAccount,
    on: [AdAccountConnected, AccountFactsRecorded, AdAccountDisconnected],
  },
  {
    description:
      "Every workspace's ad accounts, for their list and for the network adapter's connection lookup.",
  },
) {}

/**
 * Writes each account as its latest event leaves it. Every write sets
 * fields to a value (never adds to one), so a replay writes the same row.
 */
export const AccountLedgerLive = AccountLedger.toLayer(
  Effect.gen(function* () {
    const index = yield* AccountIndex;

    return Effect.fn(function* (batch) {
      for (const { key, event } of batch) {
        switch (event._tag) {
          case "AdAccountConnected":
            yield* index.put({
              adAccountId: key.id,
              workspaceId: event.workspaceId,
              networkAccountId: networkAccountOf(key.id),
              connectionId: event.connectionId,
              name: event.name,
              currency: event.currency,
              timeZone: event.timeZone,
              status: event.status,
              connected: true,
            });
            break;
          case "AccountFactsRecorded":
            yield* index.update(key.id, { name: event.name, status: event.status });
            break;
          case "AdAccountDisconnected":
            yield* index.update(key.id, { connected: false });
            break;
        }
      }
    });
  }),
  { batch: { size: 100, wait: "1 second" } },
);
