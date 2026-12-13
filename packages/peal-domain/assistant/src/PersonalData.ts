import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { type DataSubject, soleWorkspaces } from "peal-domain-shared/DataSubject";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** What one workspace asked the assistant one UTC day: counts only, never a prompt or an answer. */
export const DayUsage = Schema.Struct({
  day: Schema.String,
  /** Requests counted against the day's quota. */
  daily: Schema.Int,
  /** Requests billing metered. */
  metered: Schema.Int,
  /** Requests sent to the workspace's own providers. */
  own: Schema.Int,
});
export type DayUsage = typeof DayUsage.Type;

/** A workspace's assistant usage, day by day, newest first. */
export const WorkspaceUsage = Schema.Struct({
  workspaceId: WorkspaceId,
  days: Schema.Array(DayUsage),
});
export type WorkspaceUsage = typeof WorkspaceUsage.Type;

/** How many days back a copy reads the usage: what the days' counts are useful for. */
export const usageDaysCopied = 90;

/**
 * What the assistant keeps of a person, for a copy of their data: the
 * daily counts of each workspace they alone belong to, over the last
 * `usageDaysCopied` days. It keeps no prompt and no answer; a shared
 * workspace's counts are the team's.
 */
export const Section = Schema.Struct({ workspaces: Schema.Array(WorkspaceUsage) });
export type Section = typeof Section.Type;

/** The usage of the person's copy, among what was read: their sole workspaces' days that counted something. */
export const sectionOf = (subject: DataSubject, read: ReadonlyArray<WorkspaceUsage>): Section => {
  const sole = new Set<string>(soleWorkspaces(subject));
  return {
    workspaces: read
      .values()
      .filter(({ workspaceId }) => sole.has(workspaceId))
      .map(({ workspaceId, days }) => ({
        workspaceId,
        days: days.filter(({ daily, metered, own }) => daily + metered + own > 0),
      }))
      .toArray(),
  };
};

/** The assistant's part of a person's copy of their data. The server implements it. */
export class PersonalData extends Context.Service<
  PersonalData,
  { readonly of: (subject: DataSubject) => Effect.Effect<Section> }
>()("Peal/Assistant/PersonalData") {}

/** Over usage held in memory, for stories and tests. */
export const memoryPersonalData = (read: ReadonlyArray<WorkspaceUsage>) =>
  Layer.succeed(
    PersonalData,
    PersonalData.of({ of: (subject) => Effect.succeed(sectionOf(subject, read)) }),
  );
