import * as Domain from "@alchemy.run/domain";
import { CalendarDay } from "peal-kernel/CalendarDay";
import { WorkspaceId } from "peal-kernel/Workspace.id";

/** The day's book is past its retention: it is removed next. */
export class ActivityDayExpired extends Domain.Event("ActivityDayExpired", {}) {}

/**
 * The deadline of a day's book, scheduled when it gets its first entry.
 * Never refused, so it can be scheduled; an expired book records nothing more.
 */
export class ExpireActivityDay extends Domain.Command(
  "ExpireActivityDay",
  {
    input: { workspaceId: WorkspaceId, day: CalendarDay },
    events: [ActivityDayExpired],
  },
  { description: "Marks a day's activity book as past its retention, so it is removed." },
) {}
