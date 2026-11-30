import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { memberWith } from "peal-domain-shared/Permission";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { updatePosts } from "../Permissions.ts";
import { ContentRejected } from "../Rules/ContentRejected.rejection.ts";
import { nameKeyOf } from "../Saved/Name.id.ts";
import { AccountSetId } from "./AccountSet.id.ts";
import { AccountSetNotFound } from "./AccountSetNotFound.rejection.ts";
import { AccountSetChanged } from "./ChangeAccountSet.command.ts";
import { AccountSetCreated, OptionsWithoutAccount } from "./CreateAccountSet.command.ts";
import { AccountSetRemoved, RemoveAccountSet } from "./RemoveAccountSet.command.ts";
import { AccountOptions, savedOptionViolations } from "./SavedOptions.ts";

export const AccountSetState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Kept", {
    workspaceId: WorkspaceId,
    name: Schema.String,
    accountIds: Schema.Array(ChannelId),
    options: Schema.Array(AccountOptions),
  }),
  Schema.TaggedStruct("Removed", { workspaceId: WorkspaceId }),
]);
export type AccountSetState = typeof AccountSetState.Type;
export type KeptSet = Extract<AccountSetState, { readonly _tag: "Kept" }>;

// Folding a set's events. The aggregate and its view share these.
export const setFold = {
  AccountSetCreated: (_: AccountSetState, e: AccountSetCreated): AccountSetState => ({
    _tag: "Kept",
    workspaceId: e.workspaceId,
    name: e.name,
    accountIds: e.accountIds,
    options: e.options,
  }),
  AccountSetChanged: (s: AccountSetState, e: AccountSetChanged): AccountSetState =>
    s._tag === "Kept" ? { ...s, name: e.name, accountIds: e.accountIds, options: e.options } : s,
  AccountSetRemoved: (s: AccountSetState, _: AccountSetRemoved): AccountSetState =>
    s._tag === "Kept" ? { _tag: "Removed", workspaceId: s.workspaceId } : s,
};

/** The set, if the workspace has it. */
export const setIn = (s: AccountSetState, workspaceId: WorkspaceId): KeptSet | undefined =>
  s._tag === "Kept" && s.workspaceId === workspaceId ? s : undefined;

/** The set's name, as a decision's reply says it. */
export const nameOfSet = (set: AccountSetState | ReadonlyArray<AccountSetState>): string => {
  const s = "_tag" in set ? set : set[0];
  return s?._tag === "Kept" ? s.name : "";
};

/**
 * What a set's accounts and options must hold: options for its accounts
 * only, naming no file of the library.
 */
export const checkSet = Effect.fn(function* (
  accountIds: ReadonlyArray<ChannelId>,
  options: ReadonlyArray<AccountOptions>,
) {
  const stray = options.find((entry) => !accountIds.includes(entry.accountId));
  if (stray !== undefined) return yield* new OptionsWithoutAccount({ accountId: stray.accountId });
  const violations = savedOptionViolations(options);
  if (violations.length > 0) return yield* new ContentRejected({ violations });
});

/**
 * A selection of a workspace's accounts kept under a name, with the options
 * posts take on some of them: what a member picks when a post starts. A set
 * keeps the accounts it was given; one disconnected since stays listed.
 */
export class AccountSet extends Domain.Aggregate(
  "AccountSet",
  {
    id: AccountSetId,
    state: AccountSetState,
    initial: { _tag: "Absent" },
    events: [AccountSetCreated, AccountSetChanged],
    commands: [RemoveAccountSet],
    keyOf: (command) => command.setId,
    decide: {
      RemoveAccountSet: Effect.fn(function* (s, cmd) {
        if (s._tag !== "Kept") return yield* new AccountSetNotFound({ setId: cmd.setId });
        yield* memberWith(updatePosts, s.workspaceId);
        return [new AccountSetRemoved({ freedName: nameKeyOf(s.workspaceId, "set", s.name) })];
      }),
    },
    evolve: {
      AccountSetCreated: (s, e) => setFold.AccountSetCreated(s, e),
      AccountSetChanged: (s, e) => setFold.AccountSetChanged(s, e),
      AccountSetRemoved: (s, e) => setFold.AccountSetRemoved(s, e),
    },
  },
  { description: "A workspace's account set: accounts picked together under a name, with options on some." },
) {}
