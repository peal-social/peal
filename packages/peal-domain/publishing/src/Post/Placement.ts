import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type { PostId } from "peal-domain-shared/Post.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AllowanceClaim } from "../Allowance/Claim.context.ts";
import { admissionOf, isApplication } from "../Approval/Admission.ts";
import type { Approvals } from "../Approval/ChooseApprovals.command.ts";
import { requestIdOf } from "../Approval/Request.id.ts";
import { subjectOf } from "../Approval/Subject.ts";
import { holderOf, keptIn, nextSlotOf, type QueueState } from "../Queue/Queue.aggregate.ts";
import { QueueHasNoRoom } from "../Queue/QueueHasNoRoom.rejection.ts";
import { QueueNotFound } from "../Queue/QueueNotFound.rejection.ts";
import { type QueueId, type SlotId, slotIdOf } from "../Queue/Slot.id.ts";
import { SlotHeld } from "../Queue/SlotHeld.event.ts";
import { unknownIn, violationsOf } from "../Rules/Check.ts";
import { ContentRejected } from "../Rules/ContentRejected.rejection.ts";
import { Known } from "../Rules/Known.context.ts";
import { UnknownMedia } from "../Rules/UnknownMedia.rejection.ts";
import { UnknownSocialAccounts } from "../Rules/UnknownSocialAccounts.rejection.ts";
import {
  instantOf,
  isPast,
  monthOf,
  type Month,
  type Schedule,
  scheduleOf,
  type When,
} from "../Schedule/Schedule.ts";
import { type Content, isEmpty } from "./Content.ts";
import { viaOf } from "./Origin.ts";
import type { PostState, Status } from "./PostState.ts";
import {
  ApprovalRequested,
  EmptyPart,
  NoSocialAccounts,
  PlanLimitReached,
  PostScheduled,
  ScheduleInPast,
  SlotNeedsTime,
  SlotTaken,
} from "./SchedulePost.command.ts";
import type { Destination } from "./Target.ts";

/** The queue a command names, read before anything is decided: none without one. */
export const queueAsked = (queueId: QueueId | null): ReadonlyArray<QueueId> =>
  queueId === null ? [] : [queueId];

/** What giving a post its time reads and decides from. */
export interface Asked {
  readonly postId: PostId;
  readonly workspaceId: WorkspaceId;
  readonly content: Content;
  readonly targets: ReadonlyArray<Destination>;
  readonly when: When;
  readonly queueId: QueueId | null;
  readonly approvals: Approvals;
  readonly queue: QueueState | undefined;
  // The post as it stands, for one that exists.
  readonly revision: number;
  readonly requests: number;
  readonly approvedSubject: string | null;
  readonly status: Status;
  readonly now: DateTime.Utc;
}

const heldBefore = (
  status: Status,
): { readonly slot: SlotId | null; readonly month: Month | null } =>
  status._tag === "Scheduled" || status._tag === "PendingApproval"
    ? { slot: status.slot, month: status.month }
    : { slot: null, month: null };

/**
 * Where the post goes in its queue, if it names one: the queue is the
 * workspace's, a time is asked (never now), and its next free time for
 * `NextSlot`, in the queue's zone.
 */
const slotIn = Effect.fn(function* (asked: Asked) {
  if (asked.queueId === null) {
    if (asked.when._tag === "NextSlot") return yield* SlotNeedsTime.make();
    return undefined;
  }
  const queue = asked.queue === undefined ? undefined : keptIn(asked.queue, asked.workspaceId);
  if (queue === undefined) return yield* QueueNotFound.make({ queueId: asked.queueId });
  if (asked.when._tag === "Now") return yield* SlotNeedsTime.make();
  if (asked.when._tag !== "NextSlot") return { queue, next: undefined };
  const next = nextSlotOf(queue, asked.postId, asked.now);
  if (next._tag === "None")
    return yield* QueueHasNoRoom.make({ queueId: asked.queueId, reason: next.reason });

  const schedule: Schedule = { at: next.at, timeZone: queue.timeZone };
  return { queue, next: schedule };
});

/**
 * Give a post its time, as `SchedulePost` and `SendPost` both do: whoever
 * asks may, the post says something in every part, its social accounts and files
 * are the workspace's, every platform takes it as each social account receives it
 * (`Check.ts`), the queue it names is the workspace's and has room, the
 * time has not passed, the month has room, the queue's time is free; then
 * it is scheduled, or waits for an approval where the workspace holds it.
 * What its time held before and this one does not is freed.
 */
export const place = Effect.fn(function* (asked: Asked) {
  const subject = subjectOf(asked.content, asked.targets);
  const { admission, actor, asker } = yield* admissionOf(
    asked.approvals,
    asked.workspaceId,
    subject,
    asked.approvedSubject,
  );
  if (asked.targets.length === 0) return yield* NoSocialAccounts.make();
  const empty = asked.content.parts.findIndex(isEmpty);
  if (empty >= 0) return yield* EmptyPart.make({ part: empty + 1 });
  const known = yield* Known;
  const unknown = unknownIn(asked.content, asked.targets, known);
  if (unknown.socialAccountIds.length > 0)
    return yield* UnknownSocialAccounts.make({ socialAccountIds: unknown.socialAccountIds });
  if (unknown.assetIds.length > 0) return yield* UnknownMedia.make({ assetIds: unknown.assetIds });
  const violations = violationsOf(asked.content, asked.targets, known);
  if (violations.length > 0) return yield* ContentRejected.make({ violations });
  // YouTube API Services Developer Policies (III.I.2, III.C.3, III.E.3.d) require the
  // user's prior specific and express consent before uploading or publishing to YouTube.
  // Any application-initiated (API key, OAuth/MCP, partner key, agent) post targeting
  // YouTube is therefore held for explicit in-person approval regardless of the
  // workspace's default approval setting.
  const targetsYouTube = asked.targets.some(
    (target) =>
      target.options?.platform === "youtube" ||
      known.socialAccounts.some(
        (account) =>
          account.socialAccountId === target.socialAccountId && account.platform === "youtube",
      ),
  );
  const effectiveAdmission =
    admission === "admitted" &&
    targetsYouTube &&
    isApplication(actor.via) &&
    asked.approvedSubject !== subject
      ? ("held" as const)
      : admission;
  const placed = yield* slotIn(asked);
  const schedule = scheduleOf(asked.when, asked.now, placed?.next);
  if (schedule === undefined) {
    return yield* ScheduleInPast.make({ at: instantOf(asked.when, asked.now), now: asked.now });
  }
  for (const target of asked.targets) {
    if (target.schedule !== undefined && isPast(target.schedule, asked.now)) {
      return yield* ScheduleInPast.make({ at: target.schedule.at, now: asked.now });
    }
  }
  const month = monthOf(schedule.at);
  const claim = yield* AllowanceClaim;
  if (claim._tag === "Refused")
    return yield* PlanLimitReached.make({ month: claim.month, reason: claim.reason });
  // The middleware claims for the month of the time asked: another month
  // was never claimed, so nothing holds the post's room.
  if (claim.month !== month) return yield* PlanLimitReached.make({ month, reason: "monthFull" });
  const queueId = asked.queueId;
  const holder = placed === undefined ? undefined : holderOf(placed.queue, schedule.at);
  const newSlot = queueId === null ? null : slotIdOf(queueId, schedule.at);
  if (newSlot !== null && holder !== undefined && holder !== asked.postId)
    return yield* SlotTaken.make({ slotId: newSlot });

  const before = heldBefore(asked.status);
  const freed = {
    slot: before.slot !== null && before.slot !== newSlot ? before.slot : null,
    month: before.month !== null && before.month !== month ? before.month : null,
  };
  const revision = asked.revision + 1;
  const postEvent =
    effectiveAdmission === "admitted"
      ? PostScheduled.make({
          schedule,
          revision,
          slot: newSlot,
          month,
          freed,
          scheduledBy: actor.userId,
          ...viaOf(actor.via),
        })
      : ApprovalRequested.make({
          requestId: requestIdOf(asked.postId, asked.requests + 1),
          subjectHash: subject,
          requestedBy: actor.userId,
          asker,
          schedule,
          revision,
          slot: newSlot,
          month,
          freed,
          ...viaOf(actor.via),
        });
  const slotEvent =
    newSlot !== null && holder === undefined
      ? SlotHeld.make({ postId: asked.postId, at: schedule.at })
      : undefined;
  return { postEvent, slotEvent, schedule, actor };
});

const statusOf = (s: PostState | undefined) => {
  if (s?._tag === "Created") return s.status._tag;
  if (s?._tag === "Deleted") return "Deleted" as const;
  return "Draft" as const;
};

/** Where the post stands after a decision, as its reply says it. */
export const standingOf = (post: PostState | ReadonlyArray<PostState>) => {
  const s = "_tag" in post ? post : post[0];
  return {
    status: statusOf(s),
    revision: s?._tag === "Created" ? s.revision : 0,
  };
};
