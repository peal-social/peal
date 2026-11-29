import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { ActivityDay } from "./ActivityDay.aggregate.ts";
import { DropActivityDay } from "./DropActivityDay.rewrite.ts";
import { ActivityDayExpired } from "./ExpireActivityDay.command.ts";

/**
 * Whenever a day's book expires, remove it: a rewrite with `delete: true`
 * takes its events, its state, the views' copies and, through the
 * projection's `rewrite` handler, the index's rows. The rewrite id names the
 * book, so a redelivered event rewrites once.
 */
export class ActivityRemoval extends Domain.Policy(
  "ActivityRemoval",
  { from: ActivityDay, on: [ActivityDayExpired] },
  { description: "Removes a day's activity book once it has expired." },
) {}

export const ActivityRemovalLive = ActivityRemoval.toLayer(
  Effect.gen(function* () {
    const days = yield* ActivityDay;
    return Effect.fn(function* ({ source }) {
      yield* days
        .rewrite(source, new DropActivityDay(), { rewriteId: `drop:${source.id}` })
        .pipe(Effect.orDie);
    });
  }),
);
