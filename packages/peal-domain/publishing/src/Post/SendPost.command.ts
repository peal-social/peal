import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MonthlyAllowance } from "../Allowance/MonthlyAllowance.middleware.ts";
import { FingerprintKept } from "../Duplicates/FingerprintKept.event.ts";
import { QueueHasNoRoom } from "../Queue/QueueHasNoRoom.rejection.ts";
import { QueueNotFound } from "../Queue/QueueNotFound.rejection.ts";
import { QueueId } from "../Queue/Slot.id.ts";
import { SlotHeld } from "../Queue/SlotHeld.event.ts";
import { ContentRejected } from "../Rules/ContentRejected.rejection.ts";
import { LookUp } from "../Rules/LookUp.middleware.ts";
import { UnknownMedia } from "../Rules/UnknownMedia.rejection.ts";
import { UnknownSocialAccounts } from "../Rules/UnknownSocialAccounts.rejection.ts";
import { When } from "../Schedule/Schedule.ts";
import { Content } from "./Content.ts";
import {
  Destinations,
  DuplicateSocialAccount,
  PostCreated,
  PostExists,
} from "./CreatePost.command.ts";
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
import { Standing } from "./Standing.ts";

/**
 * Another post of the workspace sends the same content to this social account
 * less than 23 hours from this one's time.
 */
export class DuplicatePost extends Domain.Rejection(
  "DuplicatePost",
  { socialAccountId: SocialAccountId, postId: PostId },
  {
    httpApiStatus: 409,
    description: "Another post sends the same content to this social account within 23 hours.",
  },
) {}

/**
 * Write a post and give it its time in one call, as the public API, the
 * command line and an agent do. The command's id is the idempotency key:
 * sent again under it, it answers what the first did and makes no other
 * post. `Sending` decides it across the post, the settings, the queue's
 * slot and each social account's fingerprints.
 */
export class SendPost extends Domain.Command(
  "SendPost",
  {
    middleware: [Session, Audited, MonthlyAllowance, LookUp],
    input: {
      postId: PostId,
      workspaceId: WorkspaceId,
      content: Content,
      targets: Destinations,
      when: When,
      queueId: Schema.NullOr(QueueId),
      // Send it even if another post sends the same content near its time.
      allowDuplicate: Schema.Boolean,
      // Sign it with the workspace's default signatures before it is checked, as `CreatePost` does.
      // Whether its links go out shortened; the workspace's default when left out.
      shortenLinks: Schema.optionalKey(Schema.Boolean),
      defaultSignatures: Schema.optionalKey(Schema.Boolean),
    },
    events: [PostCreated, PostScheduled, ApprovalRequested, SlotHeld, FingerprintKept],
    rejects: [
      MissingPermission,
      PostExists,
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
      "Writes a post and gives it its time in one call; `Now` sends it at once. Refused when another post sends the same content to one of its social accounts within 23 hours, unless allowDuplicate. Sent again with the same command id, it answers the first post. Needs post:schedule, or post:create where posts wait for an approval.",
  },
) {}
