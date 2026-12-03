import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { StaffBook } from "./StaffBook.id.ts";

/** A ban until lifted was recorded in `book`: the book stays while the ban holds. */
export class BanHeld extends Domain.Event("BanHeld", { book: StaffBook }) {}

/** The person's ban was lifted on `liftedOn`: the books that kept it are kept five years from then. */
export class BanLifted extends Domain.Event("BanLifted", {
  books: Schema.Array(StaffBook),
  liftedOn: CalendarDay,
}) {}

/** Note that the staff's audit log keeps a ban until lifted of `userId` in `book`. Sent by `BanHolding`. */
export class HoldBan extends Domain.Command(
  "HoldBan",
  { input: { userId: Schema.NonEmptyString, book: StaffBook }, events: [BanHeld] },
  {
    description:
      "Notes the book of the staff's audit log that keeps a person's ban until lifted. Never refused.",
  },
) {}

/** Note that `userId`'s ban was lifted on `liftedOn`. Sent by `BanHolding`; records nothing while no ban until lifted is held. */
export class LiftBan extends Domain.Command(
  "LiftBan",
  { input: { userId: Schema.NonEmptyString, liftedOn: CalendarDay }, events: [BanLifted] },
  {
    description:
      "Notes that a person's ban was lifted, so the books that kept it may go in time. Never refused.",
  },
) {}

/**
 * One person's bans until lifted, as the staff's audit log keeps them: the
 * books that hold one, kept while it holds (main's rule: a person may sue
 * over a restriction for five years from the day it ended), then five
 * years from its lifting.
 */
export class BanHold extends Domain.Aggregate(
  "BanHold",
  {
    id: Schema.NonEmptyString,
    state: Schema.Struct({ books: Schema.Array(StaffBook) }),
    initial: { books: [] },
    commands: [HoldBan, LiftBan],
    keyOf: (command) => command.userId,
    decide: {
      HoldBan: (s, cmd) => (s.books.includes(cmd.book) ? [] : [BanHeld.make({ book: cmd.book })]),
      LiftBan: (s, cmd) =>
        s.books.length === 0 ? [] : [BanLifted.make({ books: s.books, liftedOn: cmd.liftedOn })],
    },
    evolve: {
      BanHeld: (s, e) => ({ books: [...s.books, e.book] }),
      BanLifted: () => ({ books: [] }),
    },
  },
  { description: "A person's bans until lifted in the staff's audit log, and where each is kept." },
) {}
