import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";

/**
 * A post took the queue's slot at `at`, in the decision that gave the post
 * its time: its own slot, or the next free one.
 */
export class SlotHeld extends Domain.Event("SlotHeld", {
  postId: PostId,
  at: Schema.DateTimeUtc,
}) {}
