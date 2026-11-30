import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";

/**
 * The post's account came back under a new id: the post is its from now
 * on, refreshed on the new account's slot (`next`), or not at all when it
 * was no longer tracked.
 */
export class PostMoved extends Domain.Event("PostMoved", {
  accountId: ChannelId,
  next: Schema.NullOr(Schema.DateTimeUtc),
}) {}

/**
 * Hand a post to the account its own became when the same platform
 * account was connected to the workspace again within the week. `Return`
 * sends it, with the command id `move:<targetId>:<accountId>`.
 */
export class MovePost extends Domain.Command(
  "MovePost",
  {
    input: { targetId: PostTargetId, from: ChannelId, accountId: ChannelId },
    events: [PostMoved],
  },
  { description: "Hands a post to the account its own came back as." },
) {}
