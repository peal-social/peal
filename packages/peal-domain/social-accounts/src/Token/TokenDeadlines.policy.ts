import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Account } from "../Account/Account.aggregate.ts";
import { AccountMovedIn } from "../Account/MoveAccount.command.ts";
import { ExpireToken } from "./ExpireToken.command.ts";
import { TokenRenewed } from "./RecordRenewal.command.ts";
import { RenewToken } from "./RenewToken.command.ts";
import { TokenIssued } from "./TokenIssued.event.ts";
import { warningAt } from "./TokenLifetime.ts";
import { WarnExpiry } from "./WarnExpiry.command.ts";

/**
 * Whenever an account gets a new token set, or arrives from another
 * workspace with its set, arm its deadlines: no cron
 * sweeps the accounts. A renewable set is renewed at its `renewAt`; one
 * that cannot be renewed warns the workspace ahead of its expiry, then
 * marks the account to reconnect at it; a lasting one needs nothing.
 *
 * Each deadline has one id per account (`renew:`, `warn:`, `expire:`), so
 * a newer set replaces the older set's, and a redelivered event arms the
 * same ones again. Each names its set: one left over from an older set
 * (a set that lasts where the old one expired) fires and records nothing.
 */
export class TokenDeadlines extends Domain.Policy(
  "TokenDeadlines",
  { from: Account, on: [TokenIssued, TokenRenewed, AccountMovedIn] },
  { description: "Arms the renewal, warning and expiry deadlines of each new token set." },
) {}

export const TokenDeadlinesLive = TokenDeadlines.toLayer(
  Effect.gen(function* () {
    const accounts = yield* Account;

    return Effect.fn(function* ({ source, event }) {
      const accountId = source.id;
      const { generation, lifetime } = event;
      switch (lifetime._tag) {
        case "Lasting":
          return;
        case "Renewable":
          yield* accounts.schedule(RenewToken.make({ accountId, generation }), {
            at: lifetime.renewAt,
            commandId: `renew:${accountId}`,
          });
          return;
        case "Expiring":
          yield* accounts.schedule(WarnExpiry.make({ accountId, generation }), {
            at: warningAt(lifetime.issuedAt, lifetime.expiresAt),
            commandId: `warn:${accountId}`,
          });
          yield* accounts.schedule(ExpireToken.make({ accountId, generation }), {
            at: lifetime.expiresAt,
            commandId: `expire:${accountId}`,
          });
          return;
      }
    });
  }),
);
