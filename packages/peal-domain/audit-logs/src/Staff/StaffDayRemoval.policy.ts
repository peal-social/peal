import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { DropStaffDay } from "./DropStaffDay.rewrite.ts";
import { StaffDayExpired } from "./ExpireStaffDay.command.ts";
import { StaffDay } from "./StaffDay.aggregate.ts";

/**
 * Whenever a day's book of the staff's audit log expires, remove it, with
 * the index's rows (the projection's `rewrite` handler). The rewrite id
 * names the book, so a redelivered event rewrites once.
 */
export class StaffDayRemoval extends Domain.Policy(
  "StaffDayRemoval",
  { from: StaffDay, on: [StaffDayExpired] },
  { description: "Removes a day's book of the staff's audit log once it has expired." },
) {}

export const StaffDayRemovalLive = StaffDayRemoval.toLayer(
  Effect.gen(function* () {
    const days = yield* StaffDay;

    return Effect.fn(function* ({ source }) {
      yield* days
        .rewrite(source, DropStaffDay.make(), { rewriteId: `drop:staff:${source.id}` })
        .pipe(Effect.orDie);
    });
  }),
);
