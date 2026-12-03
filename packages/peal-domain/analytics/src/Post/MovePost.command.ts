import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

/**
 * The post's social account came back under a new id: the post is its from now
 * on, refreshed on the new social account's slot (`next`), or not at all when it
 * was no longer tracked.
 */
export class PostMoved extends Domain.Event("PostMoved", {
  socialAccountId: SocialAccountId,
  next: Schema.NullOr(Schema.DateTimeUtc),
}) {}

/**
 * Hand a post to the social account its own became when the same platform
 * social account was connected to the workspace again within the week. `Return`
 * sends it, with the command id `move:<targetId>:<socialAccountId>`.
 */
export class MovePost extends Domain.Command(
  "MovePost",
  {
    input: { targetId: PostTargetId, from: SocialAccountId, socialAccountId: SocialAccountId },
    events: [PostMoved],
  },
  { description: "Hands a post to the social account its own came back as." },
) {}
