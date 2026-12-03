import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readPosts } from "../Permissions.ts";
import { Tag, tagFold, TagState } from "./Tag.aggregate.ts";
import { TagNotFound } from "./TagNotFound.rejection.ts";

/** A tag as its workspace's members read it: its name and colour. */
export class TagCard extends Domain.View(
  "TagCard",
  {
    from: [Tag],
    key: Tag,
    middleware: [Session],
    rejects: [MissingPermission, TagNotFound],
    state: TagState,
    initial: { _tag: "Absent" },
    evolve: {
      TagCreated: (s, e) => tagFold.TagCreated(s, e),
      TagChanged: (s, e) => tagFold.TagChanged(s, e),
      TagRemoved: (s, e) => tagFold.TagRemoved(s, e),
    },
  },
  { description: "A tag: its name and colour. A removed tag is not found. Needs post:read." },
) {}

/** A member of the tag's workspace with post:read; a tag removed or never saved is not found. */
export const TagCardLive = TagCard.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state._tag !== "Kept")
        return yield* TagNotFound.make({ tagId: request.key.id });
      yield* memberWith(readPosts, state.workspaceId);
    }),
  ),
);
