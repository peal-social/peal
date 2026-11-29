import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Schema from "effect/Schema";

/** One workspace's book for one UTC day: `${workspaceId}.${YYYY-MM-DD}`. */
export const AuditLogDayId = Schema.String.pipe(Schema.brand("AuditLogDayId"));
export type AuditLogDayId = typeof AuditLogDayId.Type;

export const auditLogDayId = (workspaceId: WorkspaceId, day: CalendarDay): AuditLogDayId =>
  AuditLogDayId.make(`${workspaceId}.${day}`);

/** The workspace and the day a book is for. A day holds no `.`, so the last one splits them. */
export const auditLogDayOf = (id: string): { readonly workspaceId: WorkspaceId; readonly day: CalendarDay } => {
  const split = id.lastIndexOf(".");
  return { workspaceId: WorkspaceId.make(id.slice(0, split)), day: CalendarDay.make(id.slice(split + 1)) };
};
