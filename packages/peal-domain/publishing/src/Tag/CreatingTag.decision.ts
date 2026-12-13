import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { memberWith } from "peal-domain-shared/Permission";
import { updatePosts } from "../Permissions.ts";
import { isFreeFor, Name, NameInUse, NameTaken } from "../Saved/Name.aggregate.ts";
import { nameKeyOf } from "../Saved/Name.id.ts";
import { hasRoom, LimitReached, limits, Saved, Shelved } from "../Saved/Saved.aggregate.ts";
import { CreateTag, TagCreated, TagExists } from "./CreateTag.command.ts";
import { nameOfTag, Tag } from "./Tag.aggregate.ts";

/**
 * Save a tag as one decision across the tag, its name and the workspace's
 * saved things: a name no other tag of the workspace has, whatever its
 * case, and room under the limit.
 */
export class CreatingTag extends Domain.Decision(CreateTag, {
  reads: { tag: Tag, name: Name, saved: Saved },
  keyOf: (cmd) => ({
    tag: cmd.tagId,
    name: nameKeyOf(cmd.workspaceId, "tag", cmd.name),
    saved: cmd.workspaceId,
  }),
  decide: Effect.fn(function* ({ tag, name, saved }, cmd) {
    yield* memberWith(updatePosts, cmd.workspaceId);
    if (tag.state._tag !== "Absent") return yield* TagExists.make({ tagId: cmd.tagId });
    if (!isFreeFor(name.state, cmd.tagId)) return yield* NameInUse.make({ name: cmd.name });
    if (!hasRoom(saved.state, "tag", cmd.tagId))
      return yield* LimitReached.make({ kind: "tag", maximum: limits.tag });

    return [
      tag.record(
        TagCreated.make({ workspaceId: cmd.workspaceId, name: cmd.name, colour: cmd.colour }),
      ),
      name.record(NameTaken.make({ itemId: cmd.tagId })),
      saved.record(Shelved.make({ kind: "tag", itemId: cmd.tagId })),
    ];
  }),
  reply: ({ tag }) => ({ name: nameOfTag(tag) }),
}) {}
