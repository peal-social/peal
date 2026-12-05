import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { type DataSubject, soleWorkspaces } from "peal-domain-shared/DataSubject";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AutomationRow } from "./Automation/AutomationIndex.ts";

/** One sole workspace's automations exported in a person's GDPR data copy. */
export const WorkspaceAutomations = Schema.Struct({
  workspaceId: WorkspaceId,
  automations: Schema.Array(AutomationRow),
});
export type WorkspaceAutomations = typeof WorkspaceAutomations.Type;

/** The automations section of a person's copy of their data. */
export const Section = Schema.Struct({
  workspaces: Schema.Array(WorkspaceAutomations),
});
export type Section = typeof Section.Type;

export const sectionOf = (
  subject: DataSubject,
  read: ReadonlyArray<WorkspaceAutomations>,
): Section => {
  const sole = new Set<string>(soleWorkspaces(subject));
  return { workspaces: read.filter(({ workspaceId }) => sole.has(workspaceId)) };
};

export class PersonalData extends Context.Service<
  PersonalData,
  { readonly of: (subject: DataSubject) => Effect.Effect<Section> }
>()("Peal/Automations/PersonalData") {}

export const memoryPersonalData = (read: ReadonlyArray<WorkspaceAutomations>) =>
  Layer.succeed(
    PersonalData,
    PersonalData.of({ of: (subject) => Effect.succeed(sectionOf(subject, read)) }),
  );
