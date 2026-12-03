import * as Domain from "@alchemy.run/domain";
import { CalendarDay } from "peal-domain-shared/CalendarDay";

/** The day's connections are a year old: they are removed next. */
export class JournalDayExpired extends Domain.Event("JournalDayExpired", {}) {}

/**
 * The deadline of a journal's day, a year after the day ends. Never
 * refused, so it can be scheduled; an expired day records nothing more.
 */
export class ExpireJournalDay extends Domain.Command(
  "ExpireJournalDay",
  { input: { day: CalendarDay }, events: [JournalDayExpired] },
  {
    description:
      "Marks a day of the connection journal as past its year, so its connections are removed.",
  },
) {}
