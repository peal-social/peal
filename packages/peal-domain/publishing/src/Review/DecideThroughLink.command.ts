import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { MonthlyAllowance } from "../Allowance/MonthlyAllowance.middleware.ts";
import { ApprovalChanged } from "../Approval/ApprovalChanged.rejection.ts";
import { PostApproved } from "../Approval/ApprovePost.command.ts";
import { PostRejected } from "../Approval/RejectPost.command.ts";
import { RequestId } from "../Approval/Request.id.ts";
import {
  CommentAdded,
  CommentRejected,
  ThreadNotFound,
  ThreadStarted,
} from "./AddComment.command.ts";
import { DecidedThroughLink } from "./Link.aggregate.ts";
import { LinkAccessDenied } from "./LinkAccessDenied.rejection.ts";
import { LinkClosed } from "./LinkClosed.rejection.ts";
import { LinkNotFound } from "./LinkNotFound.rejection.ts";
import { ThreadId } from "./Thread.id.ts";
import { VisitorWrite } from "./Visiting.ts";
import { VisitorCheck } from "./VisitorCheck.middleware.ts";
import { VisitorRefused } from "./VisitorRefused.rejection.ts";
import { WriteCounted } from "./VisitorWindow.aggregate.ts";
import { WorkspaceOverPlan } from "./WorkspaceOverPlan.rejection.ts";

/**
 * A visitor approves the link's post, or asks for changes, through a link
 * that approves, as they were shown it: the request and the subject hash
 * the page gave. Asking for changes says why in a thread of its own, under
 * `threadId`. The post's approval rules hold as for a member: another
 * request or subject is `ApprovalChanged`, and an approval past the post's
 * time sends it back to draft, still approved.
 */
export class DecideThroughLink extends Domain.Command(
  "DecideThroughLink",
  {
    middleware: [VisitorCheck, MonthlyAllowance],
    input: {
      ...VisitorWrite,
      requestId: RequestId,
      subjectHash: Schema.String,
      decision: Schema.Union([
        Schema.TaggedStruct("Approve", {}),
        Schema.TaggedStruct("RequestChanges", { threadId: ThreadId, text: Schema.String }),
      ]),
    },
    events: [
      PostApproved,
      PostRejected,
      DecidedThroughLink,
      ThreadStarted,
      CommentAdded,
      WriteCounted,
    ],
    rejects: [
      LinkNotFound,
      LinkClosed,
      LinkAccessDenied,
      CommentRejected,
      ThreadNotFound,
      ApprovalChanged,
      WorkspaceOverPlan,
      VisitorRefused,
    ],
    reply: { status: Schema.String },
  },
  {
    description:
      "Approves the link's post, or sends it back for changes with a comment, under the name the visitor gives, for the request and subject hash the page showed. The link must approve. A post whose time passed meanwhile goes back to draft, still approved.",
  },
) {}
