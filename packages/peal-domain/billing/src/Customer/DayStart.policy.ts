import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { nextDay, startOfDay } from "./CalendarDay.ts";
import { Customer } from "./Customer.aggregate.ts";
import { PeakRaised, StartDay } from "./StartDay.command.ts";

/**
 * Whenever a day's peak rises, arm the next day's start, at its midnight
 * (UTC): the social accounts still held count for it. No cron scans every
 * customer; a customer that holds none stops arming days. The command id
 * names the customer and the day, so a peak raised twice in a day, or an
 * event delivered again, arms one.
 */
export class DayStart extends Domain.Policy(
  "DayStart",
  { from: Customer, on: [PeakRaised] },
  { description: "Arms the next day's count of a customer's social accounts, at its midnight." },
) {}

export const DayStartLive = DayStart.toLayer(
  Effect.gen(function* () {
    const customers = yield* Customer;

    return Effect.fn(function* ({ source, event }) {
      const day = nextDay(event.day);
      yield* customers.schedule(StartDay.make({ customerId: source.id, day }), {
        at: startOfDay(day),
        commandId: `day:${source.id}:${day}`,
      });
    });
  }),
);
