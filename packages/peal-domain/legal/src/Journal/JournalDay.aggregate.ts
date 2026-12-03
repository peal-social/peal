import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { ExpireJournalDay, JournalDayExpired } from "./ExpireJournalDay.command.ts";
import { JournalDayOpened, OpenJournalDay } from "./OpenJournalDay.command.ts";

/**
 * One UTC day of the connection journal, the period its retention is kept
 * by: the connections themselves are lines in the `Journal`, never events,
 * and this book holds only that the day was opened and when it ends.
 */
export class JournalDay extends Domain.Aggregate(
  "JournalDay",
  {
    id: CalendarDay,
    state: Schema.Struct({ opened: Schema.Boolean, expired: Schema.Boolean }),
    initial: { opened: false, expired: false },
    commands: [OpenJournalDay, ExpireJournalDay],
    keyOf: (command) => command.day,
    decide: {
      OpenJournalDay: (s) => (s.opened ? [] : [JournalDayOpened.make()]),
      ExpireJournalDay: (s) => (s.opened && !s.expired ? [JournalDayExpired.make()] : []),
    },
    evolve: {
      JournalDayOpened: (s) => ({ ...s, opened: true }),
      JournalDayExpired: (s) => ({ ...s, expired: true }),
    },
  },
  { description: "One UTC day of the connection journal: when its connections stop being kept." },
) {}
