import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { BanMark, isCoveredByLift, isLaterBan, isLaterLift, LiftMark } from "./BanMark.ts";
import { StaffBook } from "./StaffBook.id.ts";

/** A ban until lifted was recorded in `book`: the book stays while the ban holds. */
export class BanHeld extends Domain.Event("BanHeld", {
  book: StaffBook,
  at: Schema.optionalKey(Schema.DateTimeUtc),
  seq: Schema.optionalKey(Schema.Int),
}) {}

/** The person's ban was lifted on `liftedOn`: the books that kept it are kept five years from then. */
export class BanLifted extends Domain.Event("BanLifted", {
  books: Schema.Array(StaffBook),
  liftedOn: CalendarDay,
  liftedAt: Schema.optionalKey(Schema.DateTimeUtc),
  liftedSeq: Schema.optionalKey(Schema.Int),
}) {}

/** Note that the staff's audit log keeps a ban until lifted of `userId` in `book`. Sent by `BanHolding`. */
export class HoldBan extends Domain.Command(
  "HoldBan",
  {
    input: {
      userId: Schema.NonEmptyString,
      book: StaffBook,
      at: Schema.optionalKey(Schema.DateTimeUtc),
      seq: Schema.optionalKey(Schema.Int),
    },
    events: [BanHeld, BanLifted],
  },
  {
    description:
      "Notes the book of the staff's audit log that keeps a person's ban until lifted. Never refused.",
  },
) {}

/** Note that `userId`'s ban was lifted on `liftedOn`. Sent by `BanHolding`. */
export class LiftBan extends Domain.Command(
  "LiftBan",
  {
    input: {
      userId: Schema.NonEmptyString,
      liftedOn: CalendarDay,
      at: Schema.optionalKey(Schema.DateTimeUtc),
      seq: Schema.optionalKey(Schema.Int),
    },
    events: [BanLifted],
  },
  {
    description:
      "Notes that a person's ban was lifted, so the books that kept it may go in time. Never refused.",
  },
) {}

const markOf = (input: {
  readonly at?: BanMark["at"];
  readonly seq?: BanMark["seq"];
}): BanMark => ({
  ...(input.at === undefined ? {} : { at: input.at }),
  ...(input.seq === undefined ? {} : { seq: input.seq }),
});

const liftOf = (input: {
  readonly liftedOn: CalendarDay;
  readonly at?: LiftMark["at"];
  readonly seq?: LiftMark["seq"];
}): LiftMark => ({
  liftedOn: input.liftedOn,
  ...(input.at === undefined ? {} : { at: input.at }),
  ...(input.seq === undefined ? {} : { seq: input.seq }),
});

/**
 * One person's bans until lifted, as the staff's audit log keeps them: the
 * books that hold one, kept while it holds (main's rule: a person may sue
 * over a restriction for five years from the day it ended), then five
 * years from its lifting.
 *
 * Each held book records when its ban was committed (`heldAt`), and the latest
 * lifting is remembered (`lastLift`), so a lifting from a later day's
 * `StaffDay` partition arriving ahead of an earlier day's `HoldBan` still
 * releases that book immediately, and a late lifting from an earlier day never
 * releases a newer active ban.
 */
export class BanHold extends Domain.Aggregate(
  "BanHold",
  {
    id: Schema.NonEmptyString,
    state: Schema.Struct({
      books: Schema.Array(StaffBook),
      heldAt: Schema.optionalKey(Schema.Record(Schema.String, BanMark)),
      lastLift: Schema.optionalKey(LiftMark),
    }),
    initial: { books: [] },
    commands: [HoldBan, LiftBan],
    keyOf: (command) => command.userId,
    decide: {
      HoldBan: (s, cmd) => {
        const ban = markOf(cmd);
        if (s.lastLift !== undefined && isCoveredByLift(cmd.book, ban, s.lastLift)) {
          return [
            BanLifted.make({
              books: [cmd.book],
              liftedOn: s.lastLift.liftedOn,
              ...(s.lastLift.at === undefined ? {} : { liftedAt: s.lastLift.at }),
              ...(s.lastLift.seq === undefined ? {} : { liftedSeq: s.lastLift.seq }),
            }),
          ];
        }
        if (s.books.includes(cmd.book)) {
          const existing = s.heldAt?.[cmd.book];
          const hasMark = cmd.at !== undefined || cmd.seq !== undefined;
          if (existing !== undefined ? !isLaterBan(ban, existing) : !hasMark) {
            return [];
          }
        }
        return [
          BanHeld.make({
            book: cmd.book,
            ...(cmd.at === undefined ? {} : { at: cmd.at }),
            ...(cmd.seq === undefined ? {} : { seq: cmd.seq }),
          }),
        ];
      },
      LiftBan: (s, cmd) => {
        const lift = liftOf(cmd);
        const covered = s.books.filter((book) => isCoveredByLift(book, s.heldAt?.[book], lift));
        const advancesLift = s.lastLift === undefined || isLaterLift(lift, s.lastLift);
        if (covered.length === 0 && !advancesLift) return [];
        return [
          BanLifted.make({
            books: covered,
            liftedOn: cmd.liftedOn,
            ...(cmd.at === undefined ? {} : { liftedAt: cmd.at }),
            ...(cmd.seq === undefined ? {} : { liftedSeq: cmd.seq }),
          }),
        ];
      },
    },
    evolve: {
      BanHeld: (s, e) => {
        const books = s.books.includes(e.book) ? s.books : [...s.books, e.book];
        const heldAt =
          e.at === undefined && e.seq === undefined
            ? s.heldAt
            : { ...s.heldAt, [e.book]: markOf(e) };
        return {
          books,
          ...(heldAt === undefined ? {} : { heldAt }),
          ...(s.lastLift === undefined ? {} : { lastLift: s.lastLift }),
        };
      },
      BanLifted: (s, e) => {
        const released = new Set<string>(e.books);
        const books = s.books.filter((book) => !released.has(book));
        let heldAt: Record<string, BanMark> | undefined;
        if (s.heldAt !== undefined) {
          const remaining = Object.fromEntries(
            Object.entries(s.heldAt).filter(([book]) => !released.has(book)),
          );
          if (Object.keys(remaining).length > 0) heldAt = remaining;
        }
        const lift = liftOf({
          liftedOn: e.liftedOn,
          ...(e.liftedAt === undefined ? {} : { at: e.liftedAt }),
          ...(e.liftedSeq === undefined ? {} : { seq: e.liftedSeq }),
        });
        const lastLift =
          s.lastLift === undefined || isLaterLift(lift, s.lastLift) ? lift : s.lastLift;
        return {
          books,
          ...(heldAt === undefined ? {} : { heldAt }),
          lastLift,
        };
      },
    },
  },
  { description: "A person's bans until lifted in the staff's audit log, and where each is kept." },
) {}
