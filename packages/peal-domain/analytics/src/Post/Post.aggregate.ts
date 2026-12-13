import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Match from "effect/Match";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import {
  isOverdue,
  nextPostRefresh,
  postMinuteOf,
  putOff,
  same,
  slotAtOrAfter,
  windowEnd,
} from "../Schedule.ts";
import { MovePost, PostMoved } from "./MovePost.command.ts";
import {
  fieldsOf,
  isHeld,
  isRemoved,
  isSettled,
  missingReadsToRemove,
  PostState,
} from "./PostState.ts";
import { PostRefreshed, RecordRefresh } from "./RecordRefresh.command.ts";
import { PostRefreshDue, RefreshPost } from "./RefreshPost.command.ts";
import { PostSettled, SettlePost } from "./SettlePost.command.ts";
import { PostTracked } from "./TrackPost.command.ts";
import { PostRemoved, PostUntracked, UntrackPost } from "./UntrackPost.command.ts";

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
        if (isOverdue(s.publishedAt, cmd.due)) return [PostUntracked.make({ reason: "window" })];
        return [
          PostRefreshDue.make({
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
        const scheduleNext = () => {
          const next = nextPostRefresh(s.publishedAt, due, s.socialAccountId);
          return next === null
            ? [
                PostRefreshed.make({ due, result, next: null }),
                PostUntracked.make({ reason: "window" }),
              ]
            : [PostRefreshed.make({ due, result, next })];
        };
        return Match.value(result).pipe(
          Match.whenOr("disconnected", "unsupported", (reason) => [
            PostRefreshed.make({ due, result, next: null }),
            PostUntracked.make({ reason }),
          ]),
          Match.when("putOff", () => [PostRefreshed.make({ due, result, next: putOff(due) })]),
          Match.when("missing", () =>
            // Missing read after read: gone from its platform, removed like a post Peal deleted, never tracked again.
            (s.missing ?? 0) + 1 >= missingReadsToRemove
              ? [
                  PostRefreshed.make({ due, result, next: null }),
                  PostUntracked.make({ reason: "removed" }),
                ]
              : scheduleNext(),
          ),
          Match.whenOr("counted", "failed", "unpaid", "paused", scheduleNext),
          Match.exhaustive,
        );
      },
      UntrackPost: (s) => {
        if (s._tag === "Absent") return [PostRemoved.make()];
        return isHeld(s) && !isRemoved(s) && !isSettled(s)
          ? [PostUntracked.make({ reason: "removed" })]
          : [];
      },
      // Only the deadline of its last untracking: an earlier one (a social account left, then the post was
      // removed) would drop a removed post inside its window.
      SettlePost: (s, cmd) =>
        (s._tag === "Untracked" || s._tag === "Removed") &&
        !isSettled(s) &&
        (cmd.since === undefined || cmd.since === s.since)
          ? [PostSettled.make()]
          : [],
      MovePost: (s, cmd, { now }) => {
        // Once settled, the post is being dropped by `Settling` and must not transition back to `Tracked`.
        if (!isHeld(s) || isSettled(s) || s.socialAccountId !== cmd.from) return [];
        const minute = postMinuteOf(cmd.socialAccountId);
        if (s._tag === "Tracked") {
          return [
            PostMoved.make({
              socialAccountId: cmd.socialAccountId,
              next: slotAtOrAfter(s.next, minute),
            }),
          ];
        }
        // Untracked while its social account was gone: tracked again if its window is still open.
        const resumes =
          s.reason === "disconnected" && DateTime.isLessThan(now, windowEnd(s.publishedAt));
        return [
          PostMoved.make({
            socialAccountId: cmd.socialAccountId,
            next: resumes ? slotAtOrAfter(now, minute) : null,
          }),
        ];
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
        source: e.source,
        refreshedAt: null,
        next: e.next,
      }),
      PostRefreshDue: (s) => s,
      PostRefreshed: (s, e) => {
        if (s._tag !== "Tracked") return s;
        const { missing: _missing, ...rest } = s;
        const refreshed = {
          ...rest,
          next: e.next ?? s.next,
          refreshedAt: e.result === "counted" ? e.due : s.refreshedAt,
        };
        return e.result === "missing" ? { ...refreshed, missing: (s.missing ?? 0) + 1 } : refreshed;
      },
      PostUntracked: (s, e, { seq }) =>
        isHeld(s)
          ? { _tag: "Untracked" as const, ...fieldsOf(s), reason: e.reason, since: seq }
          : s,
      PostRemoved: (s, _, { seq }) =>
        s._tag === "Absent" ? { _tag: "Removed" as const, since: seq } : s,
      PostSettled: (s) =>
        s._tag === "Untracked" || s._tag === "Removed" ? { ...s, settled: true } : s,
      PostMoved: (s, e) => {
        if (!isHeld(s) || isSettled(s)) return s;
        if (e.next === null) return { ...s, socialAccountId: e.socialAccountId };
        return {
          _tag: "Tracked" as const,
          ...fieldsOf(s),
          socialAccountId: e.socialAccountId,
          next: e.next,
        };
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
      /** A settled post stays settled until `Settling` drops it. */
      SettledStaysSettled: ({ before, after }) => !isSettled(before) || isSettled(after),
    },
  },
  {
    description:
      "One post Peal tracks on one account: when it is refreshed next, or why it no longer is.",
  },
) {}
