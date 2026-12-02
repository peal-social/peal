import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { isOverdue, nextPostRefresh, postMinuteOf, putOff, same, slotAtOrAfter, windowEnd } from "../Schedule.ts";
import { MovePost, PostMoved } from "./MovePost.command.ts";
import { PostRefreshed, RecordRefresh } from "./RecordRefresh.command.ts";
import { PostRefreshDue, RefreshPost } from "./RefreshPost.command.ts";
import { PostTracked } from "./TrackPost.command.ts";
import { PostRemoved, PostUntracked, UntrackPost } from "./UntrackPost.command.ts";
import { PostSettled, SettlePost } from "./SettlePost.command.ts";
import { fieldsOf, isHeld, isRemoved, PostState } from "./PostState.ts";

/**
 * One post Peal tracks on one social account, keyed by its target: when it went
 * live, when it is refreshed next, or why it no longer is. Its metrics are
 * facts, kept in the `Snapshots` store, never here. It is a short life:
 * about 48 hourly turns and 28 daily ones, then untracked, then dropped
 * when it settles (`Settling`), a day later, or a week and a day for a post
 * whose social account left and may come back, or a month and a day for a
 * post gone from its platform, which is never tracked again: one removed
 * before it was tracked is kept `Removed` as long, so a late `TrackPost`
 * records nothing. What it read stays in the
 * store for its retention, which the store purges itself: nothing about a
 * post waits in the cluster once it settles.
 */
export class Post extends Domain.Aggregate(
  "Post",
  {
    id: PostTargetId,
    state: PostState,
    initial: { _tag: "Absent" },
    events: [PostTracked],
    commands: [RefreshPost, RecordRefresh, UntrackPost, MovePost, SettlePost],
    keyOf: (command) => command.targetId,
    decide: {
      RefreshPost: (s, cmd) => {
        if (s._tag !== "Tracked" || !same(s.next, cmd.due)) return [];
        if (isOverdue(s.publishedAt, cmd.due)) return [new PostUntracked({ reason: "window" })];
        return [
          new PostRefreshDue({
            workspaceId: s.workspaceId,
            socialAccountId: s.socialAccountId,
            platform: s.platform,
            platformPostId: s.platformPostId,
            due: cmd.due,
          }),
        ];
      },
      RecordRefresh: (s, cmd) => {
        // Only the turn due now: a late or repeated answer records nothing.
        if (s._tag !== "Tracked" || !same(s.next, cmd.due)) return [];
        const { due, result } = cmd;
        switch (result) {
          case "disconnected":
          case "unsupported":
            return [new PostRefreshed({ due, result, next: null }), new PostUntracked({ reason: result })];
          case "missing":
            // Gone from its platform: removed, like a post Peal deleted, so it is never tracked again.
            return [new PostRefreshed({ due, result, next: null }), new PostUntracked({ reason: "removed" })];
          case "putOff":
            return [new PostRefreshed({ due, result, next: putOff(due) })];
          default: {
            const next = nextPostRefresh(s.publishedAt, due, s.socialAccountId);
            return next === null
              ? [new PostRefreshed({ due, result, next: null }), new PostUntracked({ reason: "window" })]
              : [new PostRefreshed({ due, result, next })];
          }
        }
      },
      UntrackPost: (s) => {
        if (s._tag === "Absent") return [new PostRemoved()];
        return isHeld(s) && !isRemoved(s) ? [new PostUntracked({ reason: "removed" })] : [];
      },
      SettlePost: (s) => (s._tag === "Untracked" || s._tag === "Removed" ? [new PostSettled()] : []),
      MovePost: (s, cmd, { now }) => {
        if (!isHeld(s) || s.socialAccountId !== cmd.from) return [];
        const minute = postMinuteOf(cmd.socialAccountId);
        if (s._tag === "Tracked") {
          return [new PostMoved({ socialAccountId: cmd.socialAccountId, next: slotAtOrAfter(s.next, minute) })];
        }
        // Untracked while its social account was gone: tracked again if its window is still open.
        const resumes = s.reason === "disconnected" && DateTime.isLessThan(now, windowEnd(s.publishedAt));
        return [new PostMoved({ socialAccountId: cmd.socialAccountId, next: resumes ? slotAtOrAfter(now, minute) : null })];
      },
    },
    evolve: {
      PostTracked: (_, e) => ({
        _tag: "Tracked" as const,
        workspaceId: e.workspaceId,
        postId: e.postId,
        socialAccountId: e.socialAccountId,
        platform: e.platform,
        platformPostId: e.platformPostId,
        permalink: e.permalink,
        publishedAt: e.publishedAt,
        refreshedAt: null,
        next: e.next,
      }),
      PostRefreshDue: (s) => s,
      PostRefreshed: (s, e) =>
        s._tag === "Tracked"
          ? { ...s, next: e.next ?? s.next, refreshedAt: e.result === "counted" ? e.due : s.refreshedAt }
          : s,
      PostUntracked: (s, e) => (isHeld(s) ? { _tag: "Untracked" as const, ...fieldsOf(s), reason: e.reason } : s),
      PostRemoved: (s) => (s._tag === "Absent" ? { _tag: "Removed" as const } : s),
      PostSettled: (s) => (s._tag === "Untracked" || s._tag === "Removed" ? { ...s, settled: true } : s),
      PostMoved: (s, e) => {
        if (!isHeld(s)) return s;
        if (e.next === null) return { ...s, socialAccountId: e.socialAccountId };
        return { _tag: "Tracked" as const, ...fieldsOf(s), socialAccountId: e.socialAccountId, next: e.next };
      },
    },
    reply: {
      RecordRefresh: (s) => ({
        refreshedAt: isHeld(s) ? s.refreshedAt : null,
        removed: isRemoved(s),
      }),
    },
    transitions: {
      /** A removed post is never tracked again. */
      RemovedStaysRemoved: ({ before, after }) => !isRemoved(before) || isRemoved(after),
    },
  },
  { description: "One post Peal tracks on one account: when it is refreshed next, or why it no longer is." },
) {}
