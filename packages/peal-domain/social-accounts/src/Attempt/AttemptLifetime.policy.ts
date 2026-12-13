import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Attempt } from "./Attempt.aggregate.ts";
import { AttemptCompleted } from "./CompleteAttempt.command.ts";
import { DropAttempt } from "./DropAttempt.rewrite.ts";
import { AttemptExpired, ExpireAttempt } from "./ExpireAttempt.command.ts";
import { AttemptStarted } from "./StartAttempt.command.ts";

/**
 * Whenever a sign-in starts, arm its expiry; whenever it ends, finished or
 * run out, remove it. No cron sweeps the sign-ins. Ids name the sign-in,
 * so a redelivered event arms and removes once.
 */
export class AttemptLifetime extends Domain.Policy(
  "AttemptLifetime",
  { from: Attempt, on: [AttemptStarted, AttemptCompleted, AttemptExpired] },
  {
    description:
      "Expires a sign-in its member did not finish in time, and removes every sign-in once it ended.",
  },
) {}

export const AttemptLifetimeLive = AttemptLifetime.toLayer(
  Effect.gen(function* () {
    const attempts = yield* Attempt;

    return Effect.fn(function* ({ source, event }) {
      if (event._tag === "AttemptStarted") {
        yield* attempts.schedule(ExpireAttempt.make({ attemptId: source.id }), {
          at: event.expiresAt,
          commandId: `expire:${source.id}`,
        });
        return;
      }
      yield* attempts
        .rewrite(source, DropAttempt.make(), { rewriteId: `drop:${source.id}` })
        .pipe(Effect.orDie);
    });
  }),
);
