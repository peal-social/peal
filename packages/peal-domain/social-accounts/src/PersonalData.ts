import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { type DataSubject, soleWorkspaces } from "peal-domain-shared/DataSubject";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Entry } from "./Account/Roster.view.ts";

/** A connected social account, as its workspace's roster lists it: never its tokens. */
export const AccountCopy = Schema.Struct({
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  account: Entry,
});
export type AccountCopy = typeof AccountCopy.Type;

/**
 * What the social accounts keep of a person, for a copy of their data: the
 * accounts connected in the workspaces they alone belong to (platform,
 * handle, name, picture, label, status, when connected). Their tokens are
 * never part of it. A shared workspace's accounts stay the team's.
 */
export const Section = Schema.Struct({ accounts: Schema.Array(AccountCopy) });
export type Section = typeof Section.Type;

/** The accounts of the person's copy, among those read. */
export const sectionOf = (subject: DataSubject, read: ReadonlyArray<AccountCopy>): Section => {
  const sole = new Set<string>(soleWorkspaces(subject));
  return { accounts: read.filter(({ workspaceId }) => sole.has(workspaceId)) };
};

/** The social accounts' part of a person's copy of their data. The server implements it, reading as the person. */
export class PersonalData extends Context.Service<
  PersonalData,
  { readonly of: (subject: DataSubject) => Effect.Effect<Section> }
>()("Peal/SocialAccounts/PersonalData") {}

/** Over accounts held in memory, for stories and tests. */
export const memoryPersonalData = (read: ReadonlyArray<AccountCopy>) =>
  Layer.succeed(
    PersonalData,
    PersonalData.of({ of: (subject) => Effect.succeed(sectionOf(subject, read)) }),
  );
