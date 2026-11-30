import * as Effect from "effect/Effect";
import type * as DateTime from "effect/DateTime";
import type { PostId } from "peal-domain-shared/Post.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AllowanceClaim } from "../Allowance/Claim.context.ts";
import { admissionOf } from "../Approval/Admission.ts";
import type { Approvals } from "../Approval/ChooseApprovals.command.ts";
import { requestIdOf } from "../Approval/Request.id.ts";
import { subjectOf } from "../Approval/Subject.ts";
import type { SlotState } from "../Queue/Slot.aggregate.ts";
import { type QueueId, type SlotId, slotIdOf } from "../Queue/Slot.id.ts";
import { SlotHeld } from "../Queue/SlotHeld.event.ts";
import { instantOf, monthOf, type Month, scheduleOf, type When } from "../Schedule/Schedule.ts";
import { fromWallClock } from "../Schedule/WallClock.ts";
import { type Content, isEmpty } from "./Content.ts";
import type { PostState, Status } from "./PostState.ts";
import {
  ApprovalRequested,
  EmptyPart,
  PlanLimitReached,
  PostScheduled,
  ScheduleInPast,
  SlotNeedsTime,
  SlotTaken,
} from "./SchedulePost.command.ts";
import type { Destination } from "./Target.ts";

/** The slot a command asks for, read before anything is decided: none without a queue, or for now. */
export const slotsAsked = (queueId: QueueId | null, when: When): ReadonlyArray<SlotId> =>
  queueId === null || when._tag === "Now"
    ? []
    : [slotIdOf(queueId, when._tag === "Instant" ? when.at : fromWallClock(when.date, when.time, when.timeZone))];

/** What giving a post its time reads and decides from. */
export interface Asked {
  readonly postId: PostId;
  readonly workspaceId: WorkspaceId;
  readonly content: Content;
  readonly targets: ReadonlyArray<Destination>;
  readonly when: When;
  readonly queueId: QueueId | null;
  readonly approvals: Approvals;
  readonly slot: { readonly id: SlotId; readonly state: SlotState } | undefined;
  // The post as it stands, for one that exists.
  readonly revision: number;
  readonly requests: number;
  readonly approvedSubject: string | null;
  readonly status: Status;
  readonly now: DateTime.Utc;
}

const heldBefore = (status: Status): { readonly slot: SlotId | null; readonly month: Month | null } =>
  status._tag === "Scheduled" || status._tag === "PendingApproval"
    ? { slot: status.slot, month: status.month }
    : { slot: null, month: null };

/**
 * Give a post its time, as `SchedulePost` and `SendPost` both do: whoever
 * asks may, the post says something in every part, the time has not
 * passed, the month has room, the queue's slot is free; then it is
 * scheduled, or waits for an approval where the workspace holds it. What
 * its time held before and this one does not is freed.
 */
export const place = Effect.fn(function* (asked: Asked) {
  const subject = subjectOf(asked.content, asked.targets);
  const { admission, actor, asker } = yield* admissionOf(
    asked.approvals,
    asked.workspaceId,
    subject,
    asked.approvedSubject,
  );
  const empty = asked.content.parts.findIndex(isEmpty);
  if (empty >= 0) return yield* new EmptyPart({ part: empty + 1 });
  const schedule = scheduleOf(asked.when, asked.now);
  if (schedule === undefined) {
    return yield* new ScheduleInPast({ at: instantOf(asked.when, asked.now), now: asked.now });
  }
  if (asked.queueId !== null && asked.when._tag === "Now") return yield* new SlotNeedsTime();
  const month = monthOf(schedule.at);
  const claim = yield* AllowanceClaim;
  if (claim._tag === "Refused") return yield* new PlanLimitReached({ month: claim.month, reason: claim.reason });
  // The middleware claims for the month of the time asked: another month
  // was never claimed, so nothing holds the post's room.
  if (claim.month !== month) return yield* new PlanLimitReached({ month, reason: "monthFull" });
  const slot = asked.slot;
  if (slot !== undefined && slot.state._tag === "Held" && slot.state.postId !== asked.postId) {
    return yield* new SlotTaken({ slotId: slot.id });
  }
  const before = heldBefore(asked.status);
  const newSlot = slot?.id ?? null;
  const freed = {
    slot: before.slot !== null && before.slot !== newSlot ? before.slot : null,
    month: before.month !== null && before.month !== month ? before.month : null,
  };
  const revision = asked.revision + 1;
  const postEvent =
    admission === "admitted"
      ? new PostScheduled({ schedule, revision, slot: newSlot, month, freed })
      : new ApprovalRequested({
          requestId: requestIdOf(asked.postId, asked.requests + 1),
          subjectHash: subject,
          requestedBy: actor.userId,
          asker,
          schedule,
          revision,
          slot: newSlot,
          month,
          freed,
        });
  const slotEvent =
    slot !== undefined && !(slot.state._tag === "Held" && slot.state.postId === asked.postId)
      ? new SlotHeld({ postId: asked.postId })
      : undefined;
  return { postEvent, slotEvent, schedule, actor };
});

/** Where the post stands after a decision, as its reply says it. */
export const standingOf = (post: PostState | ReadonlyArray<PostState>) => {
  const s = "_tag" in post ? post : post[0];
  return {
    status: s?._tag === "Created" ? s.status._tag : s?._tag === "Deleted" ? ("Deleted" as const) : ("Draft" as const),
    revision: s?._tag === "Created" ? s.revision : 0,
  };
};
