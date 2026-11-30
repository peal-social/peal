import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ContentRejected } from "../Rules/ContentRejected.rejection.ts";
import { NameInUse, NameTaken } from "../Saved/Name.aggregate.ts";
import { nameOf } from "../Saved/Name.id.ts";
import { LimitReached, Shelved } from "../Saved/Saved.aggregate.ts";
import { AccountSetId } from "./AccountSet.id.ts";
import { AccountOptions } from "./SavedOptions.ts";

// The old server's limits (`domain/channel-set.ts` on main).

/** The longest name an account set has. */
export const maxSetNameLength = 60;

/** The most accounts one set holds. */
export const maxAccountsPerSet = 50;

const eachOnce = (ids: ReadonlyArray<string>): boolean => new Set(ids).size === ids.length;

/** A set's accounts: one at least, each once. */
export const SetAccounts = Schema.Array(ChannelId).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(maxAccountsPerSet),
  Schema.makeFilter(eachOnce, { expected: "each account once" }),
);

/** The options posts take on some of a set's accounts: one entry per account at most. */
export const SetOptions = Schema.Array(AccountOptions).check(
  Schema.isMaxLength(maxAccountsPerSet),
  Schema.makeFilter((entries: ReadonlyArray<AccountOptions>) => eachOnce(entries.map((entry) => entry.accountId)), {
    expected: "options for each account once",
  }),
);

/** What a member writes of an account set. */
export const SetDetails = { name: nameOf(maxSetNameLength), accountIds: SetAccounts, options: SetOptions };

/** Another account set already has this id. */
export class AccountSetExists extends Domain.Rejection(
  "AccountSetExists",
  { setId: AccountSetId },
  { httpApiStatus: 409, description: "An account set already has this id." },
) {}

/** Options name an account the set does not hold. */
export class OptionsWithoutAccount extends Domain.Rejection(
  "OptionsWithoutAccount",
  { accountId: ChannelId },
  { httpApiStatus: 422, description: "The set gives options for an account it does not hold." },
) {}

/**
 * A member saved an account set: accounts picked together under a name,
 * with the options posts take on some of them.
 */
export class AccountSetCreated extends Domain.Event("AccountSetCreated", { workspaceId: WorkspaceId, ...SetDetails }) {}

/** Save an account set, under a name no other set of the workspace has. */
export class CreateAccountSet extends Domain.Command(
  "CreateAccountSet",
  {
    middleware: [Session, Audited],
    input: { setId: AccountSetId, workspaceId: WorkspaceId, ...SetDetails },
    events: [AccountSetCreated, NameTaken, Shelved],
    rejects: [MissingPermission, NameInUse, LimitReached, AccountSetExists, OptionsWithoutAccount, ContentRejected],
    reply: { name: Schema.String },
  },
  {
    description:
      "Saves an account set: 1 to 50 of the workspace's accounts under a name, with the options posts take on some of them, which may name no file of the library. Its name is the workspace's only set of that name, whatever its case; a workspace keeps 50. Needs post:update.",
  },
) {}
