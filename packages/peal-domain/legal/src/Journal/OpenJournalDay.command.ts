import * as Domain from "@alchemy.run/domain";
import { CalendarDay } from "peal-domain-shared/CalendarDay";

/** The journal holds connections of this day: its year starts counting. */
export class JournalDayOpened extends Domain.Event("JournalDayOpened", {}) {}

/**
 * Mark that the journal holds connections of a UTC day, so the day's
 * deadline is armed. The server's middleware sends it with the command id
 * `open:<day>` the first time it journals a connection of the day; sending
 * it again records nothing. Never refused.
 */
export class OpenJournalDay extends Domain.Command(
  "OpenJournalDay",
  { input: { day: CalendarDay }, events: [JournalDayOpened] },
  {
    description:
      "Marks that the connection journal holds connections of a UTC day, so they go after a year.",
  },
) {}
