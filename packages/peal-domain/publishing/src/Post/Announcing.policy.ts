import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import type { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { Announcements, type FinishedTarget, type OnSocialAccount } from "../Announcements.ts";
import { PostApproved } from "../Approval/ApprovePost.command.ts";
import { PostRejected } from "../Approval/RejectPost.command.ts";
import { ChangeFailed, TargetEdited, TargetRemoved } from "../Change/EndChangeCall.command.ts";
import { PostCancelled } from "./CancelPost.command.ts";
import { Post } from "./Post.aggregate.ts";
import { PostFinished } from "./PostFinished.event.ts";
import { ApprovalRequested, PostScheduled } from "./SchedulePost.command.ts";
import { isDropped } from "./Target.ts";
import { TargetSettled } from "./TargetSettled.event.ts";
import { PostUnscheduled } from "./UnschedulePost.command.ts";

/**
 * Whenever a post gets a time, loses it, is cancelled, is asked to be
 * approved and is decided on, goes live or may have, or a change to it
 * ends on a platform, tell the models that hear of it, keyed by the event.
 * What the post says never leaves: ids, instants and codes only.
 */
export class Announcing extends Domain.Policy(
  "Announcing",
  {
    from: Post,
    on: [
      PostScheduled,
      PostUnscheduled,
      PostCancelled,
      ApprovalRequested,
      PostApproved,
      PostRejected,
      TargetSettled,
      PostFinished,
      TargetRemoved,
      TargetEdited,
      ChangeFailed,
    ],
  },
  {
    description:
      "Tells the webhooks, notifications, the inbox and analytics what became of a post.",
  },
) {}

export const AnnouncingLive = Announcing.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;
    const announcements = yield* Announcements;

    return Effect.fn(function* ({ source, event, envelope }) {
      const post = yield* posts.get(source);
      if (post._tag !== "Created") return;
      const told = {
        eventId: `${envelope.stream}:${envelope.seq}`,
        workspaceId: post.workspaceId,
        occurredAt: envelope.at,
      };
      const targets: ReadonlyArray<OnSocialAccount> = post.targets.map((each) => ({
        targetId: each.targetId,
        socialAccountId: each.socialAccountId,
      }));
      const target = (targetId: PostTargetId) => targets.find((each) => each.targetId === targetId);
      const postId = source.id;
      const authorId = post.authorId;
      switch (event._tag) {
        case "PostScheduled":
          return yield* announcements.announce({
            ...told,
            _tag: "Scheduled",
            postId,
            scheduledAt: event.schedule.at,
            timeZone: event.schedule.timeZone,
            targets,
          });
        case "PostUnscheduled":
          return yield* announcements.announce({ ...told, _tag: "Unscheduled", postId, targets });
        case "PostCancelled":
          return yield* announcements.announce({ ...told, _tag: "Cancelled", postId, targets });
        case "ApprovalRequested":
          return yield* announcements.announce({
            ...told,
            _tag: "ApprovalRequested",
            postId,
            scheduledAt: event.schedule.at,
            authorId,
            requestedBy: event.requestedBy,
            targets,
          });
        case "PostApproved":
          return yield* announcements.announce({
            ...told,
            _tag: "Approved",
            postId,
            by: "member",
            decidedBy: event.by,
            late: event.late,
            authorId,
            targets,
          });
        case "PostRejected":
          return yield* announcements.announce({
            ...told,
            _tag: "ChangesRequested",
            postId,
            by: "member",
            decidedBy: event.by,
            authorId,
            targets,
          });
        case "TargetSettled": {
          const on = target(event.targetId);
          if (on === undefined) return;
          if (event.settlement._tag === "Published") {
            return yield* announcements.announce({
              ...told,
              _tag: "Live",
              postId,
              authorId,
              target: on,
              round: event.round,
            });
          }
          if (event.settlement._tag === "Unconfirmed") {
            return yield* announcements.announce({
              ...told,
              _tag: "Unconfirmed",
              postId,
              authorId,
              target: on,
              round: event.round,
            });
          }
          return;
        }
        case "PostFinished": {
          const kept = post.targets.filter((each) => !isDropped(each));
          const list = kept.length === 0 ? post.targets : kept;
          const finishedTargets: ReadonlyArray<FinishedTarget> = list.map((each) => {
            const st = each.status;
            let status: FinishedTarget["status"];
            if (st._tag === "Published") {
              status = "published";
            } else if (st._tag === "Failed") {
              status = "failed";
            } else if (st._tag === "Unconfirmed") {
              status = "unconfirmed";
            } else {
              status = "cancelled";
            }
            return {
              targetId: each.targetId,
              socialAccountId: each.socialAccountId,
              status,
              failureReason: st._tag === "Failed" ? st.reason : null,
              permalink: st._tag === "Published" ? st.permalink : null,
            };
          });
          const round = list.reduce((max, each) => Math.max(max, each.round), 1);
          return yield* announcements.announce({
            ...told,
            _tag: "Finished",
            postId,
            outcome: event.result,
            round,
            targets: finishedTargets,
          });
        }
        case "TargetRemoved": {
          const on = target(event.targetId);
          if (on === undefined) return;
          return yield* announcements.announce({
            ...told,
            _tag: "Unpublished",
            postId,
            target: on,
            alreadyGone: event.alreadyGone,
          });
        }
        case "TargetEdited": {
          const on = target(event.targetId);
          if (on === undefined) return;
          return yield* announcements.announce({
            ...told,
            _tag: "Edited",
            postId,
            target: on,
            part: event.part,
          });
        }
        case "ChangeFailed": {
          const on = target(event.targetId);
          const change = post.targets.find((each) => each.targetId === event.targetId)?.change;
          if (on === undefined || change === undefined || change.changeId !== event.changeId)
            return;
          if (change.kind === "unpublish") {
            return yield* announcements.announce({
              ...told,
              _tag: "UnpublishFailed",
              postId,
              target: on,
              code: event.code,
            });
          }
          if (change.kind === "edit") {
            return yield* announcements.announce({
              ...told,
              _tag: "EditFailed",
              postId,
              target: on,
              code: event.code,
              part: change.part ?? 0,
            });
          }
          return;
        }
      }
    });
  }),
);
