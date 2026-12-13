import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { memberWith } from "peal-domain-shared/Permission";
import { updatePosts } from "../Permissions.ts";
import { Post } from "../Post/Post.aggregate.ts";
import { PostNotFound } from "../Post/PostNotFound.rejection.ts";
import { PostTags, tagsOf } from "./PostTags.aggregate.ts";
import { Tag, tagIn } from "./Tag.aggregate.ts";
import { TagNotFound } from "./TagNotFound.rejection.ts";
import { maxTagsPerPost, PostTagged, TagPost, TooManyTags } from "./TagPost.command.ts";

/**
 * Give a post its tags as one decision across the post's tags, the post
 * (read, never written: it exists and is the workspace's) and each tag
 * named (each the workspace's, not removed). Ten at most, each once.
 */
export class Tagging extends Domain.Decision(TagPost, {
  reads: { labels: PostTags, post: Post, tags: Tag },
  keyOf: (cmd) => ({ labels: cmd.postId, post: cmd.postId, tags: [...new Set(cmd.tagIds)] }),
  decide: Effect.fn(function* ({ labels, post, tags }, cmd) {
    yield* memberWith(updatePosts, cmd.workspaceId);
    const s = post.state;
    if (s._tag !== "Created" || s.workspaceId !== cmd.workspaceId)
      return yield* PostNotFound.make({ postId: cmd.postId });
    if (cmd.tagIds.length > maxTagsPerPost || new Set(cmd.tagIds).size !== cmd.tagIds.length) {
      return yield* TooManyTags.make({ maximum: maxTagsPerPost });
    }
    const missing = tags.find(
      (tag: (typeof tags)[number]) => tagIn(tag.state, cmd.workspaceId) === undefined,
    );
    if (missing !== undefined) return yield* TagNotFound.make({ tagId: missing.id });

    return [labels.record(PostTagged.make({ workspaceId: cmd.workspaceId, tagIds: cmd.tagIds }))];
  }),
  reply: ({ labels }) => ({ tagIds: tagsOf(labels) }),
}) {}
