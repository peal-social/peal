import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { TagId } from "./Tag.id.ts";
import { PostTagged } from "./TagPost.command.ts";

export const PostTagsState = Schema.Struct({
  workspaceId: Schema.NullOr(WorkspaceId),
  tagIds: Schema.Array(TagId),
});
export type PostTagsState = typeof PostTagsState.Type;

/** The post's tags, as a decision's reply says them. */
export const tagsOf = (s: PostTagsState | ReadonlyArray<PostTagsState>): ReadonlyArray<TagId> => {
  const state = "workspaceId" in s ? s : s[0];
  return state?.tagIds ?? [];
};

/**
 * One post's tags, kept apart from the post: a tagging and the post's
 * sending never write the same instance, so neither undoes the other. A
 * tag removed since stays listed here by its id; readers show only the
 * tags that still exist (`TagCard`).
 */
export class PostTags extends Domain.Aggregate(
  "PostTags",
  {
    id: PostId,
    state: PostTagsState,
    initial: { workspaceId: null, tagIds: [] },
    events: [PostTagged],
    evolve: {
      PostTagged: (_, e) => ({ workspaceId: e.workspaceId, tagIds: e.tagIds }),
    },
  },
  { description: "One post's tags, kept apart from the post." },
) {}
