import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { LogDayExpired, ExpireLogDay } from "./ExpireLogDay.command.ts";
import { LogDayId, logDayId } from "./LogDay.id.ts";
import { EntryRecorded, RecordEntry } from "./RecordEntry.command.ts";

/**
 * One workspace's audit logs of one UTC day: a book per period, so no
 * instance grows past a day, and a day past its retention goes whole.
 */
export class LogDay extends Domain.Aggregate(
  "LogDay",
  {
    id: LogDayId,
    state: Schema.Struct({ logs: Schema.Int, expired: Schema.Boolean }),
    initial: { logs: 0, expired: false },
    commands: [RecordEntry, ExpireLogDay],
    keyOf: (command) => logDayId(command.workspaceId, command.day),
    decide: {
      RecordEntry: (s, cmd) => [
        EntryRecorded.make({
          action: cmd.action,
          result: cmd.result,
          reason: cmd.reason,
          surface: cmd.surface,
          actor: cmd.actor,
          targets: cmd.targets,
          requestId: cmd.requestId,
          logsAfter: s.logs + 1,
        }),
      ],
      ExpireLogDay: (s) => (s.expired ? [] : [LogDayExpired.make()]),
    },
    evolve: {
      EntryRecorded: (s, e) => ({ ...s, logs: e.logsAfter }),
      LogDayExpired: (s) => ({ ...s, expired: true }),
    },
    invariants: {
      NeverNegative: (s) => s.logs >= 0,
    },
  },
  { description: "One workspace's audit logs of one UTC day." },
) {}
