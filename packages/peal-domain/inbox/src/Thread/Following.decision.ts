import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import { Account } from "../Account/Account.aggregate.ts";
import { ThreadAdded } from "../Account/ThreadAdded.event.ts";
import { AccountAdded } from "../Workspace/AccountAdded.event.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { FollowThread, ThreadFollowed } from "./FollowThread.command.ts";
import { windowEndOf } from "./Cadence.ts";
import { Thread } from "./Thread.aggregate.ts";

/**
 * Follow a thread, as one decision across the thread, its account and its
 * workspace: the account and the workspace learn of it in the same commit,
 * so an account's departure and a workspace's erasure reach every thread
 * followed before them, and none is followed after them. This replaces the
 * old advisory lock that made following and erasure take turns, and its
 * tombstone table.
 */
export class Following extends Domain.Decision(FollowThread, {
  reads: { thread: Thread, account: Account, workspace: Workspace },
  keyOf: (cmd) => ({ thread: cmd.threadId, account: cmd.accountId, workspace: cmd.workspaceId }),
  decide: ({ thread, account, workspace }, cmd, { now }) => {
    if (thread.state._tag !== "Absent" || workspace.state.erased || account.state.status === "gone") return [];
    if (account.state.workspaceId !== null && account.state.workspaceId !== cmd.workspaceId) return [];
    const windowEndsAt = windowEndOf(cmd.publishedAt);
    if (DateTime.toEpochMillis(windowEndsAt) <= DateTime.toEpochMillis(now)) return [];
    return [
      thread.record(
        new ThreadFollowed({
          workspaceId: cmd.workspaceId,
          accountId: cmd.accountId,
          postId: cmd.postId,
          platform: cmd.platform,
          publishedAt: cmd.publishedAt,
          windowEndsAt,
          nextReadAt: now,
        }),
      ),
      account.record(new ThreadAdded({ threadId: cmd.threadId, workspaceId: cmd.workspaceId, platform: cmd.platform })),
      ...(workspace.state.accounts.includes(cmd.accountId)
        ? []
        : [workspace.record(new AccountAdded({ accountId: cmd.accountId }))]),
    ];
  },
  reply: ({ thread }) => ({ followed: thread._tag === "Followed" }),
}) {}
