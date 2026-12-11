import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { PostApproved } from "../Approval/ApprovePost.command.ts";
import { PostRejected } from "../Approval/RejectPost.command.ts";
import { queueOfSlot } from "../Queue/Slot.id.ts";
import { PostTags } from "../Tag/PostTags.aggregate.ts";
import { PostTagged } from "../Tag/TagPost.command.ts";
import { PostCancelled } from "./CancelPost.command.ts";
import { PostCreated } from "./CreatePost.command.ts";
import { PostDeleted } from "./DeletePost.command.ts";
import { TargetDropped } from "./DropTarget.command.ts";
import { PostEdited } from "./EditPost.command.ts";
import { Post } from "./Post.aggregate.ts";
import { PostFinished } from "./PostFinished.event.ts";
import { firstLineOf, PostIndex } from "./PostIndex.ts";
import { ApprovalRequested, PostScheduled } from "./SchedulePost.command.ts";
import { PublishingStarted } from "./StartPublishing.command.ts";
import type { Destination } from "./Target.ts";
import { PostUnscheduled } from "./UnschedulePost.command.ts";

/**
 * Every workspace's posts and where each stands, one row each, in the
 * index outside the model: its status and time, its social accounts, its
 * tags (from `PostTags`, kept apart from the post), its queue, and the
 * first line of what it says.
 */
export class PostLedger extends Domain.Projection(
  "PostLedger",
  {
    from: [Post, PostTags],
    key: Post,
    keyOf: {
      PostTagged: ({ source }) => Post.ref(source.id),
    },
    on: [
      PostCreated,
      PostEdited,
      TargetDropped,
      PostScheduled,
      ApprovalRequested,
      PostApproved,
      PostRejected,
      PostUnscheduled,
      PostCancelled,
      PublishingStarted,
      PostFinished,
      PostDeleted,
      PostTagged,
    ],
  },
  {
    description:
      "Every workspace's posts, their status, social accounts, tags, queue and first line, for the list.",
  },
) {}

const targetsOf = (targets: ReadonlyArray<Destination>) =>
  targets.map(({ targetId, socialAccountId }) => ({ targetId, socialAccountId }));

/**
 * Moves each post's row as its status moves: one post's events arrive in
 * order, so a replay ends where the first run did. A deleted post leaves
 * the list. A post keeps the queue that gave it its time once it went
 * out; a time given by hand takes it off the queue. Its first line is
 * written as it is written and changed (`firstLineOf`): a draft, a copy, an
 * import or a revision alike.
 *
 * Versions: 1 writes each post's first line, so the history runs again and
 * fills the rows written before (`insert` takes the first line of a post
 * the index has). The replay ends where the first run did.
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
              yield* index.insert(
                {
                  postId,
                  workspaceId: event.workspaceId,
                  status: "draft",
                  result: null,
                  scheduledAt: null,
                  createdAt: envelope.at,
                  socialAccountIds: [],
                  tagIds: [],
                  queueId: null,
                  firstLine: firstLineOf(event.content),
                },
                targetsOf(event.targets),
              );
              break;
            case "PostEdited":
              yield* index.update(postId, {
                targets: targetsOf(event.targets),
                firstLine: firstLineOf(event.content),
              });
              break;
            case "TargetDropped":
              yield* index.dropTarget(postId, event.targetId);
              break;
            case "PostTagged":
              yield* index.update(postId, { tagIds: event.tagIds });
              break;
            case "PostScheduled":
              yield* index.update(postId, {
                status: "scheduled",
                scheduledAt: event.schedule.at,
                queueId: event.slot === null ? null : queueOfSlot(event.slot),
              });
              break;
            case "ApprovalRequested":
              yield* index.update(postId, {
                status: "pendingApproval",
                scheduledAt: event.schedule.at,
                queueId: event.slot === null ? null : queueOfSlot(event.slot),
              });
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
      // A rewrite of a post: removed (a deleted workspace's erasure), its row goes, its first
      // line with it; otherwise no field the row keeps is rewritten, so the row stays. Tags rewritten away leave the
      // row to the post's own events.
      rewrite: Effect.fn(function* (batch) {
        for (const input of batch) {
          if (input.after === undefined && input.before?._tag !== "PostTagged")
            yield* index.remove(input.key.id);
        }
      }),
    };
  }),
  { batch: { size: 100, wait: "1 second" }, version: 1 },
);
