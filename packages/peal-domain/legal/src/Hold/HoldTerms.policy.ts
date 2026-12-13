import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { UserId } from "peal-domain-shared/User.id";
import { accountTermOf, identityTermOf } from "../Retention.ts";
import { ExpireHold } from "./ExpireHold.command.ts";
import { Hold } from "./Hold.aggregate.ts";
import { HoldPlaced } from "./PlaceHold.command.ts";
import { TrimHold } from "./TrimHold.command.ts";

/**
 * Whenever a hold is placed, arm both its terms from when the account
 * closed: the first year, then the fifth. No cron sweeps the holds. The
 * command ids name the hold, so a redelivered event arms nothing new, and a
 * hold placed again after a restore, with terms already past, ends at once.
 */
export class HoldTerms extends Domain.Policy(
  "HoldTerms",
  { from: Hold, on: [HoldPlaced] },
  { description: "Schedules the two ends of a closed account's hold: 1 year, then 5." },
) {}

export const HoldTermsLive = HoldTerms.toLayer(
  Effect.gen(function* () {
    const holds = yield* Hold;

    return Effect.fn(function* ({ source, event }) {
      const userId = UserId.make(source.id);
      yield* holds.schedule(TrimHold.make({ userId }), {
        at: accountTermOf(event.closedAt),
        commandId: `trim:${userId}`,
      });
      yield* holds.schedule(ExpireHold.make({ userId }), {
        at: identityTermOf(event.closedAt),
        commandId: `expire:${userId}`,
      });
    });
  }),
);
