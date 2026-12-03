import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { type DataSubject, soleWorkspaces } from "peal-domain-shared/DataSubject";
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
export const sectionOf = (subject: DataSubject, read: ReadonlyArray<WorkspaceAds>): Section => {
  const sole = new Set<string>(soleWorkspaces(subject));
  return { workspaces: read.filter(({ workspaceId }) => sole.has(workspaceId)) };
};

/** The ads' part of a person's copy of their data. The server implements it, reading as the person. */
export class PersonalData extends Context.Service<
  PersonalData,
  { readonly of: (subject: DataSubject) => Effect.Effect<Section> }
>()("Peal/Ads/PersonalData") {}

/** Over ads held in memory, for stories and tests. */
export const memoryPersonalData = (read: ReadonlyArray<WorkspaceAds>) =>
  Layer.succeed(
    PersonalData,
    PersonalData.of({ of: (subject) => Effect.succeed(sectionOf(subject, read)) }),
  );
