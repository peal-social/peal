import * as Domain from "@alchemy.run/domain";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type { PostId } from "peal-domain-shared/Post.id";
import { PostApproved } from "../Approval/ApprovePost.command.ts";
import { PostRejected } from "../Approval/RejectPost.command.ts";
import { PostCancelled } from "./CancelPost.command.ts";
import { PostDeleted } from "./DeletePost.command.ts";
import { Post } from "./Post.aggregate.ts";
import { PostScheduled } from "./SchedulePost.command.ts";
import { StartPublishing } from "./StartPublishing.command.ts";
import { PostUnscheduled } from "./UnschedulePost.command.ts";

/** The command id of a post's deadline: one per post, so arming it again replaces it. */
export const deadlineOf = (postId: PostId): string => `publish:${postId}`;

/**
 * Whenever a post gets its time, arm its deadline for that revision; when
 * it loses it, disarm it. No cron scans for what is due. A deadline that
 * fires anyway, for a revision since replaced, finds a state that refuses
 * it (`StartPublishing` records nothing).
 */
export class Timing extends Domain.Policy(
  "Timing",
  {
    from: Post,
    on: [PostScheduled, PostApproved, PostRejected, PostUnscheduled, PostCancelled, PostDeleted],
  },
  { description: "Arms a post's deadline when it gets its time, and disarms it when it loses it." },
) {}

export const TimingLive = Timing.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;
    const arm = (postId: PostId, revision: number, at: DateTime.Utc) =>
      posts.schedule(StartPublishing.make({ postId, revision }), {
        at,
        commandId: deadlineOf(postId),
      });
    const disarm = (postId: PostId) =>
      posts
        .unschedule(postId, deadlineOf(postId))
        .pipe(
          Effect.catchTag(
            ["AlreadyExecuted", "AlreadyCancelled", "NotScheduled"],
            () => Effect.void,
          ),
        );

    return Effect.fn(function* ({ source, event }) {
      switch (event._tag) {
        case "PostScheduled":
          yield* arm(source.id, event.revision, event.schedule.at);
          return;
        case "PostApproved": {
          if (event.late) return yield* disarm(source.id);
          const post = yield* posts.get(source);
          if (
            post._tag === "Created" &&
            post.status._tag === "Scheduled" &&
            post.revision === event.revision
          ) {
            yield* arm(source.id, event.revision, post.status.schedule.at);
          }
          return;
        }
        default:
          return yield* disarm(source.id);
      }
    });
  }),
);
