import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { PostApproved } from "../Approval/ApprovePost.command.ts";
import { PostRejected } from "../Approval/RejectPost.command.ts";
import { PostCancelled } from "./CancelPost.command.ts";
import { PostCreated } from "./CreatePost.command.ts";
import { PostDeleted } from "./DeletePost.command.ts";
import { Post } from "./Post.aggregate.ts";
import { PostFinished } from "./PostFinished.event.ts";
import { PostIndex } from "./PostIndex.ts";
import { ApprovalRequested, PostScheduled } from "./SchedulePost.command.ts";
import { PublishingStarted } from "./StartPublishing.command.ts";
import { PostUnscheduled } from "./UnschedulePost.command.ts";

/** Every workspace's posts and where each stands, one row each, in the index outside the model. */
export class PostLedger extends Domain.Projection(
  "PostLedger",
  {
    from: [Post],
    key: Post,
    on: [
      PostCreated,
      PostScheduled,
      ApprovalRequested,
      PostApproved,
      PostRejected,
      PostUnscheduled,
      PostCancelled,
      PublishingStarted,
      PostFinished,
      PostDeleted,
    ],
  },
  { description: "Every workspace's posts and their status, for the list." },
) {}

/**
 * Moves each post's row as its status moves: one post's events arrive in
 * order, so a replay ends where the first run did. A deleted post leaves
 * the list.
 */
export const PostLedgerLive = PostLedger.toLayer(
  Effect.gen(function* () {
    const index = yield* PostIndex;
    return {
      write: Effect.fn(function* (batch) {
        for (const { key, event, envelope } of batch) {
          const postId = key.id;
          switch (event._tag) {
            case "PostCreated":
              yield* index.insert({
                postId,
                workspaceId: event.workspaceId,
                status: "draft",
                result: null,
                scheduledAt: null,
                createdAt: envelope.at,
              });
              break;
            case "PostScheduled":
              yield* index.update(postId, { status: "scheduled", scheduledAt: event.schedule.at });
              break;
            case "ApprovalRequested":
              yield* index.update(postId, { status: "pendingApproval", scheduledAt: event.schedule.at });
              break;
            case "PostApproved":
              // An approval past the post's time sends it back to draft, approved.
              yield* index.update(postId, { status: event.late ? "draft" : "scheduled" });
              break;
            case "PostRejected":
            case "PostUnscheduled":
              yield* index.update(postId, { status: "draft" });
              break;
            case "PostCancelled":
              yield* index.update(postId, { status: "cancelled" });
              break;
            case "PublishingStarted":
              yield* index.update(postId, { status: "publishing" });
              break;
            case "PostFinished":
              yield* index.update(postId, { status: "finished", result: event.result });
              break;
            case "PostDeleted":
              yield* index.remove(postId);
              break;
          }
        }
      }),
      // A rewrite of a post: removed (a deleted workspace's erasure), its row goes; otherwise
      // no field the row keeps is rewritten, so the row stays.
      rewrite: Effect.fn(function* (batch) {
        for (const input of batch) {
          if (input.after === undefined) yield* index.remove(input.key.id);
        }
      }),
    };
  }),
  { batch: { size: 100, wait: "1 second" } },
);
