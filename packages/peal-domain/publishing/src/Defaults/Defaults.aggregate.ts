import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { memberWith } from "peal-domain-shared/Permission";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { updatePosts } from "../Permissions.ts";
import { ContentRejected } from "../Rules/ContentRejected.rejection.ts";
import { TargetOptionsSchema } from "../Rules/TargetOptions.ts";
import { savedOptionViolations } from "../Set/SavedOptions.ts";
import { ClearDefaults, DefaultsCleared } from "./ClearDefaults.command.ts";
import { DefaultsNotFound } from "./DefaultsNotFound.rejection.ts";
import { DefaultsSet, SetDefaults } from "./SetDefaults.command.ts";

export const DefaultsState = Schema.Union([
  Schema.TaggedStruct("None", {}),
  Schema.TaggedStruct("Kept", { workspaceId: WorkspaceId, options: TargetOptionsSchema }),
]);
export type DefaultsState = typeof DefaultsState.Type;

// Folding a social account's defaults. The aggregate and its view share these.
export const defaultsFold = {
  DefaultsSet: (_: DefaultsState, e: DefaultsSet): DefaultsState => ({
    _tag: "Kept",
    workspaceId: e.workspaceId,
    options: e.options,
  }),
  DefaultsCleared: (_: DefaultsState, __: DefaultsCleared): DefaultsState => ({ _tag: "None" }),
};

const standing = (s: DefaultsState) => ({ kept: s._tag === "Kept" });

/**
 * One connected social account's default options: what the workspace's new posts
 * take on it when they ask for its defaults. Keyed by the social account, holding
 * the workspace that keeps them; another workspace touches none.
 */
export class Defaults extends Domain.Aggregate(
  "Defaults",
  {
    id: SocialAccountId,
    state: DefaultsState,
    initial: { _tag: "None" },
    commands: [SetDefaults, ClearDefaults],
    keyOf: (command) => command.socialAccountId,
    decide: {
      SetDefaults: Effect.fn(function* (s, cmd) {
        yield* memberWith(updatePosts, cmd.workspaceId);
        if (s._tag === "Kept" && s.workspaceId !== cmd.workspaceId) {
          return yield* DefaultsNotFound.make({ socialAccountId: cmd.socialAccountId });
        }
        const violations = savedOptionViolations([
          { socialAccountId: cmd.socialAccountId, options: cmd.options },
        ]);
        if (violations.length > 0) return yield* ContentRejected.make({ violations });

        return [DefaultsSet.make({ workspaceId: cmd.workspaceId, options: cmd.options })];
      }),
      ClearDefaults: Effect.fn(function* (s, cmd) {
        yield* memberWith(updatePosts, cmd.workspaceId);
        if (s._tag !== "Kept" || s.workspaceId !== cmd.workspaceId) {
          return yield* DefaultsNotFound.make({ socialAccountId: cmd.socialAccountId });
        }

        return [DefaultsCleared.make()];
      }),
    },
    evolve: {
      DefaultsSet: (s, e) => defaultsFold.DefaultsSet(s, e),
      DefaultsCleared: (s, e) => defaultsFold.DefaultsCleared(s, e),
    },
    reply: {
      SetDefaults: standing,
      ClearDefaults: standing,
    },
  },
  {
    description: "One social account's default options, which new posts take on it when they ask.",
  },
) {}
