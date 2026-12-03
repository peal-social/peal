import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PostSourceAddedLater } from "../Metrics.ts";
import { Platform } from "../Platform.ts";

/** Where a post lives and when it went live: what tracking it needs, ids only. */
export const Live = {
  postId: Schema.NullOr(PostId),
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  platform: Platform,
  platformPostId: Schema.NonEmptyString,
  permalink: Schema.NullOr(Schema.String),
  publishedAt: Schema.DateTimeUtc,
  source: PostSourceAddedLater,
};

/** Peal tracks a post that went live: refreshed first at `next`, its social account's first slot. */
export class PostTracked extends Domain.Event("PostTracked", {
  ...Live,
  next: Schema.DateTimeUtc,
}) {}

/**
 * Track a post that went live on one social account. The server sends it when
 * publishing's `CallEnded` says the target went live (not for stories,
 * whose metrics are not read), with the command id `track:<targetId>`.
 * `Tracking` decides it with the workspace: a post of an erased workspace,
 * or one tracked already, records nothing.
 */
export class TrackPost extends Domain.Command(
  "TrackPost",
  {
    input: { targetId: PostTargetId, ...Live },
    events: [PostTracked],
  },
  { description: "Starts tracking a post that went live on one social account." },
) {}
