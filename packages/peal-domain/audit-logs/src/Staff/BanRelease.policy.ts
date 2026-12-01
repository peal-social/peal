import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { instantOf } from "peal-domain-shared/CalendarDay";
import { banRetentionYears } from "../Retention.ts";
import { BanHold, BanLifted } from "./BanHold.aggregate.ts";
import { ExpireStaffDay } from "./ExpireStaffDay.command.ts";
import { ReleaseHeldBan } from "./ReleaseHeldBan.command.ts";
import { StaffDay } from "./StaffDay.aggregate.ts";

/**
 * Whenever a ban until lifted is lifted, release it from each book that
 * kept it, and arm each book's end five years from the lifting.
 */
export class BanRelease extends Domain.Policy(
  "BanRelease",
  { from: BanHold, on: [BanLifted] },
  { description: "Releases a lifted ban from the books that kept it, and arms their end five years on." },
) {}

export const BanReleaseLive = BanRelease.toLayer(
  Effect.gen(function* () {
    const days = yield* StaffDay;
    return Effect.fn(function* ({ source, event }) {
      for (const book of event.books) {
        yield* days.send(new ReleaseHeldBan({ book, userId: source.id }));
        yield* days.schedule(new ExpireStaffDay({ book }), {
          at: DateTime.add(instantOf(event.liftedOn), { years: banRetentionYears, days: 1 }),
          commandId: `expire:staff:${book}:lifted:${source.id}:${event.liftedOn}`,
        });
      }
    });
  }),
);

