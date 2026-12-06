import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { PostFinished } from "./PostFinished.event.ts";

/**
 * The post's time came (or a staggered target's time came): every waiting
 * target named by `targetIds` (or all waiting targets when omitted) starts
 * sending, its first part due at its effective scheduled time.
 */
export class PublishingStarted extends Domain.Event("PublishingStarted", {
  revision: Schema.Int,
  targetIds: PostTargetId.pipe(Schema.Array, Schema.optionalKey),
}) {}

/**
 * The deadline came over an hour after the post's (or target's) time (the
 * servers were down): nothing is sent late. Every due waiting target named by
 * `targetIds` (or all waiting targets when omitted) fails as `missed`.
 */
export class PostMissed extends Domain.Event("PostMissed", {
  revision: Schema.Int,
  targetIds: PostTargetId.pipe(Schema.Array, Schema.optionalKey),
  released: MediaAssetId.pipe(Schema.Array, Schema.optionalKey),
}) {}

/**
 * The deadline of a post's time (or one of its staggered target times),
 * scheduled by the `Timing` policy for one revision. It reports that the time
 * came, so it is never refused: a post moved, taken back, cancelled or
 * deleted since, whose revision differs, records nothing.
 */
export class StartPublishing extends Domain.Command(
  "StartPublishing",
  {
    input: { postId: PostId, revision: Schema.Int },
    events: [PublishingStarted, PostMissed, PostFinished],
  },
  {
    description:
      "The time of a post's revision came: its due targets start sending, or are missed when over an hour late.",
  },
) {}
