import * as Context from "effect/Context";
import * as Schema from "effect/Schema";
import {
  type DataSubject,
  memoryPersonalDataOf,
  type PersonalDataPort,
  workspaceSectionOf,
} from "peal-domain-shared/DataSubject";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Listing } from "./Endpoint/Listing.ts";

/** A workspace's endpoints, as its members list them: never a secret or a header's value. */
const EndpointsCopy = Schema.Struct({
  workspaceId: WorkspaceId,
  endpoints: Schema.Array(Listing),
});
export type EndpointsCopy = typeof EndpointsCopy.Type;

/**
 * What the webhooks keep of a person, for a copy of their data: the
 * endpoints of the workspaces they alone belong to. An endpoint keeps no
 * maker, so a shared workspace's stay the team's.
 */
export const Section = Schema.Struct({ workspaces: Schema.Array(EndpointsCopy) });
export type Section = typeof Section.Type;

/** The endpoints of the person's copy, among those read. */
export const sectionOf = (subject: DataSubject, read: ReadonlyArray<EndpointsCopy>): Section =>
  workspaceSectionOf(subject, read);

/** The webhooks' part of a person's copy of their data. The server implements it, reading as the person. */
export class PersonalData extends Context.Service<PersonalData, PersonalDataPort<Section>>()(
  "Peal/Webhooks/PersonalData",
) {}

/** Over endpoints held in memory, for stories and tests. */
export const memoryPersonalData = memoryPersonalDataOf(PersonalData, sectionOf);
