import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { PeriodOpened } from "./ClaimUsage.command.ts";
import { ClosePeriod } from "./ClosePeriod.command.ts";
import { ExpirePeriod } from "./ExpirePeriod.command.ts";
import { Period } from "./Period.aggregate.ts";
import { endOf, periodOf } from "./Period.id.ts";

/** How long a book is kept after its month ends, as usage was. */
export const retentionDays = 400;

/**
 * Whenever a book opens, arm its two deadlines: closing at the end of its
 * month, and removal when its retention ends. No cron scans for either.
 * Their command ids name the book, so a redelivered event arms nothing new.
 */
export class PeriodDeadlines extends Domain.Policy(
  "PeriodDeadlines",
  { from: Period, on: [PeriodOpened] },
  {
    description: "Schedules a book's close at the end of its month and its removal 400 days later.",
  },
) {}

export const PeriodDeadlinesLive = PeriodDeadlines.toLayer(
  Effect.gen(function* () {
    const periods = yield* Period;

    return Effect.fn(function* ({ source }) {
      const { customerId, month } = periodOf(source.id);
      yield* periods.schedule(ClosePeriod.make({ customerId, month }), {
        at: endOf(month),
        commandId: `close:${source.id}`,
      });
      yield* periods.schedule(ExpirePeriod.make({ customerId, month }), {
        at: DateTime.add(endOf(month), { days: retentionDays }),
        commandId: `expire:${source.id}`,
      });
    });
  }),
);
