import * as Schema from "effect/Schema";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** One workspace's book for one UTC day: `${workspaceId}.${YYYY-MM-DD}`. */
export const LogDayId = Schema.String.pipe(Schema.brand("LogDayId"));
export type LogDayId = typeof LogDayId.Type;

export const logDayId = (workspaceId: WorkspaceId, day: CalendarDay): LogDayId =>
  LogDayId.make(`${workspaceId}.${day}`);

export interface LogDayParts {
  readonly workspaceId: WorkspaceId;
  readonly day: CalendarDay;
}

/** The workspace and the day a book is for. A day holds no `.`, so the last one splits them. */
export const logDayOf = (id: string): LogDayParts => {
  const split = id.lastIndexOf(".");
  return {
    workspaceId: WorkspaceId.make(id.slice(0, split)),
    day: CalendarDay.make(id.slice(split + 1)),
  };
};
