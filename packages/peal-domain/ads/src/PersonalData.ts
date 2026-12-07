import * as Context from "effect/Context";
import * as Schema from "effect/Schema";
import {
  type DataSubject,
  type PersonalDataPort,
  workspaceSectionOf,
} from "peal-domain-shared/DataSubject";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AccountListed } from "./AdAccount/Accounts.query.ts";
import { BoostRow } from "./Boost/BoostIndex.ts";

/** A workspace's ad accounts and boosts, as its members list them. */
export const WorkspaceAds = Schema.Struct({
  workspaceId: WorkspaceId,
  accounts: Schema.Array(AccountListed),
  boosts: Schema.Array(BoostRow),
});
export type WorkspaceAds = typeof WorkspaceAds.Type;

/**
 * What the ads keep of a person, for a copy of their data: the ad
 * accounts and boosts of each workspace they alone belong to. Never a
 * token: the connections' tokens stay behind their port.
 */
export const Section = Schema.Struct({ workspaces: Schema.Array(WorkspaceAds) });
export type Section = typeof Section.Type;

/** The ads of the person's copy, among those read. */
export const sectionOf = (subject: DataSubject, read: ReadonlyArray<WorkspaceAds>): Section =>
  workspaceSectionOf(subject, read);

/** The ads' part of a person's copy of their data. The server implements it, reading as the person. */
export class PersonalData extends Context.Service<PersonalData, PersonalDataPort<Section>>()(
  "Peal/Ads/PersonalData",
) {}
