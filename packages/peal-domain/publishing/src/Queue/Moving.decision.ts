import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { AllowanceClaim } from "../Allowance/Claim.context.ts";
import { Post } from "../Post/Post.aggregate.ts";
import {
  ApprovalRequested,
  PlanLimitReached,
  PostScheduled,
} from "../Post/SchedulePost.command.ts";
import { monthOf } from "../Schedule/Schedule.ts";
import { MovePost } from "./MovePost.command.ts";
import { slotIdOf } from "./Slot.id.ts";

/**
 * Move a post to the time a reshuffle gave it, as one decision on the post
 * (the queue already holds the new time, `QueueReshuffled`): under a new
 * revision, so the deadline armed for the old time does nothing; the old
 * slot and, for another month, the old month are freed (`Release`). Its
 * request follows a post waiting for an approval: the reshuffle never
 * approves nor releases one.
 */
export class Moving extends Domain.Decision(MovePost, {
  reads: { post: Post },
  keyOf: (cmd) => ({ post: cmd.postId }),
  decide: Effect.fn(function* ({ post }, cmd) {
    const s = post.state;
    if (s._tag !== "Created" || s.workspaceId !== cmd.workspaceId) return [];
    const status = s.status;
    const oldSlot = slotIdOf(cmd.queueId, cmd.from);
    if (
      (status._tag !== "Scheduled" && status._tag !== "PendingApproval") ||
      status.slot !== oldSlot
    )
      return [];
    const month = monthOf(cmd.to);
    if (month !== status.month) {
      const claim = yield* AllowanceClaim;
      if (claim._tag === "Refused")
        return yield* PlanLimitReached.make({ month: claim.month, reason: claim.reason });
    }

    const schedule = { at: cmd.to, timeZone: cmd.timeZone };
    const slot = slotIdOf(cmd.queueId, cmd.to);
    const freed = { slot: oldSlot, month: month === status.month ? null : status.month };
    const revision = s.revision + 1;
    const via = s.scheduledVia === undefined ? {} : { via: s.scheduledVia };
    return [
      post.record(
        status._tag === "Scheduled"
          ? PostScheduled.make({
              schedule,
              revision,
              slot,
              month,
              freed,
              ...(s.scheduledBy === undefined ? {} : { scheduledBy: s.scheduledBy }),
              ...via,
            })
          : ApprovalRequested.make({
              requestId: status.requestId,
              subjectHash: status.subjectHash,
              requestedBy: status.requestedBy,
              asker: status.asker,
              schedule,
              revision,
              slot,
              month,
              freed,
              ...via,
            }),
      ),
    ];
  }),
  reply: (_states, events) => ({ moved: events.length > 0 }),
}) {}
