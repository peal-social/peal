import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { AuditLogDay } from "./AuditLogDay.aggregate.ts";
import { auditLogDayOf } from "./AuditLogDay.id.ts";
import { expiryOf } from "./AuditLogRetention.ts";
import { ExpireAuditLogDay } from "./ExpireAuditLogDay.command.ts";
import { AuditLogRecorded } from "./RecordAuditLog.command.ts";

/**
 * Whenever a day's book gets its first audit log, arm its deadline: no
 * cron sweeps the logs. The command id names the book, so a redelivered event
 * arms nothing new.
 */
export class AuditLogExpiry extends Domain.Policy(
  "AuditLogExpiry",
  { from: AuditLogDay, on: [AuditLogRecorded] },
  { description: "Schedules the end of a day's audit log book when it gets its first audit log." },
) {}

export const AuditLogExpiryLive = AuditLogExpiry.toLayer(
  Effect.gen(function* () {
    const days = yield* AuditLogDay;
    return Effect.fn(function* ({ source, event }) {
      if (event.logsAfter !== 1) return;
      const { workspaceId, day } = auditLogDayOf(source.id);
      yield* days.schedule(new ExpireAuditLogDay({ workspaceId, day }), {
        at: expiryOf(day),
        commandId: `expire:${source.id}`,
      });
    });
  }),
);
