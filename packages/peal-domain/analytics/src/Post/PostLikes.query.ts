import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { Given } from "../Metrics.ts";
import { Snapshots } from "../Snapshots.ts";

/**
 * The likes analytics last counted of a post, found by its social account
 * and its id on the platform: what publishing's follow-up rules wait for.
 * Null when analytics tracks no such post or never counted it. Only what
 * was read: it never makes a refresh happen, nor changes a post's
 * schedule. Internal: no session, only the in-process InternalApi serves
 * it.
 */
export class PostLikes extends Domain.Query(
  "PostLikes",
  {
    input: { socialAccountId: SocialAccountId, platformPostId: Schema.String },
    success: Schema.Struct({ likes: Given }),
  },
  { description: "The likes analytics last counted of a post, or null when it has none." },
) {}

export const PostLikesLive = PostLikes.toLayer(
  Effect.gen(function* () {
    const snapshots = yield* Snapshots;

    return Effect.fn(function* ({ socialAccountId, platformPostId }) {
      const likes = yield* snapshots.likesOf(socialAccountId, platformPostId);

      return { likes: Option.getOrNull(likes) };
    });
  }),
);
