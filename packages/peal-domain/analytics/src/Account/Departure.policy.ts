import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { leftKeptFor } from "../Retention.ts";
import { Account } from "./Account.aggregate.ts";
import { Claim } from "./Claim.aggregate.ts";
import { ForgetAccount } from "./ForgetAccount.command.ts";
import { LeaveClaim } from "./LeaveClaim.command.ts";
import { AccountUntracked } from "./UntrackAccount.command.ts";

/**
 * Whenever an account leaves its workspace, let go of its claim and arm the
 * day it is forgotten: a week later when a member disconnected it, so the
 * same platform account connected again takes its metrics back; at once
 * for a data deletion, an erasure or a move, which take nothing back.
 */
export class Departure extends Domain.Policy(
  "Departure",
  { from: Account, on: [AccountUntracked] },
  { description: "Lets go of an account's claim when it leaves, and arms the day it is forgotten." },
) {}

export const DepartureLive = Departure.toLayer(
  Effect.gen(function* () {
    const accounts = yield* Account;
    const claims = yield* Claim;
    return Effect.fn(function* ({ source, event }) {
      const accountId = source.id;
      const returnable = event.cause === "disconnected";
      yield* claims.send(new LeaveClaim({ claim: event.claim, accountId, returnable }));
      yield* accounts.schedule(
        new ForgetAccount({ accountId }),
        returnable
          ? { after: leftKeptFor, commandId: `forget:${accountId}` }
          : { after: "0 millis", commandId: `forget:${accountId}` },
      );
    });
  }),
);
