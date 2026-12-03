import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MonthlyAllowance } from "../Allowance/MonthlyAllowance.middleware.ts";
import {
  ApprovalRequested,
  PlanLimitReached,
  PostScheduled,
} from "../Post/SchedulePost.command.ts";
import { TimeZone } from "../Schedule/TimeZone.ts";
import { QueueId } from "./Slot.id.ts";

/**
 * Move a post a reshuffle placed from its queue's time `from` to `to`,
 * changing nothing but its time: a scheduled post stays scheduled, one
 * waiting for an approval keeps its request, still its asker's, for the
 * new time. A post no longer waiting on `from` (moved, sent back or
 * cancelled since the plan) is left alone. Sent by `Reshuffling`, with the
 * new month claimed of billing first; internal.
 */
export class MovePost extends Domain.Command(
  "MovePost",
  {
    // For its decision's claim: `Reshuffling` provides it, as `Post/Behalf.ts` does; served by no Api.
    middleware: [MonthlyAllowance],
    input: {
      postId: PostId,
      workspaceId: WorkspaceId,
      queueId: QueueId,
      from: Schema.DateTimeUtc,
      to: Schema.DateTimeUtc,
      timeZone: TimeZone,
    },
    events: [PostScheduled, ApprovalRequested],
    rejects: [PlanLimitReached],
    reply: { moved: Schema.Boolean },
  },
  {
    description:
      "Moves a post a queue's reshuffle placed to its new time, changing nothing else. Internal.",
  },
) {}
