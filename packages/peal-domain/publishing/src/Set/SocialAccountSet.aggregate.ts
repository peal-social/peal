import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { memberWith } from "peal-domain-shared/Permission";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { updatePosts } from "../Permissions.ts";
import { ContentRejected } from "../Rules/ContentRejected.rejection.ts";
import { nameKeyOf } from "../Saved/Name.id.ts";
import { SocialAccountSetChanged } from "./ChangeSocialAccountSet.command.ts";
import {
  SocialAccountSetCreated,
  OptionsWithoutSocialAccount,
} from "./CreateSocialAccountSet.command.ts";
import {
  SocialAccountSetRemoved,
  RemoveSocialAccountSet,
} from "./RemoveSocialAccountSet.command.ts";
import { SocialAccountOptions, savedOptionViolations } from "./SavedOptions.ts";
import { SocialAccountSetId } from "./SocialAccountSet.id.ts";
import { SocialAccountSetNotFound } from "./SocialAccountSetNotFound.rejection.ts";

export const SocialAccountSetState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Kept", {
    workspaceId: WorkspaceId,
    name: Schema.String,
    socialAccountIds: Schema.Array(SocialAccountId),
    options: Schema.Array(SocialAccountOptions),
  }),
  Schema.TaggedStruct("Removed", { workspaceId: WorkspaceId }),
]);
export type SocialAccountSetState = typeof SocialAccountSetState.Type;
export type KeptSet = Extract<SocialAccountSetState, { readonly _tag: "Kept" }>;

// Folding a set's events. The aggregate and its view share these.
export const setFold = {
  SocialAccountSetCreated: (
    _: SocialAccountSetState,
    e: SocialAccountSetCreated,
  ): SocialAccountSetState => ({
    _tag: "Kept",
    workspaceId: e.workspaceId,
    name: e.name,
    socialAccountIds: e.socialAccountIds,
    options: e.options,
  }),
  SocialAccountSetChanged: (
    s: SocialAccountSetState,
    e: SocialAccountSetChanged,
  ): SocialAccountSetState =>
    s._tag === "Kept"
      ? { ...s, name: e.name, socialAccountIds: e.socialAccountIds, options: e.options }
      : s,
  SocialAccountSetRemoved: (
    s: SocialAccountSetState,
    _: SocialAccountSetRemoved,
  ): SocialAccountSetState =>
    s._tag === "Kept" ? { _tag: "Removed", workspaceId: s.workspaceId } : s,
};

/** The set, if the workspace has it. */
export const setIn = (s: SocialAccountSetState, workspaceId: WorkspaceId): KeptSet | undefined =>
  s._tag === "Kept" && s.workspaceId === workspaceId ? s : undefined;

/** The set's name, as a decision's reply says it. */
export const nameOfSet = (
  set: SocialAccountSetState | ReadonlyArray<SocialAccountSetState>,
): string => {
  const s = "_tag" in set ? set : set[0];
  return s?._tag === "Kept" ? s.name : "";
};

/**
 * What a set's social accounts and options must hold: options for its social accounts
 * only, naming no file of the library.
 */
export const checkSet = Effect.fn(function* (
  socialAccountIds: ReadonlyArray<SocialAccountId>,
  options: ReadonlyArray<SocialAccountOptions>,
) {
  const stray = options.find((entry) => !socialAccountIds.includes(entry.socialAccountId));
  if (stray !== undefined)
    return yield* OptionsWithoutSocialAccount.make({ socialAccountId: stray.socialAccountId });
  const violations = savedOptionViolations(options);
  if (violations.length > 0) return yield* ContentRejected.make({ violations });
});

/**
 * A selection of a workspace's social accounts kept under a name, with the options
 * posts take on some of them: what a member picks when a post starts. A set
 * keeps the social accounts it was given; one disconnected since stays listed.
 */
export class SocialAccountSet extends Domain.Aggregate(
  "SocialAccountSet",
  {
    id: SocialAccountSetId,
    state: SocialAccountSetState,
    initial: { _tag: "Absent" },
    events: [SocialAccountSetCreated, SocialAccountSetChanged],
    commands: [RemoveSocialAccountSet],
    keyOf: (command) => command.setId,
    decide: {
      RemoveSocialAccountSet: Effect.fn(function* (s, cmd) {
        if (s._tag !== "Kept") return yield* SocialAccountSetNotFound.make({ setId: cmd.setId });
        yield* memberWith(updatePosts, s.workspaceId);

        return [
          SocialAccountSetRemoved.make({ freedName: nameKeyOf(s.workspaceId, "set", s.name) }),
        ];
      }),
    },
    evolve: {
      SocialAccountSetCreated: (s, e) => setFold.SocialAccountSetCreated(s, e),
      SocialAccountSetChanged: (s, e) => setFold.SocialAccountSetChanged(s, e),
      SocialAccountSetRemoved: (s, e) => setFold.SocialAccountSetRemoved(s, e),
    },
  },
  {
    description:
      "A workspace's social account set: social accounts picked together under a name, with options on some.",
  },
) {}
