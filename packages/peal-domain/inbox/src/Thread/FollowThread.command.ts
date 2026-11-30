import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AccountAdded } from "../Workspace/AccountAdded.event.ts";
import { ThreadAdded } from "../Account/ThreadAdded.event.ts";
import { Platform } from "../Platform.ts";
import { ThreadId } from "./Thread.id.ts";

/**
 * Peal follows a post's comments on one account, from when it went live
 * until its window ends: the first read is due at once.
 */
export class ThreadFollowed extends Domain.Event("ThreadFollowed", {
  workspaceId: WorkspaceId,
  accountId: ChannelId,
  postId: PostId,
  platform: Platform,
  publishedAt: Schema.DateTimeUtc,
  windowEndsAt: Schema.DateTimeUtc,
  nextReadAt: Schema.DateTimeUtc,
}) {}

/**
 * Follow the comments of a post that went live on an account. Sent by the
 * server's policy over publishing's `TargetSettled` (`Published`), with the
 * target's id as the thread's and the command id `follow:<targetId>`.
 * Stories and Facebook reels are not followed (the policy leaves them
 * out). Never refused: a thread already followed, a post past its window,
 * an account that left or a workspace erased records nothing, and the
 * reply says so.
 */
export class FollowThread extends Domain.Command(
  "FollowThread",
  {
    input: {
      threadId: ThreadId,
      workspaceId: WorkspaceId,
      accountId: ChannelId,
      postId: PostId,
      platform: Platform,
      publishedAt: Schema.DateTimeUtc,
    },
    events: [ThreadFollowed, ThreadAdded, AccountAdded],
    reply: { followed: Schema.Boolean },
  },
  { description: "Follows the comments of a post that went live on one account, until its window ends." },
) {}
