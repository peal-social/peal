import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ContentRejected } from "../Rules/ContentRejected.rejection.ts";
import { NameInUse, NameTaken } from "../Saved/Name.aggregate.ts";
import { nameOf } from "../Saved/Name.id.ts";
import { LimitReached, Shelved } from "../Saved/Saved.aggregate.ts";
import { SocialAccountOptions } from "./SavedOptions.ts";
import { SocialAccountSetId } from "./SocialAccountSet.id.ts";

// The old server's limits (`domain/channel-set.ts` on main).

/** The longest name a social account set has. */
export const maxSetNameLength = 60;

/** The most social accounts one set holds. */
export const maxSocialAccountsPerSet = 50;

const eachOnce = (ids: ReadonlyArray<string>): boolean => new Set(ids).size === ids.length;

/** A set's accounts: one at least, each once. */
export const SetSocialAccounts = Schema.Array(SocialAccountId).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(maxSocialAccountsPerSet),
  Schema.makeFilter(eachOnce, { expected: "each social account once" }),
);

/** The options posts take on some of a set's accounts: one entry per social account at most. */
export const SetOptions = Schema.Array(SocialAccountOptions).check(
  Schema.isMaxLength(maxSocialAccountsPerSet),
  Schema.makeFilter(
    (entries: ReadonlyArray<SocialAccountOptions>) =>
      eachOnce(entries.map((entry) => entry.socialAccountId)),
    {
      expected: "options for each social account once",
    },
  ),
);

/** What a member writes of a social account set. */
export const SetDetails = {
  name: nameOf(maxSetNameLength),
  socialAccountIds: SetSocialAccounts,
  options: SetOptions,
};

/** Another social account set already has this id. */
export class SocialAccountSetExists extends Domain.Rejection(
  "SocialAccountSetExists",
  { setId: SocialAccountSetId },
  { httpApiStatus: 409, description: "A social account set already has this id." },
) {}

/** Options name a social account the set does not hold. */
export class OptionsWithoutSocialAccount extends Domain.Rejection(
  "OptionsWithoutSocialAccount",
  { socialAccountId: SocialAccountId },
  {
    httpApiStatus: 422,
    description: "The set gives options for a social account it does not hold.",
  },
) {}

/**
 * A member saved a social account set: social accounts picked together under a name,
 * with the options posts take on some of them.
 */
export class SocialAccountSetCreated extends Domain.Event("SocialAccountSetCreated", {
  workspaceId: WorkspaceId,
  ...SetDetails,
}) {}

/** Save a social account set, under a name no other set of the workspace has. */
export class CreateSocialAccountSet extends Domain.Command(
  "CreateSocialAccountSet",
  {
    middleware: [Session, Audited],
    input: { setId: SocialAccountSetId, workspaceId: WorkspaceId, ...SetDetails },
    events: [SocialAccountSetCreated, NameTaken, Shelved],
    rejects: [
      MissingPermission,
      NameInUse,
      LimitReached,
      SocialAccountSetExists,
      OptionsWithoutSocialAccount,
      ContentRejected,
    ],
    reply: { name: Schema.String },
  },
  {
    description:
      "Saves a social account set: 1 to 50 of the workspace's social accounts under a name, with the options posts take on some of them, which may name no file of the library. Its name is the workspace's only set of that name, whatever its case; a workspace keeps 50. Needs post:update.",
  },
) {}
