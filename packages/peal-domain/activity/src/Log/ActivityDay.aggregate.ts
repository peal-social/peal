import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ActivityDayId, activityDayId } from "./ActivityDay.id.ts";
import { ActivityDayExpired, ExpireActivityDay } from "./ExpireActivityDay.command.ts";
import { ActivityRecorded, RecordActivity } from "./RecordActivity.command.ts";

/**
 * One workspace's activity on one UTC day: a book per period, so no instance
 * grows past a day, and a day past its retention goes whole.
 */
export class ActivityDay extends Domain.Aggregate(
  "ActivityDay",
  {
    id: ActivityDayId,
    state: Schema.Struct({ entries: Schema.Int, expired: Schema.Boolean }),
    initial: { entries: 0, expired: false },
    commands: [RecordActivity, ExpireActivityDay],
    keyOf: (command) => activityDayId(command.workspaceId, command.day),
    decide: {
      RecordActivity: (s, cmd) => [
        new ActivityRecorded({
          operation: cmd.operation,
          status: cmd.status,
          errorCode: cmd.errorCode,
          actor: cmd.actor,
          via: cmd.via,
          application: cmd.application,
          impersonated: cmd.impersonated,
          objectIds: cmd.objectIds,
          requestId: cmd.requestId,
          entriesAfter: s.entries + 1,
        }),
      ],
      ExpireActivityDay: (s) => (s.expired ? [] : [new ActivityDayExpired()]),
    },
    evolve: {
      ActivityRecorded: (s, e) => ({ ...s, entries: e.entriesAfter }),
      ActivityDayExpired: (s) => ({ ...s, expired: true }),
    },
    invariants: {
      NeverNegative: (s) => s.entries >= 0,
    },
  },
  { description: "One workspace's activity log for one UTC day." },
) {}
