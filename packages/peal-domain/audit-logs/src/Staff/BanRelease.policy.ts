import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { liftedExpiryOf } from "../Retention.ts";
import { BanHold, BanLifted } from "./BanHold.aggregate.ts";
import { ExpireStaffDay } from "./ExpireStaffDay.command.ts";
import { ReleaseHeldBan } from "./ReleaseHeldBan.command.ts";
import { StaffDay } from "./StaffDay.aggregate.ts";

/**
 * Whenever a ban until lifted is lifted, release it from each book that
 * kept it, and arm each book's end five years from the lifting. The
 * book's own deadline, armed for its day, stays armed under its own name,
 * and so does an earlier lifting's: the book refuses to go before five
 * years from its latest lifting (`StaffDay`), whichever fires first.
 */
export class BanRelease extends Domain.Policy(
  "BanRelease",
  { from: BanHold, on: [BanLifted] },
  {
    description:
      "Releases a lifted ban from the books that kept it, and arms their end five years on.",
  },
) {}

export const BanReleaseLive = BanRelease.toLayer(
  Effect.gen(function* () {
    const days = yield* StaffDay;

    return Effect.fn(function* ({ source, event }) {
      for (const book of event.books) {
        yield* days.send(
          ReleaseHeldBan.make({
            book,
            userId: source.id,
            liftedOn: event.liftedOn,
            ...(event.liftedAt === undefined ? {} : { liftedAt: event.liftedAt }),
            ...(event.liftedSeq === undefined ? {} : { liftedSeq: event.liftedSeq }),
          }),
        );
        yield* days.schedule(ExpireStaffDay.make({ book }), {
          at: liftedExpiryOf(event.liftedOn),
          commandId: `expire:staff:${book}:lifted:${source.id}:${event.liftedOn}`,
        });
      }
    });
  }),
);
