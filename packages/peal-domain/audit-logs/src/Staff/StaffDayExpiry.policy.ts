import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { ExpireStaffDay } from "./ExpireStaffDay.command.ts";
import { StaffEntryRecorded } from "./RecordStaffEntry.command.ts";
import { StaffBook, staffExpiryOf } from "./StaffBook.id.ts";
import { StaffDay } from "./StaffDay.aggregate.ts";

/**
 * Whenever a book of the staff's audit log gets its first entry, arm its
 * deadline, a year after its day, or five years for a book of bans. The
 * command id names the book, so a redelivered event arms nothing new.
 */
export class StaffDayExpiry extends Domain.Policy(
  "StaffDayExpiry",
  { from: StaffDay, on: [StaffEntryRecorded] },
  {
    description:
      "Schedules the end of a day's book of the staff's audit log when it gets its first entry.",
  },
) {}

export const StaffDayExpiryLive = StaffDayExpiry.toLayer(
  Effect.gen(function* () {
    const days = yield* StaffDay;

    return Effect.fn(function* ({ source, event }) {
      if (event.entriesAfter !== 1) return;
      const book = StaffBook.make(source.id);
      yield* days.schedule(ExpireStaffDay.make({ book }), {
        at: staffExpiryOf(book),
        commandId: `expire:staff:${book}`,
      });
    });
  }),
);
