import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readPosts } from "../Permissions.ts";
import { PostNotFound } from "../Post/PostNotFound.rejection.ts";
import { PostTags, PostTagsState } from "./PostTags.aggregate.ts";

/**
 * A post's tags, by id, as its workspace's members read them. A tag removed
 * since may still be listed: a reader shows only those `TagCard` finds.
 */
export class PostTagList extends Domain.View(
  "PostTagList",
  {
    from: [PostTags],
    key: PostTags,
    middleware: [Session],
    rejects: [MissingPermission, PostNotFound],
    state: PostTagsState,
    initial: { workspaceId: null, tagIds: [] },
    evolve: {
      PostTagged: (_, e) => ({ workspaceId: e.workspaceId, tagIds: e.tagIds }),
    },
  },
  {
    description:
      "A post's tags, by id. A tag removed since may be listed: show only those that exist. Needs post:read.",
  },
) {}

/** A member of the post's workspace with post:read; a post never tagged is not found. */
export const PostTagListLive = PostTagList.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state.workspaceId === null)
        return yield* PostNotFound.make({ postId: request.key.id });
      yield* memberWith(readPosts, state.workspaceId);
    }),
  ),
);
