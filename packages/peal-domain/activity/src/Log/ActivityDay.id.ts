import { CalendarDay } from "peal-kernel/CalendarDay";
import { WorkspaceId } from "peal-kernel/Workspace.id";
import * as Schema from "effect/Schema";

/** One workspace's book for one UTC day: `${workspaceId}.${YYYY-MM-DD}`. */
export const ActivityDayId = Schema.String.pipe(Schema.brand("ActivityDayId"));
export type ActivityDayId = typeof ActivityDayId.Type;

export const activityDayId = (workspaceId: WorkspaceId, day: CalendarDay): ActivityDayId =>
  ActivityDayId.make(`${workspaceId}.${day}`);

/** The workspace and the day a book is for. A day holds no `.`, so the last one splits them. */
export const activityDayOf = (id: string): { readonly workspaceId: WorkspaceId; readonly day: CalendarDay } => {
  const split = id.lastIndexOf(".");
  return { workspaceId: WorkspaceId.make(id.slice(0, split)), day: CalendarDay.make(id.slice(split + 1)) };
};
