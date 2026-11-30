import * as Schema from "effect/Schema";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/**
 * Who shares a day's quota: the paying workspace of a billing customer,
 * whose workspaces share one day, or a workspace alone on a server that
 * does not bill. The `Terms` middleware names it from billing.
 */
export const PoolId = WorkspaceId;
export type PoolId = typeof PoolId.Type;

/** One pool's requests of one UTC day: `${poolId}@${YYYY-MM-DD}`. */
export const DayId = Schema.String.pipe(Schema.brand("DayId"));
export type DayId = typeof DayId.Type;

export const dayId = (poolId: PoolId, day: CalendarDay): DayId => DayId.make(`${poolId}@${day}`);
