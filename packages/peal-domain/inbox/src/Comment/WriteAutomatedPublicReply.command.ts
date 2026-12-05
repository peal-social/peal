import * as Domain from "@alchemy.run/domain";
import { AutomationId } from "../Automation/Automation.id.ts";
import { CommentId } from "./Comment.id.ts";
import { ReplyId } from "./Reply.id.ts";
import { ReplyWritten } from "./ReplyWritten.event.ts";

/**
 * Queues the follow-up public comment reply for an `after_dm` automation once
 * the comment's automated private reply has been confirmed sent. Internal:
 * issued only by `PublicFollowUp` with a deterministic command id.
 */
export class WriteAutomatedPublicReply extends Domain.Command(
  "WriteAutomatedPublicReply",
  {
    input: {
      commentId: CommentId,
      sourcePrivateReplyId: ReplyId,
      automationId: AutomationId,
    },
    events: [ReplyWritten],
  },
  {
    description:
      "Writes the follow-up public comment reply for an after_dm automation once its DM succeeded.",
  },
) {}
