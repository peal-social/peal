import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { ExpireLogDay } from "./ExpireLogDay.command.ts";
import { LogDay } from "./LogDay.aggregate.ts";
import { logDayOf } from "./LogDay.id.ts";
import { EntryRecorded } from "./RecordEntry.command.ts";
import { expiryOf } from "./Retention.ts";

/**
 * Whenever a day's book gets its first audit log, arm its deadline: no
 * cron sweeps the logs. The command id names the book, so a redelivered event
 * arms nothing new.
 */
export class LogDayExpiry extends Domain.Policy(
  "LogDayExpiry",
  { from: LogDay, on: [EntryRecorded] },
  { description: "Schedules the end of a day's audit log book when it gets its first audit log." },
) {}

export const LogDayExpiryLive = LogDayExpiry.toLayer(
  Effect.gen(function* () {
    const days = yield* LogDay;

    return Effect.fn(function* ({ source, event }) {
      if (event.logsAfter !== 1) return;
      const { workspaceId, day } = logDayOf(source.id);
      yield* days.schedule(ExpireLogDay.make({ workspaceId, day }), {
        at: expiryOf(day),
        commandId: `expire:${source.id}`,
      });
    });
  }),
);
