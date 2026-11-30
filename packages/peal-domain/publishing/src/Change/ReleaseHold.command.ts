import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";

/** The holder no longer shows the post: its boost is over. */
export class HoldReleased extends Domain.Event("HoldReleased", { holdId: Schema.String }) {}

/**
 * Let a hold go: the boost that showed the post is over. Letting go a hold
 * the post does not have does nothing, and so does one for a post deleted
 * since. Internal: the ads model's policy sends it, with the boost's id.
 */
export class ReleaseHold extends Domain.Command(
  "ReleaseHold",
  { input: { postId: PostId, holdId: Schema.String }, events: [HoldReleased] },
  { description: "Lets a boost's hold on a post go." },
) {}
