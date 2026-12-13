import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { memberWith } from "peal-domain-shared/Permission";
import { updatePosts } from "../Permissions.ts";
import { isFreeFor, Name, NameInUse, NameTaken } from "../Saved/Name.aggregate.ts";
import { nameKeyOf } from "../Saved/Name.id.ts";
import {
  SocialAccountSetChanged,
  ChangeSocialAccountSet,
} from "./ChangeSocialAccountSet.command.ts";
import { SocialAccountSet, checkSet, nameOfSet, setIn } from "./SocialAccountSet.aggregate.ts";
import { SocialAccountSetNotFound } from "./SocialAccountSetNotFound.rejection.ts";

/**
 * Change a social account set as one decision across the set and its new name, no
 * other set's. The name it had is let go after, by `SocialAccountSetTidying`.
 */
export class ChangingSocialAccountSet extends Domain.Decision(ChangeSocialAccountSet, {
  reads: { set: SocialAccountSet, name: Name },
  keyOf: (cmd) => ({ set: cmd.setId, name: nameKeyOf(cmd.workspaceId, "set", cmd.name) }),
  decide: Effect.fn(function* ({ set, name }, cmd) {
    const kept = setIn(set.state, cmd.workspaceId);
    if (kept === undefined) return yield* SocialAccountSetNotFound.make({ setId: cmd.setId });
    yield* memberWith(updatePosts, cmd.workspaceId);
    if (!isFreeFor(name.state, cmd.setId)) return yield* NameInUse.make({ name: cmd.name });
    yield* checkSet(cmd.socialAccountIds, cmd.options);

    const before = nameKeyOf(cmd.workspaceId, "set", kept.name);
    const after = nameKeyOf(cmd.workspaceId, "set", cmd.name);
    return [
      set.record(
        SocialAccountSetChanged.make({
          name: cmd.name,
          socialAccountIds: cmd.socialAccountIds,
          options: cmd.options,
          freedName: before === after ? null : before,
        }),
      ),
      ...(name.state._tag === "Free" ? [name.record(NameTaken.make({ itemId: cmd.setId }))] : []),
    ];
  }),
  reply: ({ set }) => ({ name: nameOfSet(set) }),
}) {}
