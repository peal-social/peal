import * as Domain from "@alchemy.run/domain";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import type { PostId } from "peal-domain-shared/Post.id";
import type { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { PostApproved } from "../Approval/ApprovePost.command.ts";
import { PostRejected } from "../Approval/RejectPost.command.ts";
import type { Schedule } from "../Schedule/Schedule.ts";
import { PostCancelled } from "./CancelPost.command.ts";
import { PostDeleted } from "./DeletePost.command.ts";
import { TargetDropped } from "./DropTarget.command.ts";
import { Post } from "./Post.aggregate.ts";
import { PostScheduled } from "./SchedulePost.command.ts";
import { StartPublishing } from "./StartPublishing.command.ts";
import { hasStaggeredTargets, type Target, targetScheduleOf } from "./Target.ts";
import { PostUnscheduled } from "./UnschedulePost.command.ts";

/** The command id of a post's deadline: one per post, so arming it again replaces it. */
export const deadlineOf = (postId: PostId): string => `publish:${postId}`;

/** The command id of a staggered target's deadline: one per target, so arming it again replaces it. */
export const targetDeadlineOf = (postId: PostId, targetId: PostTargetId): string =>
  `publish:${postId}:${targetId}`;

/**
 * Whenever a post gets its time, arm its deadline (or one deadline per
 * pending target when targets carry staggered schedules) for that revision;
 * when it loses it or a target is dropped, disarm it. No cron scans for what
 * is due. A deadline that fires anyway, for a revision since replaced, finds
 * a state that refuses it (`StartPublishing` records nothing).
 */
export class Timing extends Domain.Policy(
  "Timing",
  {
    from: Post,
    on: [
      PostScheduled,
      PostApproved,
      PostRejected,
      PostUnscheduled,
      PostCancelled,
      PostDeleted,
      TargetDropped,
    ],
  },
  {
    description:
      "Arms a post's deadline (or per-target deadlines when staggered) when it gets its time, and disarms them when it loses it.",
  },
) {}

export const TimingLive = Timing.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;
    const armId = (postId: PostId, revision: number, at: DateTime.Utc, commandId: string) =>
      posts.schedule(StartPublishing.make({ postId, revision }), { at, commandId });
    const disarmId = (postId: PostId, commandId: string) =>
      posts
        .unschedule(postId, commandId)
        .pipe(
          Effect.catchTag(
            ["AlreadyExecuted", "AlreadyCancelled", "NotScheduled"],
            () => Effect.void,
          ),
        );
    const armTargets = Effect.fn(function* (
      postId: PostId,
      revision: number,
      schedule: Schedule,
      targets: ReadonlyArray<Target>,
    ) {
      const pending = targets.filter((target) => target.status._tag === "Pending");
      if (!hasStaggeredTargets(pending, schedule)) {
        yield* armId(postId, revision, schedule.at, deadlineOf(postId));
        return;
      }
      yield* disarmId(postId, deadlineOf(postId));
      for (const target of pending) {
        const at = targetScheduleOf(target, schedule).at;
        yield* armId(postId, revision, at, targetDeadlineOf(postId, target.targetId));
      }
    });
    const disarmAll = Effect.fn(function* (postId: PostId, targets: ReadonlyArray<Target>) {
      yield* disarmId(postId, deadlineOf(postId));
      for (const target of targets) {
        if (target.schedule !== undefined) {
          yield* disarmId(postId, targetDeadlineOf(postId, target.targetId));
        }
      }
    });

    return ({ source, event }) => {
      const disarmPost = () =>
        posts.get(source).pipe(
          Effect.flatMap((post) => {
            const targets = post._tag === "Created" ? post.targets : [];
            // Disarm post-level deadline and every target deadline on cancel/unschedule/reject/delete.
            return disarmId(source.id, deadlineOf(source.id)).pipe(
              Effect.andThen(
                Effect.forEach(
                  targets,
                  (target) => disarmId(source.id, targetDeadlineOf(source.id, target.targetId)),
                  { concurrency: 1, discard: true },
                ),
              ),
            );
          }),
        );

      return Match.valueTags(event, {
        PostScheduled: (e) =>
          posts
            .get(source)
            .pipe(
              Effect.flatMap((post) =>
                post._tag !== "Created"
                  ? Effect.void
                  : armTargets(source.id, e.revision, e.schedule, post.targets),
              ),
            ),
        PostApproved: (e) =>
          posts.get(source).pipe(
            Effect.flatMap((post) => {
              if (e.late) return disarmAll(source.id, post._tag === "Created" ? post.targets : []);
              if (
                post._tag === "Created" &&
                post.status._tag === "Scheduled" &&
                post.revision === e.revision
              ) {
                return armTargets(source.id, e.revision, post.status.schedule, post.targets);
              }
              return Effect.void;
            }),
          ),
        TargetDropped: (e) => disarmId(source.id, targetDeadlineOf(source.id, e.targetId)),
        PostRejected: disarmPost,
        PostUnscheduled: disarmPost,
        PostCancelled: disarmPost,
        PostDeleted: disarmPost,
      });
    };
  }),
);
