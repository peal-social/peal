import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { AuditLogDayId, auditLogDayId } from "./AuditLogDay.id.ts";
import { AuditLogDayExpired, ExpireAuditLogDay } from "./ExpireAuditLogDay.command.ts";
import { AuditLogRecorded, RecordAuditLog } from "./RecordAuditLog.command.ts";

/**
 * One workspace's audit logs of one UTC day: a book per period, so no
 * instance grows past a day, and a day past its retention goes whole.
 */
export class AuditLogDay extends Domain.Aggregate(
  "AuditLogDay",
  {
    id: AuditLogDayId,
    state: Schema.Struct({ logs: Schema.Int, expired: Schema.Boolean }),
    initial: { logs: 0, expired: false },
    commands: [RecordAuditLog, ExpireAuditLogDay],
    keyOf: (command) => auditLogDayId(command.workspaceId, command.day),
    decide: {
      RecordAuditLog: (s, cmd) => [
        new AuditLogRecorded({
          operation: cmd.operation,
          outcome: cmd.outcome,
          surface: cmd.surface,
          actor: cmd.actor,
          objectIds: cmd.objectIds,
          requestId: cmd.requestId,
          logsAfter: s.logs + 1,
        }),
      ],
      ExpireAuditLogDay: (s) => (s.expired ? [] : [new AuditLogDayExpired()]),
    },
    evolve: {
      AuditLogRecorded: (s, e) => ({ ...s, logs: e.logsAfter }),
      AuditLogDayExpired: (s) => ({ ...s, expired: true }),
    },
    invariants: {
      NeverNegative: (s) => s.logs >= 0,
    },
  },
  { description: "One workspace's audit logs of one UTC day." },
) {}
