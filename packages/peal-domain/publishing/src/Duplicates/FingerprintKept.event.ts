import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";

/**
 * The social account receives a post with this digest at `at`. A post has one
 * entry a social account: keeping it again replaces its time and digest.
 */
export class FingerprintKept extends Domain.Event("FingerprintKept", {
  postId: PostId,
  digest: Schema.String,
  at: Schema.DateTimeUtc,
}) {}
