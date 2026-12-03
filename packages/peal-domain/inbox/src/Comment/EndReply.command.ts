import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { CommentId } from "./Comment.id.ts";
import { ReplyId } from "./Reply.id.ts";
import { Doubt, Outcome } from "./Reply.ts";
import { ReplyFailed } from "./ReplyFailed.event.ts";

/** A reply is on the platform, under its id there. Other models tell the workspace (`comment.replied`). */
export class ReplySent extends Domain.Event("ReplySent", {
  replyId: ReplyId,
  platformReplyId: Schema.String,
  permalink: Schema.NullOr(Schema.String),
}) {}

/** Nobody can tell whether a reply went out: it is never sent again, and waits for a member to confirm it. */
export class ReplyUnconfirmed extends Domain.Event("ReplyUnconfirmed", {
  replyId: ReplyId,
  reason: Doubt,
}) {}

/**
 * Record how a call to send a reply ended. Sent by the `Delivery` saga; it
 * reports a fact, so it is never refused, and a reply no longer pending
 * (handed over, or ended by an earlier run) records nothing.
 */
export class EndReply extends Domain.Command(
  "EndReply",
  {
    input: { commentId: CommentId, replyId: ReplyId, outcome: Outcome },
    events: [ReplySent, ReplyFailed, ReplyUnconfirmed],
  },
  { description: "Records how a call to send a reply ended." },
) {}
