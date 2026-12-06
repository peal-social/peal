import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { MonthlyAllowance } from "../Allowance/MonthlyAllowance.middleware.ts";
import { Freed } from "../Post/Freed.ts";
import { PostNotFound } from "../Post/PostNotFound.rejection.ts";
import { PlanLimitReached } from "../Post/SchedulePost.command.ts";
import { Standing } from "../Post/Standing.ts";
import { ApprovalChanged } from "./ApprovalChanged.rejection.ts";
import { RequestId } from "./Request.id.ts";

/**
 * A member approved the post as `subjectHash` says it, for the request
 * named: the record of who approved what. The post is released in the same
 * step: it gets its time, under a new revision, or, when that time passed
 * while it waited (`late`), it goes back to draft, still approved, and
 * gives back its slot and its month.
 */
export class PostApproved extends Domain.Event("PostApproved", {
  requestId: RequestId,
  subjectHash: Schema.String,
  by: UserId,
  late: Schema.Boolean,
  revision: Schema.Int,
  freed: Freed,
  released: MediaAssetId.pipe(Schema.Array, Schema.optionalKey),
}) {}

/**
 * Approve a post that waits, as the reviewer was shown it: the request and
 * the subject they read. Another request or subject is `ApprovalChanged`.
 */
export class ApprovePost extends Domain.Command(
  "ApprovePost",
  {
    middleware: [Session, Audited, MonthlyAllowance],
    input: { postId: PostId, requestId: RequestId, subjectHash: Schema.String },
    events: [PostApproved],
    rejects: [MissingPermission, PostNotFound, ApprovalChanged, PlanLimitReached],
    reply: Standing,
  },
  {
    description:
      "Approves a post that waits for an approval, naming the request and the subject the reviewer was shown. It gets its time, or goes back to draft, still approved, if its time passed meanwhile. A workspace now over its plan (more social accounts or members than it pays for) approves nothing that would go out. An application approves only what a member asked for in person; staff acting as a member never approve. Needs post:approve.",
  },
) {}
