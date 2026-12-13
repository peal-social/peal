import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import type { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostApproved } from "../Approval/ApprovePost.command.ts";
import { PostRejected } from "../Approval/RejectPost.command.ts";
import { PostCancelled } from "./CancelPost.command.ts";
import { PostDeleted } from "./DeletePost.command.ts";
import { TargetDropped } from "./DropTarget.command.ts";
import { PostEdited } from "./EditPost.command.ts";
import { Files } from "./Files.external.ts";
import { Post } from "./Post.aggregate.ts";
import { PostFinished } from "./PostFinished.event.ts";
import { assetsOf, heldAssetsOf, holdsFiles, type PostState } from "./PostState.ts";
import { TargetRetried } from "./RetryTarget.command.ts";
import { ApprovalRequested, PostScheduled } from "./SchedulePost.command.ts";
import { PostMissed } from "./StartPublishing.command.ts";
import { PostUnscheduled } from "./UnschedulePost.command.ts";

type ReleaseEvent =
  | PostApproved
  | PostRejected
  | PostUnscheduled
  | PostCancelled
  | PostMissed
  | PostFinished
  | TargetDropped
  | PostEdited
  | PostDeleted;

const releasedBy = (
  event: ReleaseEvent,
  post: Exclude<PostState, { readonly _tag: "Absent" }>,
): ReadonlyArray<MediaAssetId> => {
  if (event.released !== undefined) return event.released;
  // Backward compatibility for events persisted before `released` was recorded.
  if (
    event._tag === "PostEdited" ||
    event._tag === "TargetDropped" ||
    event._tag === "PostDeleted" ||
    post._tag !== "Created" ||
    holdsFiles(post)
  ) {
    return [];
  }
  if (
    event._tag === "PostCancelled" &&
    post.status._tag === "Cancelled" &&
    post.status.schedule === null
  ) {
    return [];
  }
  if (event._tag === "PostMissed" && event.targetIds !== undefined) {
    return [];
  }
  return assetsOf(post);
};

/**
 * Whenever a post gets a time (or a failed target is retried), hold every
 * file it shows; whenever it stops going out (back to draft, late approval,
 * cancelled, missed, finished, deleted), or drops files in place
 * (`RevisePost`, `DropTarget`), let go every file it no longer holds. Each
 * releasing event carries the files it let go of (`released`), so a draft
 * edited or deleted before `Holding` runs never leaks a hold, and a post
 * rescheduled before `Holding` runs keeps holds on files it still shows.
 * A file it cannot hold is logged and left: the post keeps its time, and
 * the gate refuses the part when it is due. Every call is named after the
 * event, and holding and releasing are safe to repeat.
 */
export class Holding extends Domain.Policy(
  "Holding",
  {
    from: Post,
    on: [
      PostScheduled,
      ApprovalRequested,
      PostApproved,
      PostRejected,
      PostUnscheduled,
      PostCancelled,
      PostMissed,
      PostFinished,
      TargetRetried,
      TargetDropped,
      PostEdited,
      PostDeleted,
    ],
  },
  { description: "Holds the files a post shows while it is on its way, and lets them go after." },
) {}

export const HoldingLive = Holding.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;
    const files = yield* Files;

    return Effect.fn(function* ({ source, event, envelope }) {
      const post = yield* posts.get(source);
      if (post._tag === "Absent") return;
      const occurrence = `${envelope.stream}:${envelope.seq}`;
      const held = heldAssetsOf(post);
      if (
        event._tag === "PostScheduled" ||
        event._tag === "ApprovalRequested" ||
        event._tag === "TargetRetried"
      ) {
        if (!holdsFiles(post)) return;
        for (const assetId of held) {
          yield* files
            .hold({ assetId, workspaceId: post.workspaceId, postId: source.id, occurrence })
            .pipe(
              Effect.catchTag("FileUnavailable", () =>
                Effect.logWarning("A scheduled post shows a file it cannot hold"),
              ),
            );
        }
        return;
      }
      if (event._tag === "PostApproved" && !event.late) return;
      for (const assetId of releasedBy(event, post)) {
        if (held.has(assetId)) continue;
        yield* files.release({
          assetId,
          workspaceId: post.workspaceId,
          postId: source.id,
          occurrence,
        });
      }
    });
  }),
);
