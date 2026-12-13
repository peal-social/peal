import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { journalDayTermOf } from "../Retention.ts";
import { ExpireJournalDay } from "./ExpireJournalDay.command.ts";
import { JournalDay } from "./JournalDay.aggregate.ts";
import { JournalDayOpened } from "./OpenJournalDay.command.ts";

/**
 * Whenever a journal's day opens, arm its deadline: no cron sweeps the
 * journal. The command id names the day, so a redelivered event arms
 * nothing new.
 */
export class JournalDayExpiry extends Domain.Policy(
  "JournalDayExpiry",
  { from: JournalDay, on: [JournalDayOpened] },
  { description: "Schedules the end of a day of the connection journal when it opens." },
) {}

export const JournalDayExpiryLive = JournalDayExpiry.toLayer(
  Effect.gen(function* () {
    const days = yield* JournalDay;

    return Effect.fn(function* ({ source }) {
      const day = CalendarDay.make(source.id);
      yield* days.schedule(ExpireJournalDay.make({ day }), {
        at: journalDayTermOf(day),
        commandId: `expire:${day}`,
      });
    });
  }),
);
