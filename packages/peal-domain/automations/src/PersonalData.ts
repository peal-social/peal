import * as Context from "effect/Context";
import * as Schema from "effect/Schema";
import {
  type DataSubject,
  type PersonalDataPort,
  workspaceSectionOf,
} from "peal-domain-shared/DataSubject";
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
): Section => workspaceSectionOf(subject, read);

export class PersonalData extends Context.Service<PersonalData, PersonalDataPort<Section>>()(
  "Peal/Automations/PersonalData",
) {}
