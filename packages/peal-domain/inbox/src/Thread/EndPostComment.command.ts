import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ReplyId } from "../Comment/Reply.id.ts";
import { Doubt, FailureReason, Outcome } from "../Comment/Reply.ts";
import { ThreadId } from "./Thread.id.ts";

/** The top-level comment went out on the platform. */
export class PostCommentSent extends Domain.Event("PostCommentSent", {
  replyId: ReplyId,
  platformReplyId: Schema.String,
  permalink: Schema.NullOr(Schema.String),
}) {}

/** The top-level comment failed without going out. */
export class PostCommentFailed extends Domain.Event("PostCommentFailed", {
  replyId: ReplyId,
  reason: FailureReason,
}) {}

/** Peal cannot tell whether the top-level comment went out: never sent again. */
export class PostCommentUnconfirmed extends Domain.Event("PostCommentUnconfirmed", {
  replyId: ReplyId,
  reason: Doubt,
}) {}

/** Record how sending a top-level post comment ended. */
export class EndPostComment extends Domain.Command(
  "EndPostComment",
  {
    input: { threadId: ThreadId, replyId: ReplyId, outcome: Outcome },
    events: [PostCommentSent, PostCommentFailed, PostCommentUnconfirmed],
  },
  {
    description: "Records how sending a top-level comment on a post ended.",
  },
) {}
