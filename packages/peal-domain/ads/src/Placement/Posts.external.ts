import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { BoostId } from "../Boost/Boost.id.ts";

/**
 * The post cannot be promoted: not the workspace's, not published, gone
 * from its platform, not on Facebook or Instagram, or not a feed post (a
 * story leaves after a day; a reel is known by its video).
 */
export class NotPromotable extends Domain.Rejection("NotPromotable", {
  reason: Schema.Literals(["notFound", "notPublished", "platform", "notFeedPost"]),
}) {}

/** Publishing could not answer for now. Nothing was held. */
export class PostsUnavailable extends Domain.Rejection("PostsUnavailable", {}) {}

/** The holds' arguments: the boost holding, and the post's target it holds. */
const HoldArgs = {
  boostId: BoostId,
  workspaceId: WorkspaceId,
  postId: PostId,
  targetId: PostTargetId,
};

/**
 * The published posts a boost promotes, which the publishing model owns.
 * The server implements it with publishing's internal Api.
 *
 * - `hold` checks the target is the workspace's, live, and a feed post on
 *   Facebook or Instagram, and holds it for the boost: while held, the post
 *   is neither deleted from its platform nor changed there, as the ad
 *   would go on spending on a post that is gone. It answers what the ad
 *   shows: the platform's id of the post's first part (the post itself,
 *   never a reply) and the social account it is on. Held again by the
 *   same boost, it answers the same.
 * - `release` ends the boost's hold. It does nothing for a hold it does
 *   not know, so it may be sent again.
 */
export class Posts extends Domain.ExternalSystem(
  "Posts",
  {
    hold: {
      args: HoldArgs,
      success: {
        platform: Schema.Literals(["facebook", "instagram"]),
        platformPostId: Schema.String,
        socialAccountId: SocialAccountId,
      },
      error: [NotPromotable, PostsUnavailable],
    },
    release: { args: HoldArgs, error: PostsUnavailable },
  },
  {
    description:
      "Publishing's posts: hold a published post while a boost promotes it, and let it go.",
  },
) {}
