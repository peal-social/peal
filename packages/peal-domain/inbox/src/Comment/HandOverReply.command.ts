import * as Domain from "@alchemy.run/domain";
import * as Duration from "effect/Duration";
import { CommentId } from "./Comment.id.ts";
import { ReplyId } from "./Reply.id.ts";
import { ReplyFailed } from "./ReplyFailed.event.ts";

/**
 * How long a reply may wait before its call starts (billing slow to answer,
 * the run held up): past it, the reply fails `stranded`, and a run that
 * comes back to it later finds it no longer pending and sends nothing.
 */
export const strandedAfter = Duration.hours(1);

/**
 * A reply's hour is up. Scheduled by `Dispatch` when the reply is written
 * (command id `handover:<replyId>`). Never refused. A reply whose call
 * started is left to its run, which ends it or looks it up: it may be on
 * the platform, so only the run may say. One that ended records nothing.
 */
export class HandOverReply extends Domain.Command(
  "HandOverReply",
  { input: { commentId: CommentId, replyId: ReplyId }, events: [ReplyFailed] },
  { description: "Fails a reply whose call never started within the hour." },
) {}
