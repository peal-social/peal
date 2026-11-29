import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { ActivityDay } from "./ActivityDay.aggregate.ts";
import { activityDayOf } from "./ActivityDay.id.ts";
import { expiryOf } from "./ActivityRetention.ts";
import { ExpireActivityDay } from "./ExpireActivityDay.command.ts";
import { ActivityRecorded } from "./RecordActivity.command.ts";

/**
 * Whenever a day's book gets its first entry, arm its deadline: no cron
 * sweeps the log. The command id names the book, so a redelivered event
 * arms nothing new.
 */
export class ActivityExpiry extends Domain.Policy(
  "ActivityExpiry",
  { from: ActivityDay, on: [ActivityRecorded] },
  { description: "Schedules the end of a day's activity book when it gets its first entry." },
) {}

export const ActivityExpiryLive = ActivityExpiry.toLayer(
  Effect.gen(function* () {
    const days = yield* ActivityDay;
    return Effect.fn(function* ({ source, event }) {
      if (event.entriesAfter !== 1) return;
      const { workspaceId, day } = activityDayOf(source.id);
      yield* days.schedule(new ExpireActivityDay({ workspaceId, day }), {
        at: expiryOf(day),
        commandId: `expire:${source.id}`,
      });
    });
  }),
);
