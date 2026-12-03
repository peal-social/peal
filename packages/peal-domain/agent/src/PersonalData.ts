import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { DataSubject } from "peal-domain-shared/DataSubject";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Skill } from "./Skill/Skill.ts";

/** The skills a person keeps for themselves in one workspace. */
export const WorkspaceSkills = Schema.Struct({
  workspaceId: WorkspaceId,
  skills: Schema.Array(Skill),
});
export type WorkspaceSkills = typeof WorkspaceSkills.Type;

/**
 * What the agent keeps of a person, for a copy of their data: their own
 * skills, in every workspace they belong to (what they wrote, read on
 * their own desk). Their conversations are each workspace's agent page.
 */
export const Section = Schema.Struct({ skills: Schema.Array(WorkspaceSkills) });
export type Section = typeof Section.Type;

/** The skills of the person's copy, among those read: of their workspaces, none empty. */
export const sectionOf = (subject: DataSubject, read: ReadonlyArray<WorkspaceSkills>): Section => {
  const theirs = new Set<string>(subject.workspaces.map(({ workspaceId }) => workspaceId));
  return {
    skills: read.filter(({ workspaceId, skills }) => theirs.has(workspaceId) && skills.length > 0),
  };
};

/** The agent's part of a person's copy of their data. The server implements it, reading as the person. */
export class PersonalData extends Context.Service<
  PersonalData,
  { readonly of: (subject: DataSubject) => Effect.Effect<Section> }
>()("Peal/Agent/PersonalData") {}

/** Over skills held in memory, for stories and tests. */
export const memoryPersonalData = (read: ReadonlyArray<WorkspaceSkills>) =>
  Layer.succeed(
    PersonalData,
    PersonalData.of({ of: (subject) => Effect.succeed(sectionOf(subject, read)) }),
  );
