import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Allowance, claimIdOf } from "../Allowance/Allowance.external.ts";
import { PostApproved } from "../Approval/ApprovePost.command.ts";
import { PostRejected } from "../Approval/RejectPost.command.ts";
import { digestOf } from "../Duplicates/Digest.ts";
import { DropFingerprint } from "../Duplicates/DropFingerprint.command.ts";
import { Fingerprints } from "../Duplicates/Fingerprints.aggregate.ts";
import { KeepFingerprint } from "../Duplicates/KeepFingerprint.command.ts";
import { FreeSlot } from "../Queue/FreeSlot.command.ts";
import { Queue } from "../Queue/Queue.aggregate.ts";
import { PostCancelled } from "./CancelPost.command.ts";
import { TargetDropped } from "./DropTarget.command.ts";
import { PostEdited } from "./EditPost.command.ts";
import { Post } from "./Post.aggregate.ts";
import { heldMonthOf, heldSlotOf } from "./PostState.ts";
import { ApprovalRequested, PostScheduled } from "./SchedulePost.command.ts";
import { isDropped, targetScheduleOf } from "./Target.ts";
import { PostUnscheduled } from "./UnschedulePost.command.ts";

/**
 * Whenever a post's time changes, bring what it holds in step: give back
 * the queue's slot and the month it no longer holds (`freed`), and keep
 * each social account's fingerprint of a post that goes or went out, or drop it
 * for a draft or a cancelled post, from the post as it now stands. Each step is safe to
 * run twice: a slot another post holds stays its, a released claim stays
 * released, and fingerprints converge on the post's state.
 */
export class Release extends Domain.Policy(
  "Release",
  {
    from: Post,
    on: [
      PostScheduled,
      ApprovalRequested,
      PostApproved,
      PostRejected,
      PostUnscheduled,
      PostCancelled,
      TargetDropped,
      PostEdited,
    ],
  },
  {
    description:
      "Gives back the slot and the month a post let go of, and keeps its fingerprints in step.",
  },
) {}

export const ReleaseLive = Release.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;
    const queues = yield* Queue;
    const fingerprints = yield* Fingerprints;
    const allowance = yield* Allowance;

    return Effect.fn(function* ({ source, event }) {
      const post = yield* posts.get(source);
      if (post._tag === "Absent") return;
      if (event._tag === "PostEdited") {
        // A post with a time changed in place no longer goes to these: their fingerprints of it go.
        for (const socialAccountId of event.leftSocialAccounts ?? []) {
          yield* fingerprints.send(DropFingerprint.make({ socialAccountId, postId: source.id }));
        }
        return;
      }
      if (event._tag === "TargetDropped") {
        // A social account taken off the post holds no fingerprint of it.
        if (post._tag === "Created") {
          const dropped = post.targets.find((target) => target.targetId === event.targetId);
          if (dropped !== undefined) {
            yield* fingerprints.send(
              DropFingerprint.make({ socialAccountId: dropped.socialAccountId, postId: source.id }),
            );
          }
        } else {
          for (const socialAccountId of post.dropFingerprints ?? []) {
            yield* fingerprints.send(DropFingerprint.make({ socialAccountId, postId: source.id }));
          }
        }
        return;
      }
      const { freed } = event;
      if (freed.slot !== null && heldSlotOf(post) !== freed.slot) {
        yield* queues.send(FreeSlot.make({ slotId: freed.slot, postId: source.id }));
      }
      if (freed.month !== null && heldMonthOf(post) !== freed.month) {
        yield* allowance.release({
          claimId: claimIdOf(source.id, freed.month),
          workspaceId: post.workspaceId,
          month: freed.month,
        });
      }
      if (post._tag === "Deleted") {
        // A post deleted before `Release` handled its unschedule/cancel/rejection
        // still drops the fingerprints it left on its social accounts; one deleted
        // after publishing started omits `dropFingerprints` to keep what went out.
        for (const socialAccountId of post.dropFingerprints ?? []) {
          yield* fingerprints.send(DropFingerprint.make({ socialAccountId, postId: source.id }));
        }
        return;
      }
      const status = post.status;
      // A publishing post cancelled keeps what went out: nothing to change.
      if (event._tag === "PostCancelled" && status._tag !== "Cancelled") return;
      const digest = digestOf(post.content);
      for (const target of post.targets) {
        if (isDropped(target)) continue;
        if (status._tag !== "Draft" && status._tag !== "Cancelled") {
          yield* fingerprints.send(
            KeepFingerprint.make({
              socialAccountId: target.socialAccountId,
              postId: source.id,
              digest,
              at: targetScheduleOf(target, status.schedule).at,
            }),
          );
        } else if (status._tag === "Draft" || status._tag === "Cancelled") {
          yield* fingerprints.send(
            DropFingerprint.make({ socialAccountId: target.socialAccountId, postId: source.id }),
          );
        }
      }
    });
  }),
);
