import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { AccountLedger } from "../AdAccount/AccountLedger.projection.ts";
import { AdAccount } from "../AdAccount/AdAccount.aggregate.ts";
import { AdAccountConnected } from "../AdAccount/ConnectAdAccount.command.ts";
import { Insights } from "./Insights.ts";

/** How long `Syncing` waits for `AccountLedger` to write the account's row before scheduling. */
const ledgerWait = "5 seconds";

/**
 * Whenever a workspace connects an ad account, or connects it again, put it
 * on the server's sweep, due at once: its campaigns and numbers are read on
 * the next run. Waits for `AccountLedger` first so the sweep finds the
 * account's index row (failing for the inbox to retry if the ledger lags,
 * never scheduling ahead of it), and skips scheduling if the account was
 * disconnected meanwhile. Scheduling an account already due sooner moves
 * nothing, so the policy may run twice.
 */
export class Syncing extends Domain.Policy(
  "Syncing",
  { from: AdAccount, on: [AdAccountConnected] },
  {
    description: "Puts each ad account on the sweep that reads its campaigns once it is connected.",
  },
) {}

export const SyncingLive = Syncing.toLayer(
  Effect.gen(function* () {
    const adAccounts = yield* AdAccount;
    const insights = yield* Insights;
    const ledger = yield* AccountLedger.Progress;

    return Effect.fn(function* ({ source, event, envelope }) {
      if ((yield* adAccounts.get(source))._tag !== "Connected") return;
      // Ledger lagging behind: die so the policy inbox retries with backoff
      // rather than scheduling before AccountLedger writes the AccountIndex row.
      yield* ledger
        .caughtUp(
          { stream: envelope.stream, version: envelope.seq, events: [event] },
          { timeout: ledgerWait },
        )
        .pipe(Effect.orDie);
      if ((yield* adAccounts.get(source))._tag !== "Connected") return;
      yield* insights.schedule(event.workspaceId, source.id, DateTime.toDate(envelope.at));
    });
  }),
);
