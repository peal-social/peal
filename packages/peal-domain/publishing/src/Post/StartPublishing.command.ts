import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";

/**
 * The post's time came: every waiting target starts sending, its first
 * part due at the post's time.
 */
export class PublishingStarted extends Domain.Event("PublishingStarted", {
  revision: Schema.Int,
}) {}

/**
 * The deadline came over an hour after the post's time (the servers were
 * down): nothing is sent late. Every waiting target fails as `missed`, and
 * the post is finished, failed.
 */
export class PostMissed extends Domain.Event("PostMissed", { revision: Schema.Int }) {}

/**
 * The deadline of a post's time, scheduled by the `Timing` policy for one
 * revision. It reports that the time came, so it is never refused: a post
 * moved, taken back, cancelled or deleted since, whose revision differs,
 * records nothing.
 */
export class StartPublishing extends Domain.Command(
  "StartPublishing",
  { input: { postId: PostId, revision: Schema.Int }, events: [PublishingStarted, PostMissed] },
  {
    description:
      "The time of a post's revision came: it starts sending, or is missed when over an hour late.",
  },
) {}
