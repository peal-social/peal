import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { StaffBook } from "./StaffBook.id.ts";

/**
 * A ban until lifted that the book kept was lifted on `liftedOn`: the book
 * no longer waits for it, and is kept five years from then. (Released
 * before `liftedOn` was recorded, an event has none.)
 */
export class HeldBanReleased extends Domain.Event("HeldBanReleased", {
  userId: Schema.NonEmptyString,
  liftedOn: Schema.optionalKey(CalendarDay),
}) {}

/** Release a ban lifted on `liftedOn` from a book that kept it. Sent by `BanRelease`; records nothing for a ban the book does not hold, or when a newer ban until lifted holds the same user. */
export class ReleaseHeldBan extends Domain.Command(
  "ReleaseHeldBan",
  {
    input: {
      book: StaffBook,
      userId: Schema.NonEmptyString,
      liftedOn: CalendarDay,
      liftedAt: Schema.optionalKey(Schema.DateTimeUtc),
      liftedSeq: Schema.optionalKey(Schema.Int),
    },
    events: [HeldBanReleased],
  },
  {
    description:
      "Releases a lifted ban from a book of the staff's audit log that kept it. Never refused.",
  },
) {}
