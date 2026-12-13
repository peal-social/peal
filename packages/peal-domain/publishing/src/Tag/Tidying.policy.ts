import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { FreeName, Name } from "../Saved/Name.aggregate.ts";
import { Saved, Unshelve } from "../Saved/Saved.aggregate.ts";
import { TagChanged } from "./ChangeTag.command.ts";
import { TagRemoved } from "./RemoveTag.command.ts";
import { Tag } from "./Tag.aggregate.ts";

/**
 * Whenever a tag is renamed or removed, let its former name go; whenever it
 * is removed, stop counting it. Both are safe to run twice.
 */
export class TagTidying extends Domain.Policy(
  "TagTidying",
  { from: Tag, on: [TagChanged, TagRemoved] },
  { description: "Lets a renamed or removed tag's name go, and stops counting a removed tag." },
) {}

export const TagTidyingLive = TagTidying.toLayer(
  Effect.gen(function* () {
    const names = yield* Name;
    const saved = yield* Saved;
    const tags = yield* Tag;

    return Effect.fn(function* ({ source, event }) {
      if (event.freedName !== null)
        yield* names.send(FreeName.make({ nameKey: event.freedName, itemId: source.id }));
      if (event._tag !== "TagRemoved") return;
      const tag = yield* tags.get(source);
      if (tag._tag !== "Removed") return;
      yield* saved.send(
        Unshelve.make({ workspaceId: tag.workspaceId, kind: "tag", itemId: source.id }),
      );
    });
  }),
);
