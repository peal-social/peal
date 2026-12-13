import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { BanHold, HoldBan, LiftBan } from "./BanHold.aggregate.ts";
import { StaffEntryRecorded } from "./RecordStaffEntry.command.ts";
import { dayOfBook, StaffBook } from "./StaffBook.id.ts";
import { StaffDay } from "./StaffDay.aggregate.ts";

/** The ids of the people an entry acted on. */
const usersOf = (event: StaffEntryRecorded) =>
  event.targets.flatMap((target) => (target.type === "user" ? [target.id] : []));

/**
 * Whenever a ban until lifted is recorded, note its book on the person's
 * `BanHold`; whenever their ban is lifted, note it there.
 */
export class BanHolding extends Domain.Policy(
  "BanHolding",
  { from: StaffDay, on: [StaffEntryRecorded] },
  {
    description:
      "Notes each ban until lifted, and each lifting, on the person's hold of the staff's audit log.",
  },
) {}

export const BanHoldingLive = BanHolding.toLayer(
  Effect.gen(function* () {
    const holds = yield* BanHold;

    return Effect.fn(function* ({ source, event, envelope }) {
      if (event.result !== "success") return;
      const book = StaffBook.make(source.id);
      if (event.action === "accountsStaff.ban" && event.untilLifted === true) {
        for (const userId of usersOf(event)) {
          yield* holds.send(HoldBan.make({ userId, book, at: envelope.at, seq: envelope.seq }));
        }
      }
      if (event.action === "accountsStaff.unban") {
        for (const userId of usersOf(event)) {
          yield* holds.send(
            LiftBan.make({ userId, liftedOn: dayOfBook(book), at: envelope.at, seq: envelope.seq }),
          );
        }
      }
    });
  }),
);
