import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import { SocialAccount } from "../SocialAccount/SocialAccount.aggregate.ts";
import { ThreadAdded } from "../SocialAccount/ThreadAdded.event.ts";
import { SocialAccountAdded } from "../Workspace/SocialAccountAdded.event.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { windowEndOf } from "./Cadence.ts";
import { FollowThread, ThreadFollowed } from "./FollowThread.command.ts";
import { Thread } from "./Thread.aggregate.ts";

/**
 * Follow a thread, as one decision across the thread, its social account and its
 * workspace: the social account and the workspace learn of it in the same commit,
 * so a social account's departure and a workspace's erasure reach every thread
 * followed before them, and none is followed after them. This replaces the
 * old advisory lock that made following and erasure take turns, and its
 * tombstone table.
 */
export class Following extends Domain.Decision(FollowThread, {
  reads: { thread: Thread, socialAccount: SocialAccount, workspace: Workspace },
  keyOf: (cmd) => ({
    thread: cmd.threadId,
    socialAccount: cmd.socialAccountId,
    workspace: cmd.workspaceId,
  }),
  decide: ({ thread, socialAccount, workspace }, cmd, { now }) => {
    if (
      thread.state._tag !== "Absent" ||
      workspace.state.erased ||
      socialAccount.state.status === "gone"
    )
      return [];
    if (
      socialAccount.state.workspaceId !== null &&
      socialAccount.state.workspaceId !== cmd.workspaceId
    )
      return [];
    const windowEndsAt = windowEndOf(cmd.publishedAt);
    if (DateTime.toEpochMillis(windowEndsAt) <= DateTime.toEpochMillis(now)) return [];
    return [
      thread.record(
        ThreadFollowed.make({
          workspaceId: cmd.workspaceId,
          socialAccountId: cmd.socialAccountId,
          postId: cmd.postId,
          platformPostId: cmd.platformPostId,
          platform: cmd.platform,
          publishedAt: cmd.publishedAt,
          windowEndsAt,
          nextReadAt: now,
          ...(cmd.isAd === undefined ? {} : { isAd: cmd.isAd }),
          ...(cmd.adId === undefined ? {} : { adId: cmd.adId }),
          ...(cmd.isLive === undefined ? {} : { isLive: cmd.isLive }),
        }),
      ),
      socialAccount.record(
        ThreadAdded.make({
          threadId: cmd.threadId,
          workspaceId: cmd.workspaceId,
          platform: cmd.platform,
        }),
      ),
      ...(workspace.state.socialAccounts.includes(cmd.socialAccountId)
        ? []
        : [workspace.record(SocialAccountAdded.make({ socialAccountId: cmd.socialAccountId }))]),
    ];
  },
  reply: ({ thread }) => ({ followed: thread._tag === "Followed" }),
}) {}
