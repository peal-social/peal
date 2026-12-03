import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PostNotFound } from "../Post/PostNotFound.rejection.ts";
import { TagId } from "./Tag.id.ts";
import { TagNotFound } from "./TagNotFound.rejection.ts";

/** The most tags one post has. */
export const maxTagsPerPost = 10;

/** More tags than a post has, or a tag named twice. */
export class TooManyTags extends Domain.Rejection(
  "TooManyTags",
  { maximum: Schema.Int },
  { httpApiStatus: 422, description: "A post has 10 tags at most, each once." },
) {}

/** A member gave a post its tags, in place of those it had. */
export class PostTagged extends Domain.Event("PostTagged", {
  workspaceId: WorkspaceId,
  tagIds: Schema.Array(TagId),
}) {}

/**
 * Give a post its tags, in place of those it had: none to take them all
 * off. Written apart from the post itself, so a post that goes out, or
 * settles, never undoes a tagging.
 */
export class TagPost extends Domain.Command(
  "TagPost",
  {
    middleware: [Session, Audited],
    input: { postId: PostId, workspaceId: WorkspaceId, tagIds: Schema.Array(TagId) },
    events: [PostTagged],
    rejects: [MissingPermission, PostNotFound, TagNotFound, TooManyTags],
    reply: { tagIds: Schema.Array(TagId) },
  },
  {
    description:
      "Gives a post its tags, in place of those it had: 10 at most, each once, each a tag of the workspace. An empty list takes them all off. Needs post:update.",
  },
) {}
