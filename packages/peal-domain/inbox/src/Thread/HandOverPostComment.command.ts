import * as Domain from "@alchemy.run/domain";
import { ReplyId } from "../Comment/Reply.id.ts";
import { PostCommentFailed } from "./EndPostComment.command.ts";
import { ThreadId } from "./Thread.id.ts";

/** Fail a top-level post comment that never set out within the hour. */
export class HandOverPostComment extends Domain.Command(
  "HandOverPostComment",
  {
    input: { threadId: ThreadId, replyId: ReplyId },
    events: [PostCommentFailed],
  },
  {
    description: "Fails a top-level post comment that never started within an hour.",
  },
) {}
