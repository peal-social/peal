import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { DropLogDay } from "./DropLogDay.rewrite.ts";
import { LogDayExpired } from "./ExpireLogDay.command.ts";
import { LogDay } from "./LogDay.aggregate.ts";

/**
 * Whenever a day's book expires, remove it: a rewrite with `delete: true`
 * takes its events, its state, the views' copies and, through the
 * projection's `rewrite` handler, the index's rows. The rewrite id names the
 * book, so a redelivered event rewrites once.
 */
export class LogDayRemoval extends Domain.Policy(
  "LogDayRemoval",
  { from: LogDay, on: [LogDayExpired] },
  { description: "Removes a day's audit log book once it has expired." },
) {}

export const LogDayRemovalLive = LogDayRemoval.toLayer(
  Effect.gen(function* () {
    const days = yield* LogDay;

    return Effect.fn(function* ({ source }) {
      yield* days
        .rewrite(source, DropLogDay.make(), { rewriteId: `drop:${source.id}` })
        .pipe(Effect.orDie);
    });
  }),
);
