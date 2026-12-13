import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { leftKeptFor } from "../Retention.ts";
import { Claim } from "./Claim.aggregate.ts";
import { ForgetSocialAccount } from "./ForgetSocialAccount.command.ts";
import { LeaveClaim } from "./LeaveClaim.command.ts";
import { SocialAccount } from "./SocialAccount.aggregate.ts";
import { SocialAccountUntracked } from "./UntrackSocialAccount.command.ts";

/**
 * Whenever a social account leaves its workspace, let go of its claim and arm the
 * day it is forgotten: a week later when a member disconnected it, so the
 * same platform social account connected again takes its metrics back; at once
 * for a data deletion, an erasure or a move, which take nothing back.
 */
export class Departure extends Domain.Policy(
  "Departure",
  { from: SocialAccount, on: [SocialAccountUntracked] },
  {
    description:
      "Lets go of a social account's claim when it leaves, and arms the day it is forgotten.",
  },
) {}

export const DepartureLive = Departure.toLayer(
  Effect.gen(function* () {
    const socialAccounts = yield* SocialAccount;
    const claims = yield* Claim;

    return Effect.fn(function* ({ source, event }) {
      const socialAccountId = source.id;
      const returnable = event.cause === "disconnected";
      yield* claims.send(LeaveClaim.make({ claim: event.claim, socialAccountId, returnable }));
      yield* socialAccounts.schedule(
        ForgetSocialAccount.make({ socialAccountId }),
        returnable
          ? { after: leftKeptFor, commandId: `forget:${socialAccountId}` }
          : { after: "0 millis", commandId: `forget:${socialAccountId}` },
      );
    });
  }),
);
