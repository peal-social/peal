import * as Domain from "@alchemy.run/domain";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** The day's book is past its retention: it is removed next. */
export class AuditLogDayExpired extends Domain.Event("AuditLogDayExpired", {}) {}

/**
 * The deadline of a day's book, scheduled when it gets its first audit log.
 * Never refused, so it can be scheduled; an expired book records nothing more.
 */
export class ExpireAuditLogDay extends Domain.Command(
  "ExpireAuditLogDay",
  {
    input: { workspaceId: WorkspaceId, day: CalendarDay },
    events: [AuditLogDayExpired],
  },
  { description: "Marks a day's audit log book as past its retention, so it is removed." },
) {}
