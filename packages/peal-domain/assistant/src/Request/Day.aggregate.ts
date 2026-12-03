import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Use } from "../Provider/Catalogue.ts";
import { DayId } from "./Day.id.ts";
import { DayCounted } from "./DayCounted.event.ts";
import { ReturnUnits, UnitsReturned } from "./ReturnUnits.command.ts";

const Counts = Schema.Record(Schema.String, Schema.Int);

/**
 * What one pool counted on one UTC day, each workspace apart: the day's
 * quota (`daily`), what billing metered (`metered`, for the usage reports,
 * unbounded), and what each workspace asked its own providers, by use
 * (`own`).
 */
export const DayState = Schema.Struct({
  daily: Counts,
  metered: Counts,
  own: Schema.Record(Schema.String, Counts),
});
export type DayState = typeof DayState.Type;

const add = (
  counts: Readonly<Record<string, number>>,
  key: string,
  units: number,
): Record<string, number> => ({
  ...counts,
  [key]: Math.max(0, (counts[key] ?? 0) + units),
});

/** The pool's day quota used, across its workspaces. */
export const dailyUsed = (day: DayState): number =>
  Object.values(day.daily).reduce((sum, n) => sum + n, 0);

/** What a workspace asked its own provider for a use today. */
export const ownUsed = (day: DayState, workspaceId: WorkspaceId, use: Use): number =>
  day.own[workspaceId]?.[use] ?? 0;

/**
 * One pool's day of requests: the old `daily_usage` and own-provider
 * counters as one instance per pool and day. Requests of one pool take
 * turns on it, so requests sent together never pass the day's quota, and
 * no lock is taken per workspace however many the pool holds. Only the
 * `Opening` decision counts on it.
 */
export class Day extends Domain.Aggregate("Day", {
  id: DayId,
  state: DayState,
  initial: { daily: {}, metered: {}, own: {} },
  events: [DayCounted],
  commands: [ReturnUnits],
  keyOf: (cmd) => DayId.make(`${cmd.poolId}@${cmd.day}`),
  decide: {
    ReturnUnits: (day, cmd) =>
      cmd.units <= 0 || (day.daily[cmd.workspaceId] ?? 0) === 0
        ? []
        : [
            UnitsReturned.make({
              workspaceId: cmd.workspaceId,
              requestId: cmd.requestId,
              units: cmd.units,
            }),
          ],
  },
  evolve: {
    DayCounted: (s, e) =>
      e.regime === "daily"
        ? { ...s, daily: add(s.daily, e.workspaceId, e.units) }
        : e.regime === "metered"
          ? { ...s, metered: add(s.metered, e.workspaceId, e.units) }
          : {
              ...s,
              own: { ...s.own, [e.workspaceId]: add(s.own[e.workspaceId] ?? {}, e.use, e.units) },
            },
    UnitsReturned: (s, e) => ({ ...s, daily: add(s.daily, e.workspaceId, -e.units) }),
  },
}) {}
