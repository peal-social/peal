import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform } from "../Platform.ts";
import { ThreadAdded } from "../SocialAccount/ThreadAdded.event.ts";
import { SocialAccountAdded } from "../Workspace/SocialAccountAdded.event.ts";
import { ThreadId } from "./Thread.id.ts";

/**
 * Peal follows a post's comments on one social account, from when it went live
 * until its window ends: the first read is due at once.
 */
export class ThreadFollowed extends Domain.Event("ThreadFollowed", {
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  /** The Peal post id, or null for an external post / ad published outside Peal. */
  postId: Schema.NullOr(PostId),
  /** The post's id on its platform: what the collector reads the comments under. */
  platformPostId: Schema.String,
  platform: Platform,
  publishedAt: Schema.DateTimeUtc,
  windowEndsAt: Schema.DateTimeUtc,
  nextReadAt: Schema.DateTimeUtc,
  /** True when this thread tracks comments on a paid ad creative. */
  isAd: Schema.optionalKey(Schema.Boolean),
  /** The platform ad identifier when `isAd` is true. */
  adId: Schema.NullOr(Schema.String).pipe(Schema.optionalKey),
  /** True when this thread tracks comments on an Instagram Live video (`live_comment`). */
  isLive: Schema.optionalKey(Schema.Boolean),
}) {}

/**
 * Follow the comments of a post that went live on a social account (either
 * published by Peal with a `postId`, or attached externally / from a Meta ad
 * with `postId: null`).
 * Stories and Facebook reels are not followed (the policy leaves them
 * out). Never refused: a thread already followed, a post past its window,
 * a social account that left or a workspace erased records nothing, and the
 * reply says so.
 */
export class FollowThread extends Domain.Command(
  "FollowThread",
  {
    input: {
      threadId: ThreadId,
      workspaceId: WorkspaceId,
      socialAccountId: SocialAccountId,
      postId: Schema.NullOr(PostId),
      platformPostId: Schema.String,
      platform: Platform,
      publishedAt: Schema.DateTimeUtc,
      isAd: Schema.optionalKey(Schema.Boolean),
      adId: Schema.NullOr(Schema.String).pipe(Schema.optionalKey),
      isLive: Schema.optionalKey(Schema.Boolean),
    },
    events: [ThreadFollowed, ThreadAdded, SocialAccountAdded],
    reply: { followed: Schema.Boolean },
  },
  {
    description:
      "Follows the comments of a post that went live on one social account, until its window ends.",
  },
) {}
