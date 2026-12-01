import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MonthlyAllowance } from "../Allowance/MonthlyAllowance.middleware.ts";
import { QueueHasNoRoom } from "../Queue/QueueHasNoRoom.rejection.ts";
import { QueueNotFound } from "../Queue/QueueNotFound.rejection.ts";
import { QueueId } from "../Queue/Slot.id.ts";
import { SlotHeld } from "../Queue/SlotHeld.event.ts";
import { FingerprintKept } from "../Duplicates/FingerprintKept.event.ts";
import { ContentRejected } from "../Rules/ContentRejected.rejection.ts";
import { LookUp } from "../Rules/LookUp.middleware.ts";
import { UnknownMedia } from "../Rules/UnknownMedia.rejection.ts";
import { UnknownSocialAccounts } from "../Rules/UnknownSocialAccounts.rejection.ts";
import { When } from "../Schedule/Schedule.ts";
import { Content } from "./Content.ts";
import { Destinations, DuplicateSocialAccount } from "./CreatePost.command.ts";
import { PostEdited } from "./EditPost.command.ts";
import { InvalidTransition } from "./InvalidTransition.rejection.ts";
import { PostNotFound } from "./PostNotFound.rejection.ts";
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
import { DuplicatePost } from "./SendPost.command.ts";
import { Standing } from "./Standing.ts";

/**
 * Change a post and give it its time, in one step: what it says, the social
 * accounts it goes to and when, decided by `Revising` across the post, the
 * workspace's settings and the queue's slot, with the rules `SchedulePost`
 * applies. A post waiting for its time stays scheduled (or waits for an
 * approval again, where its new subject needs one), never a draft in
 * between; one already going out is refused, so no call in flight ever
 * finds its post changed. A draft is changed and scheduled at once.
 */
export class RevisePost extends Domain.Command(
  "RevisePost",
  {
    middleware: [Session, Audited, MonthlyAllowance, LookUp],
    input: {
      postId: PostId,
      workspaceId: WorkspaceId,
      content: Content,
      targets: Destinations,
      when: When,
      // Whether its links go out shortened; as it was when left out.
      shortenLinks: Schema.optionalKey(Schema.Boolean),
      // The queue whose slot at that time the post takes; null for none.
      queueId: Schema.NullOr(QueueId),
      // Change it even if another post sends the same content near its new time; false when left out.
      allowDuplicate: Schema.optionalKey(Schema.Boolean),
    },
    events: [PostEdited, PostScheduled, ApprovalRequested, SlotHeld, FingerprintKept],
    rejects: [
      MissingPermission,
      PostNotFound,
      InvalidTransition,
      DuplicateSocialAccount,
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
      DuplicatePost,
    ],
    reply: Standing,
  },
  {
    description:
      "Changes a post waiting for its time or for an approval (or a draft) and gives it its time, in one step: it stays scheduled, or waits for an approval again where the workspace holds such posts, and is never left a draft. A post already going out is refused. Checked as SchedulePost checks, and refused as SendPost refuses a duplicate (the same content to one of its social accounts within 23 hours of its new time) unless allowDuplicate. Needs post:update, and post:schedule (or post:create where posts wait).",
  },
) {}
