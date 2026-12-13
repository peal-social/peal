import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { DropJournalDay } from "./DropJournalDay.rewrite.ts";
import { JournalDayExpired } from "./ExpireJournalDay.command.ts";
import { JournalDay } from "./JournalDay.aggregate.ts";

/**
 * Whenever a journal's day expires, remove it: a rewrite with
 * `delete: true` takes its events and its state and, through
 * `JournalPurge`'s `rewrite` handler, its connections. The rewrite id names
 * the day, so a redelivered event rewrites once.
 */
export class JournalDayRemoval extends Domain.Policy(
  "JournalDayRemoval",
  { from: JournalDay, on: [JournalDayExpired] },
  { description: "Removes a day of the connection journal once its year is over." },
) {}

export const JournalDayRemovalLive = JournalDayRemoval.toLayer(
  Effect.gen(function* () {
    const days = yield* JournalDay;

    return Effect.fn(function* ({ source }) {
      yield* days
        .rewrite(source, DropJournalDay.make(), { rewriteId: `drop:${source.id}` })
        .pipe(Effect.orDie);
    });
  }),
);
