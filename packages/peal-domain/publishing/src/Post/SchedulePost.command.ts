import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MonthlyAllowance } from "../Allowance/MonthlyAllowance.middleware.ts";
import { RequestId } from "../Approval/Request.id.ts";
import { QueueHasNoRoom } from "../Queue/QueueHasNoRoom.rejection.ts";
import { QueueNotFound } from "../Queue/QueueNotFound.rejection.ts";
import { QueueId, SlotId } from "../Queue/Slot.id.ts";
import { SlotHeld } from "../Queue/SlotHeld.event.ts";
import { ContentRejected } from "../Rules/ContentRejected.rejection.ts";
import { LookUp } from "../Rules/LookUp.middleware.ts";
import { UnknownMedia } from "../Rules/UnknownMedia.rejection.ts";
import { UnknownSocialAccounts } from "../Rules/UnknownSocialAccounts.rejection.ts";
import { Month, Schedule, When } from "../Schedule/Schedule.ts";
import { Freed } from "./Freed.ts";
import { InvalidTransition } from "./InvalidTransition.rejection.ts";
import { Origin } from "./Origin.ts";
import { PostChanged } from "./PostChanged.rejection.ts";
import { PostNotFound } from "./PostNotFound.rejection.ts";
import { Standing } from "./Standing.ts";

/** The time asked for passed more than a minute before the request came. */
export class ScheduleInPast extends Domain.Rejection(
  "ScheduleInPast",
  { at: Schema.DateTimeUtc, now: Schema.DateTimeUtc },
  { httpApiStatus: 422, description: "The time asked for has passed." },
) {}

/** Another post holds the queue's slot at that time. */
export class SlotTaken extends Domain.Rejection(
  "SlotTaken",
  { slotId: SlotId },
  {
    httpApiStatus: 409,
    description: "Another post holds this slot of the queue. Pick another time.",
  },
) {}

/**
 * The workspace's plan has no room for the post: its month's posts are
 * used up, or it has more social accounts or members than it pays for.
 */
export class PlanLimitReached extends Domain.Rejection(
  "PlanLimitReached",
  { month: Month, reason: Schema.Literals(["monthFull", "overPlan"]) },
  { httpApiStatus: 402, description: "The workspace's plan has no room for this post." },
) {}

/** A queue's slot is a time: "now" takes none, and only a queue has a next free time. */
export class SlotNeedsTime extends Domain.Rejection(
  "SlotNeedsTime",
  {},
  {
    httpApiStatus: 422,
    description:
      "A queue's slot is a time: give one, not now. Only a queue has a next free time: name one.",
  },
) {}

/** A part says nothing: no text and no file. Its place counts from 1. */
export class EmptyPart extends Domain.Rejection(
  "EmptyPart",
  { part: Schema.Int },
  { httpApiStatus: 422, description: "A part of the post has neither text nor file." },
) {}

/**
 * The post goes out at `schedule`, under a new revision: a deadline armed
 * for an earlier one does nothing. `freed` is what an earlier time held
 * that this one does not (a slot, another month).
 */
export class PostScheduled extends Domain.Event("PostScheduled", {
  schedule: Schedule,
  revision: Schema.Int,
  slot: Schema.NullOr(SlotId),
  month: Month,
  freed: Freed,
  // Who gave it its time, and how they reached Peal, when known.
  scheduledBy: Schema.optionalKey(UserId),
  via: Schema.optionalKey(Origin),
}) {}

/**
 * The post waits for an approval, for its time, under a new revision and a
 * new request: `subjectHash` is what the approval would cover. It holds its
 * slot and its month, and nothing sends it until someone approves it.
 */
export class ApprovalRequested extends Domain.Event("ApprovalRequested", {
  requestId: RequestId,
  subjectHash: Schema.String,
  requestedBy: UserId,
  asker: Schema.Literals(["person", "application"]),
  schedule: Schedule,
  revision: Schema.Int,
  slot: Schema.NullOr(SlotId),
  month: Month,
  freed: Freed,
  // How whoever asked reached Peal, when known.
  via: Schema.optionalKey(Origin),
}) {}

/** The post goes to no social account yet: a draft needs one before it gets a time. */
export class NoSocialAccounts extends Domain.Rejection(
  "NoSocialAccounts",
  {},
  {
    httpApiStatus: 422,
    description: "The post goes to no social account: choose at least one before giving it a time.",
  },
) {}

/**
 * Give a draft its time, or move a post that has one. `Scheduling` decides
 * it across the post, the workspace's settings and the queue's slot.
 */
export class SchedulePost extends Domain.Command(
  "SchedulePost",
  {
    middleware: [Session, Audited, MonthlyAllowance, LookUp],
    input: {
      postId: PostId,
      workspaceId: WorkspaceId,
      when: When,
      // The queue whose slot at that time the post takes; null for none.
      queueId: Schema.NullOr(QueueId),
      // Optional optimistic concurrency guard: commit only when the post still stands at this revision/digest.
      expectedRevision: Schema.optionalKey(Schema.Int),
      expectedDigest: Schema.optionalKey(Schema.String),
    },
    events: [PostScheduled, ApprovalRequested, SlotHeld],
    rejects: [
      MissingPermission,
      PostNotFound,
      PostChanged,
      InvalidTransition,
      NoSocialAccounts,
      ScheduleInPast,
      SlotTaken,
      SlotNeedsTime,
      QueueNotFound,
      QueueHasNoRoom,
      PlanLimitReached,
      EmptyPart,
      UnknownSocialAccounts,
      UnknownMedia,
      ContentRejected,
    ],
    reply: Standing,
  },
  {
    description:
      "Gives a draft its time, or moves a post waiting for its time or for an approval. Where the workspace holds such posts, it waits for an approval instead. A time up to a minute ago means now. Needs post:schedule, or post:create where posts wait.",
  },
) {}
