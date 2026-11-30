import * as Domain from "@alchemy.run/domain";
import { CommentId } from "./Comment.id.ts";
import { PrivateReplyFailed } from "./PrivateReplyFailed.event.ts";
import { ReplyId } from "./Reply.id.ts";

/**
 * A private reply's hour is up. Scheduled by `PrivateDispatch` (command id
 * `handover:<replyId>`). One whose call never started fails `stranded`;
 * one whose call started is left to its run.
 */
export class HandOverPrivateReply extends Domain.Command(
  "HandOverPrivateReply",
  { input: { commentId: CommentId, replyId: ReplyId }, events: [PrivateReplyFailed] },
  { description: "Fails a private reply whose call never started within the hour." },
) {}
