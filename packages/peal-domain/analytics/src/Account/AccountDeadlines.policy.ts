import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Account } from "./Account.aggregate.ts";
import { AccountRefreshed } from "./RecordAccountRefresh.command.ts";
import { RefreshAccount } from "./RefreshAccount.command.ts";
import { AccountTracked } from "./TrackAccount.command.ts";

/**
 * Arms each tracked account's next refresh, under one id per account
 * (`refresh:<accountId>`) that every turn replaces: no cron scans the
 * accounts.
 */
export class AccountDeadlines extends Domain.Policy(
  "AccountDeadlines",
  { from: Account, on: [AccountTracked, AccountRefreshed] },
  { description: "Arms each tracked account's next refresh." },
) {}

export const AccountDeadlinesLive = AccountDeadlines.toLayer(
  Effect.gen(function* () {
    const accounts = yield* Account;
    return Effect.fn(function* ({ source, event }) {
      yield* accounts.schedule(new RefreshAccount({ accountId: source.id, due: event.next }), {
        at: event.next,
        commandId: `refresh:${source.id}`,
      });
    });
  }),
);
