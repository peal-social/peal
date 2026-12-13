import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { endOfDay } from "../Retention.ts";
import { Journal } from "./Journal.ts";
import { JournalDay } from "./JournalDay.aggregate.ts";
import { JournalDayOpened } from "./OpenJournalDay.command.ts";

/**
 * The journal's retention, as the journal's days reach it. The middleware
 * writes the connections, so a day opening writes nothing here.
 */
export class JournalPurge extends Domain.Projection(
  "JournalPurge",
  { from: [JournalDay], key: JournalDay, on: [JournalDayOpened] },
  { description: "Deletes the connection journal's lines of each day once its year is over." },
) {}

/**
 * When a day is removed (`DropJournalDay` reaches this projection), deletes
 * every connection made before the day ended: that day's, and any earlier
 * one whose day was never opened. Deleting again is harmless.
 */
export const JournalPurgeLive = JournalPurge.toLayer(
  Effect.gen(function* () {
    const journal = yield* Journal;

    return {
      write: () => Effect.void,
      rewrite: Effect.fn(function* (batch) {
        for (const { key, after } of batch) {
          if (after === undefined) yield* journal.removeBefore(endOfDay(CalendarDay.make(key.id)));
        }
      }),
    };
  }),
);
