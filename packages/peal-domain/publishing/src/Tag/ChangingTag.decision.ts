import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { memberWith } from "peal-domain-shared/Permission";
import { updatePosts } from "../Permissions.ts";
import { isFreeFor, Name, NameInUse, NameTaken } from "../Saved/Name.aggregate.ts";
import { nameKeyOf } from "../Saved/Name.id.ts";
import { ChangeTag, TagChanged } from "./ChangeTag.command.ts";
import { nameOfTag, Tag, tagIn } from "./Tag.aggregate.ts";
import { TagNotFound } from "./TagNotFound.rejection.ts";

/**
 * Change a tag as one decision across the tag and its new name, no other
 * tag's. The name it had is let go after, by `TagTidying`.
 */
export class ChangingTag extends Domain.Decision(ChangeTag, {
  reads: { tag: Tag, name: Name },
  keyOf: (cmd) => ({ tag: cmd.tagId, name: nameKeyOf(cmd.workspaceId, "tag", cmd.name) }),
  decide: Effect.fn(function* ({ tag, name }, cmd) {
    const kept = tagIn(tag.state, cmd.workspaceId);
    if (kept === undefined) return yield* TagNotFound.make({ tagId: cmd.tagId });
    yield* memberWith(updatePosts, cmd.workspaceId);
    if (!isFreeFor(name.state, cmd.tagId)) return yield* NameInUse.make({ name: cmd.name });

    const before = nameKeyOf(cmd.workspaceId, "tag", kept.name);
    const after = nameKeyOf(cmd.workspaceId, "tag", cmd.name);
    return [
      tag.record(
        TagChanged.make({
          name: cmd.name,
          colour: cmd.colour,
          freedName: before === after ? null : before,
        }),
      ),
      ...(name.state._tag === "Free" ? [name.record(NameTaken.make({ itemId: cmd.tagId }))] : []),
    ];
  }),
  reply: ({ tag }) => ({ name: nameOfTag(tag) }),
}) {}
